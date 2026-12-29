/**
 * A friend invited with a hosted space adds a second device (user report on 0.9.0-beta.66: the new
 * device lists the inviter, « Rien de ses lieux ne s'ouvre sur cet appareil », while the first
 * device shows their places). The whole history, through the app's own pieces: SyncController
 * (as the SyncProvider wires it: the invitation keys of `invitations-received`, kept in my vault),
 * ContactsService (invite with a space on my server, the friend redeems it, answers, the answer
 * dropped in my storage becomes a friend request), the pairing of a hosted guest (QrSender /
 * QrReceiver), sql.js databases, in-memory storages reached by "HTTPS", real crypto.
 */
import initSqlJs from 'sql.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { issueDeviceCert, ready } from '@triangulair/crypto';
import { DataStore } from '@triangulair/data';
import { MemoryAdapter, type StorageAdapter } from '@triangulair/storage';
import {
  SqliteStateStore,
  communityReady,
  inviteDropPath,
  inviteDropsOf,
  inviteInboxPrefix,
  listsReady,
  sealInviteDrop,
  withInviteDrop,
  type DropTarget,
} from '@triangulair/sync';

import { SqlJsDriver } from '../data/sqljsDriver';
import { createIdentity, type IdentityRecord } from '../identity/create';
import { masterIdentity, rotateStoredSharingKey } from '../storage/certify';
import type { HostedConfig, StorageConfig } from '../storage/config';
import type { StorageAccess } from '../storage/interfaces';
import { memoryKV, memorySecrets, parseReceived, receivedKeysFor, type SecretKV } from '../contacts/local';
import type { SyncPort } from '../contacts/port';
import { createContactsService, type ContactsService } from '../contacts/service';
import { joinedIdentity } from '../devices/identity';
import { QrReceiver, QrSender } from '../devices/sessions';
import { SyncController } from './controller';
import { openSyncKeys, sealForThisDevice, serializeSyncKeys } from './keys';
import { friendNote } from './problems';

const SQL = await initSqlJs();
const T0 = Date.parse('2026-12-27T10:00:00Z');
const HOUR = 3600_000;

class World {
  readonly storages = new Map<string, StorageAdapter>();
  /** Drops (a Nextcloud file drop): drop URL → the inviter's storage. */
  readonly drops = new Map<string, StorageAdapter>();
  clock = { now: T0 };
  read = (loc: string): StorageAdapter => {
    const s = this.storages.get(loc);
    if (!s) throw new Error(`no storage at ${loc}`);
    return s;
  };
  upload = async (d: DropTarget, file: string, bytes: Uint8Array) => {
    const target = d.kind === 'webdav' ? this.drops.get(d.url) : undefined;
    if (!target) return false;
    const id = /\/inbox\/([^/]+)\/$/.exec(d.url)![1]!;
    await target.put(inviteInboxPrefix(id) + file, bytes);
    return true;
  };
}

interface Dev {
  name: string;
  record: IdentityRecord;
  deviceKeys: string;
  sharingKey: string;
  syncKeys: string | null;
  primaryIdentity: string | null;
  cfg: HostedConfig | null;
  secrets: SecretKV & { raw: () => string | null };
  store: DataStore;
  driver: SqlJsDriver;
  ctl: SyncController;
  svc: ContactsService;
}

let ids = 0;

function secretStore(): SecretKV & { raw: () => string | null } {
  const s = memorySecrets();
  let last: string | null = null;
  return { get: s.get, set: async (k, v) => ((last = v), s.set(k, v)), raw: () => last };
}

/**
 * One device of someone. `legacy`: the app before 0.9.0-beta.65 as far as this bug goes (the
 * invitation keys this device answered stay on it, never in the vault).
 */
async function device(w: World, name: string, init: Pick<Dev, 'record' | 'deviceKeys' | 'sharingKey' | 'syncKeys' | 'primaryIdentity' | 'cfg'>, o: { legacy?: boolean; drops?: boolean; db?: { driver: SqlJsDriver; store: DataStore }; secrets?: Dev['secrets'] } = {}): Promise<Dev> {
  const driver = o.db?.driver ?? new SqlJsDriver(new SQL.Database());
  const store = o.db?.store ?? DataStore.open({ driver, meId: init.record.owner, actor: (++ids).toString(16).padStart(32, '0'), newId: () => `id${name}${++ids}` });
  const d = { ...init, name, store, driver, secrets: o.secrets ?? secretStore() } as Dev;
  const access: StorageAccess = {
    config: () => d.cfg as StorageConfig | null,
    writeAdapter: () => (d.cfg ? w.read(d.cfg.readUrl) : null),
    readAdapter: () => (d.cfg ? w.read(d.cfg.readUrl) : null),
    readAddress: () => d.cfg?.readUrl ?? null,
    redirects: () => [],
    republishPending: () => false,
    markRepublished: async () => {},
  };
  d.ctl = new SyncController({
    store,
    state: new SqliteStateStore(driver),
    loadKeys: async () => openSyncKeys(d.record, { deviceKeys: d.deviceKeys, sharingKey: d.sharingKey, syncKeys: d.syncKeys }),
    saveKeys: async (k) => {
      d.syncKeys = serializeSyncKeys(k);
      d.sharingKey = sealForThisDevice(k.sharing, d.record);
    },
    access,
    readAdapter: w.read,
    wipe: { secrets: async () => {}, data: async () => {} },
    onData: () => {},
    onChange: () => {},
    author: () => name,
    device: () => ({ name, added: d.record.createdAt, primary: !!d.primaryIdentity }),
    now: () => w.clock.now,
    // As the SyncProvider wires it.
    friendKeys: async () => {
      const now = w.clock.now;
      const received = parseReceived(await d.secrets.get('invitations-received'), now);
      return (owner) => receivedKeysFor(received, owner, now);
    },
    ...(!o.legacy && { receivedInvitations: async () => parseReceived(await d.secrets.get('invitations-received'), w.clock.now) }),
  });
  await d.ctl.refresh();
  await contacts(w, d, o.drops);
  return d;
}

/** The contacts service on the current engine (ContactsProvider; a new engine means a new service). */
async function contacts(w: World, d: Dev, drops = false): Promise<void> {
  let port: SyncPort = d.ctl.port()!;
  if (drops) {
    // The inviter's Nextcloud makes a drop for each invitation (lists/drops.ts), here in memory.
    const base = port;
    const storage = w.read(d.cfg!.readUrl);
    port = {
      ...base,
      makeInviteDrop: async (id, pk, expires) => {
        const drop: DropTarget = { kind: 'webdav', url: `https://drop.example/${d.name}/inbox/${id}/` };
        w.drops.set(drop.url, storage);
        await storage.put(inviteDropPath(id), sealInviteDrop(drop, pk));
        base.updateRecords((r) => withInviteDrop(r, id, { drop, expires }, w.clock.now));
        return true;
      },
      removeInviteDrop: async (id) => base.updateRecords((r) => withInviteDrop(r, id, null, w.clock.now)),
      inviteDropIds: () => Object.entries(inviteDropsOf(base.records())).filter(([, e]) => !('removed' in e)).map(([id]) => id),
    };
  }
  d.svc = await createContactsService({ port, local: memoryKV(), secrets: d.secrets, now: () => w.clock.now, upload: w.upload, releaseHost: async () => {} });
}

async function person(w: World, name: string, storage: boolean, o: { legacy?: boolean; drops?: boolean } = {}): Promise<Dev> {
  const created = createIdentity({ primary: true, now: w.clock.now });
  let sharingKey = created.secrets.sharingKey;
  let cfg: HostedConfig | null = null;
  if (storage) {
    cfg = space(w, name);
    sharingKey = rotateStoredSharingKey(created.record, created.secrets, { location: cfg.readUrl }, { kind: 'primary' }).sealedForThisDevice;
  }
  return device(w, name, { record: created.record, deviceKeys: created.secrets.deviceKeys, sharingKey, syncKeys: null, primaryIdentity: created.secrets.primaryIdentity, cfg }, o);
}

/** A space on the host's Nextcloud (what « join/accept » makes). */
function space(w: World, name: string): HostedConfig {
  const readUrl = `https://cloud.example/hosted/${name.toLowerCase()}/`;
  w.storages.set(readUrl, new MemoryAdapter());
  return { kind: 'hosted', url: readUrl, token: 'g'.repeat(43), readUrl, host: 'host' };
}

/**
 * The invited friend accepts (app/invite/received.tsx): no storage yet, so the space the
 * invitation carries is redeemed first, my certificate gets its address, a new engine and a new
 * contacts service; the invitation is opened again there, then answered (dropped in the inviter's storage).
 */
async function joinAndAnswer(w: World, g: Dev, link: string): Promise<void> {
  const opened = await g.svc.openInvitation(link);
  expect(opened.hosted).toBeTruthy();
  g.cfg = space(w, g.name);
  const rot = rotateStoredSharingKey(g.record, { deviceKeys: g.deviceKeys, sharingKey: g.sharingKey, primaryIdentity: g.primaryIdentity }, { location: g.cfg.readUrl }, { kind: 'primary' });
  g.sharingKey = rot.sealedForThisDevice;
  await g.ctl.rebuild();
  await contacts(w, g);
  const again = await g.svc.openInvitation(link);
  const r = await g.svc.answerInvitation(again.token, { name: 'Host', shareBack: g.svc.canInvite(), from: g.name });
  expect(r.delivered).toBe(true);
}

/** The guest's new device, paired from `a` the way a hosted space pairs (the new device shows its code). */
async function pair(w: World, a: Dev, name: string): Promise<Dev> {
  const storage = w.read(a.cfg!.readUrl);
  const sender = new QrSender({
    storage,
    location: a.cfg!.readUrl,
    sharing: async () => (await openSyncKeys(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, syncKeys: a.syncKeys })).sharing,
    certify: async (pub) => issueDeviceCert(masterIdentity(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, primaryIdentity: a.primaryIdentity }, { kind: 'primary' }), pub),
    register: (cert, n) => a.ctl.addDevice(cert, n),
    now: () => w.clock.now,
  });
  const receiver = new QrReceiver({ readAdapter: w.read, writeAdapter: (c) => w.read(c.readUrl), now: () => w.clock.now }, name);
  const offer = receiver.state;
  if (offer.phase !== 'showing') throw new Error(offer.phase);
  sender.scanned(offer.offer);
  await sender.approve({ kind: 'primary' });
  const shown = sender.state;
  if (shown.phase !== 'showing') throw new Error(`${shown.phase} ${JSON.stringify(shown)}`);
  await receiver.scanned(shown.reply);
  const r = receiver.state;
  if (r.phase !== 'approved') throw new Error(`${r.phase} ${JSON.stringify(r)}`);
  const j = joinedIdentity(r.joined, w.clock.now);
  return device(w, name, { record: j.record, deviceKeys: j.secrets.deviceKeys, sharingKey: j.secrets.sharingKey, syncKeys: null, primaryIdentity: null, cfg: r.joined.storage as HostedConfig });
}

const place = (id: number, name: string) => ({ osm: { type: 'node' as const, id }, name, category: 'amenity=restaurant', geometry: { type: 'Point' as const, coordinates: [2.35 + id * 1e-4, 48.85] as [number, number] } });
const theirs = (d: Dev, owner: string) => d.store.repo.db.all<{ place_id: string }>(`SELECT place_id FROM saves WHERE owner_id = ? AND deleted_at IS NULL ORDER BY place_id`, [owner]).map((r) => r.place_id);
/** The friend's line on this device (Settings › Sync, the friend's page): its note's id. */
const note = (w: World, d: Dev, owner: string) => {
  const line = d.ctl.snapshot().friends.find((f) => f.owner === owner);
  return line ? friendNote(line.problem, line.lastSuccess, w.clock.now, line.keptAt, line.access, line.elsewhere).id : 'not-listed';
};

/** A few days of use: passes on every device, the clock moving. */
async function use(w: World, devs: Dev[], hours: number): Promise<void> {
  for (let i = 0; i < hours; i++) {
    w.clock.now += HOUR;
    for (const d of devs) {
      await d.ctl.refresh();
      await d.svc.pollRequests();
    }
  }
}

beforeAll(async () => {
  await ready();
  await listsReady();
  await communityReady();
});

interface History {
  /** The host taps « Accepter » on the friend request. */
  accepted: boolean;
  /**
   * The friend answered with the app before 0.9.0-beta.65: the first device keeps the invitation key
   * to itself (no `receivedInvitations`) until it is updated, with the same database and secrets.
   */
  legacy: boolean;
  /** The friend added a device that did not work and removed it (a new sharing key) before the second one. */
  removedDevice?: boolean;
  /** The host turned « Je vois ses lieux » off for the friend (the friend's index is then never read). */
  hostUnfollows?: boolean;
  /** The second device was paired while the first one still ran the app before 0.9.0-beta.65 (then updated). */
  pairedBeforeUpdate?: boolean;
}

async function history(h: History): Promise<{ w: World; host: Dev; d2: Dev; g1: Dev; before: { note: string; elsewhere: string | null } | null }> {
  const w = new World();
  const host = await person(w, 'Host', true, { drops: true });
  host.store.putSave({ place: place(1, 'Chez Host') });
  host.store.putSave({ place: place(2, 'Le Second') });
  await host.ctl.refresh();
  const inv = await host.svc.addFriendInvitation('Host', async () => ({ server: 'https://cloud.example', token: 'h'.repeat(43) }));

  // The friend: first device, joins with the hosted space and answers.
  const d1 = await person(w, 'Sam', false, { legacy: h.legacy });
  await joinAndAnswer(w, d1, inv.link);
  expect(theirs(d1, host.record.owner)).toEqual(['osm:node/1', 'osm:node/2']);

  // The host's app reads the dropped answer (a friend request), and maybe accepts it.
  await host.ctl.refresh();
  expect(await host.svc.pollRequests()).toBe(1);
  if (h.accepted) await host.svc.acceptRequest(inv.id, d1.record.owner);
  if (h.hostUnfollows) await host.ctl.port()!.setPolicy(d1.record.owner, { follow: false });

  // Some use on both sides.
  await use(w, [host, d1], 6);
  host.store.putSave({ place: place(3, 'Le Troisième') });
  await use(w, [host, d1], 3);
  expect(theirs(d1, host.record.owner)).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/3']);

  if (h.removedDevice) {
    // A device added, then removed from Settings › Devices (lost.tsx): a new sharing key.
    const d0 = await pair(w, d1, 'old phone');
    await use(w, [host, d1, d0], 1);
    const rot = rotateStoredSharingKey(d1.record, { deviceKeys: d1.deviceKeys, sharingKey: d1.sharingKey, primaryIdentity: d1.primaryIdentity }, { revokeDevices: [d0.record.deviceId], newKey: true }, { kind: 'primary' });
    d1.sharingKey = rot.sealedForThisDevice;
    await d1.ctl.declareLost(rot, { cancelInvitations: false });
    await use(w, [host, d1], 3);
    expect(theirs(d1, host.record.owner)).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/3']);
  }

  let early: Dev | null = null;
  let before: { note: string; elsewhere: string | null } | null = null;
  if (h.pairedBeforeUpdate) {
    early = await pair(w, d1, 'laptop');
    await use(w, [host, d1, early], 2);
    before = { note: note(w, early, host.record.owner), elsewhere: early.ctl.snapshot().friends.find((f) => f.owner === host.record.owner)?.elsewhere ?? null };
  }
  // Updated to this version (same database, same secrets).
  let g1 = d1;
  if (h.legacy) {
    g1 = await device(w, 'Sam', { record: d1.record, deviceKeys: d1.deviceKeys, sharingKey: d1.sharingKey, syncKeys: d1.syncKeys, primaryIdentity: d1.primaryIdentity, cfg: d1.cfg }, { db: { driver: d1.driver, store: d1.store }, secrets: d1.secrets });
  }
  await use(w, [host, g1], 1);

  // The second device.
  const d2 = early ?? (await pair(w, g1, 'laptop'));
  await use(w, [host, g1, d2], 2);
  return { w, host, d2, g1, before };
}

describe.each([
  { accepted: false, legacy: false },
  { accepted: true, legacy: false },
  { accepted: false, legacy: true },
  { accepted: true, legacy: true },
  { accepted: true, legacy: false, removedDevice: true },
  { accepted: false, legacy: true, removedDevice: true },
  { accepted: true, legacy: true, removedDevice: true },
  { accepted: true, legacy: false, removedDevice: true, hostUnfollows: true },
  { accepted: false, legacy: true, pairedBeforeUpdate: true },
  { accepted: true, legacy: true, removedDevice: true, pairedBeforeUpdate: true, hostUnfollows: true },
])('a hosted friend adds a second device %o', (h) => {
  it("the new device shows the host's places", async () => {
    const { w, host, d2, g1, before } = await history(h);
    expect(theirs(g1, host.record.owner)).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/3']);
    expect(theirs(d2, host.record.owner)).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/3']);
    expect(note(w, d2, host.record.owner)).toBe('ok');
    if (before) {
      // Until the first device sends what it holds, the new one names it (« La clé qui ouvre ses lieux
      // n'est encore que sur « Sam » ») when the places need a key that is only there (here: the
      // invitation key, the host has not accepted yet; the earlier sharing key goes out at once).
      if (!h.accepted) expect(before).toEqual({ note: 'keys-elsewhere', elsewhere: 'Sam' });
      else expect(before.note).toBe('ok');
    }
  }, 120_000);
});
