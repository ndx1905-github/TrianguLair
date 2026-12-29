/**
 * A hosted guest (storage on someone's Nextcloud through the TrianguLair app's hosted routes, src/hosted)
 * adds a second device, against a real Nextcloud with the app (CI job "nextcloud app (docker)", from
 * nextcloud/tests/smoke.sh; skipped elsewhere). The user report of 0.9.0-beta.63: the first device
 * approved the new one, the new one "did not work", and removing it failed with « unreachable ».
 *
 * Every publication of a guest writes up to 6 files in parallel; the server writes a guest's files
 * under one lock, which it did not wait for (a bare HTTP 500 for every write but the first).
 * Covered here: the first device publishes; the pairing as a hosted guest has it (the guest's
 * storage makes no drop: the new device shows its code, the first device scans it and shows its
 * answer); the new device gets the hosted storage from the vault and publishes; the first device
 * removes it (a key change, everything re-encrypted and published); the recovery kit restores on
 * a third device. `TL_HOSTED_LABEL` names the guest (a pseudonym with spaces and parentheses by default).
 *
 * Environment: TL_NC_URL (http://localhost:8080), TL_NC_USER, TL_NC_APPPW (an app password of the host),
 * TL_HOSTED_INVITE (invitation tokens of the host, comma-separated, hosting enabled; made here when absent).
 */
import initSqlJs from 'sql.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { issueDeviceCert, ready, verifyIndex } from '@triangulair/crypto';
import { DataStore } from '@triangulair/data';
import { HostedAdapter, HttpsReadOnlyAdapter, type StorageAdapter } from '@triangulair/storage';
import { SqliteStateStore, communityReady, keyPath, listsReady } from '@triangulair/sync';

import { SqlJsDriver } from '../data/sqljsDriver';
import { createIdentity, type IdentityRecord } from '../identity/create';
import { encodeRecoveryCopy, recoveryCopyFor } from '../identity/recovery';
import { makeDrop } from '../lists/drops';
import { masterIdentity, rotateStoredSharingKey } from '../storage/certify';
import type { HostedConfig, StorageConfig } from '../storage/config';
import type { StorageAccess } from '../storage/interfaces';
import { writeAdapter } from '../storage/adapters';
import { SyncController } from '../sync/controller';
import { openSyncKeys, sealForThisDevice, serializeSyncKeys } from '../sync/keys';
import { joinedIdentity } from './identity';
import { DropSender, QrReceiver, QrSender, restoreWithPhrase, type NewDeviceDeps } from './sessions';

const NC = process.env['TL_NC_URL']?.replace(/\/+$/, '');
const USER = process.env['TL_NC_USER'] ?? 'admin';
const APPPW = process.env['TL_NC_APPPW'] ?? '';
const LABEL = process.env['TL_HOSTED_LABEL'] ?? 'Sam (le neveu) Lee';
/** Invitation tokens made by smoke.sh (comma-separated), used one per guest; made here when none is left. */
const INVITES = (process.env['TL_HOSTED_INVITE'] ?? '').split(',').filter(Boolean);
const basic = `Basic ${Buffer.from(`${USER}:${APPPW}`).toString('base64')}`;
const api = (path: string, init: RequestInit = {}) =>
  fetch(`${NC}/index.php/apps/triangulair/api/v1/${path}`, {
    ...init,
    headers: { Authorization: basic, 'X-Requested-With': 'XMLHttpRequest', 'OCS-APIRequest': 'true', 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
  });

/** A certified read address is https on a public host: this server under a public name. */
const PUBLIC = 'https://host.example';
const publicName = (u: string) => u.replace(NC!, PUBLIC);
const reader = (loc: string): StorageAdapter => new HttpsReadOnlyAdapter({ baseUrl: loc.replace(PUBLIC, NC!) });
/** The storage settings as the app keeps them (`readUrl` public), and as the adapter reaches them here. */
const reach = (c: StorageConfig): StorageAdapter => writeAdapter({ ...c, readUrl: c.readUrl.replace(PUBLIC, NC!) } as StorageConfig);

/** The host's invitation: `TL_HOSTED_INVITE` (made by smoke.sh with the browser session: Nextcloud 28 wants its CSRF token), or made here. */
async function inviteToken(label: string): Promise<string> {
  const given = INVITES.shift();
  if (given) return given;
  expect((await api('hosting/admin', { method: 'PUT', body: JSON.stringify({ enabled: true }) })).status).toBe(200);
  const inv = (await (await api('hosting/invites', { method: 'POST', body: JSON.stringify({ label, days: 7 }) })).json()) as { invite: { url: string } };
  return inv.invite.url.split('#')[1]!;
}

async function hostedGuest(label: string): Promise<HostedConfig> {
  const token = await inviteToken(label);
  const res = await fetch(`${NC}/index.php/apps/triangulair/api/v1/join/accept`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, name: label }) });
  const g = ((await res.json()) as { guest: { token: string; writeUrl: string; readUrl: string } }).guest;
  return { kind: 'hosted', url: g.writeUrl, token: g.token, readUrl: publicName(g.readUrl), host: USER };
}

interface Dev {
  record: IdentityRecord;
  deviceKeys: string;
  sharingKey: string;
  syncKeys: string | null;
  primaryIdentity: string | null;
  recoveryCopy: string | null;
  ctl: SyncController;
  store: DataStore;
  wiped: string[];
}

let ids = 0;
async function device(name: string, init: Omit<Dev, 'ctl' | 'store' | 'wiped'>, cfg: HostedConfig): Promise<Dev> {
  const SQL = await initSqlJs();
  const driver = new SqlJsDriver(new SQL.Database());
  const store = DataStore.open({ driver, meId: init.record.owner, actor: (++ids).toString(16).padStart(32, '0'), newId: () => `id${name}${++ids}` });
  const d = { ...init, store, wiped: [] as string[] } as Dev;
  const storage = reach(cfg);
  const access: StorageAccess = {
    config: () => cfg,
    writeAdapter: () => storage,
    readAdapter: () => reader(cfg.readUrl),
    readAddress: () => cfg.readUrl,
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
    readAdapter: reader,
    wipe: { secrets: async () => void d.wiped.push('secrets'), data: async () => void d.wiped.push('data') },
    onData: () => {},
    onChange: () => {},
    author: () => name,
    device: () => ({ name, added: d.record.createdAt, primary: !!d.primaryIdentity }),
    recoveryCopy: async (sharing) => {
      const r = recoveryCopyFor(sharing, { stored: d.recoveryCopy, primaryIdentity: d.primaryIdentity });
      if (r?.store) d.recoveryCopy = r.store;
      return r?.copy ?? null;
    },
  });
  return d;
}

const place = (id: number, name: string) => ({ osm: { type: 'node' as const, id }, name, category: 'amenity=restaurant', geometry: { type: 'Point' as const, coordinates: [2.35 + id * 1e-4, 48.85 + id * 1e-4] } });
const mine = (d: Dev) => d.store.repo.db.all<{ place_id: string }>(`SELECT place_id FROM saves WHERE owner_id = ? AND deleted_at IS NULL ORDER BY place_id`, [d.record.owner]).map((r) => r.place_id);

describe.skipIf(!NC)('a hosted guest adds a device, on a real Nextcloud', () => {
  beforeAll(async () => {
    await ready();
    await listsReady();
    await communityReady();
  }, 60_000);

  it('publishes, pairs a second device, which publishes; removing it publishes; the recovery kit restores', async () => {
    const cfg = await hostedGuest(LABEL);
    const created = createIdentity({ primary: true });
    const rot = rotateStoredSharingKey(created.record, created.secrets, { location: cfg.readUrl }, { kind: 'primary' });
    const a = await device('phone', { record: created.record, deviceKeys: created.secrets.deviceKeys, sharingKey: rot.sealedForThisDevice, syncKeys: null, primaryIdentity: created.secrets.primaryIdentity, recoveryCopy: encodeRecoveryCopy(rot.vaultCopy, rot.cert) }, cfg);
    for (let i = 1; i <= 12; i++) a.store.putSave({ place: place(i, `Place ${i}`), comment: `note ${i}` });
    // The first publication: a dozen files written at once.
    await a.ctl.refresh();
    await a.ctl.publishNow();
    const storage = reach(cfg) as HostedAdapter;
    expect((await storage.list('')).map((e) => e.path)).toEqual(expect.arrayContaining(['index.json', 'vault.bin', keyPath(created.record.owner)]));

    // A hosted storage makes no drop: « Add a device » goes the other way at once (the new device shows its code).
    expect(await makeDrop(cfg, 'AAAAAAAAAAAAAAAAAAAAAA')).toBeNull();
    const oldDeps = {
      storage,
      location: cfg.readUrl,
      sharing: async () => (await openSyncKeys(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, syncKeys: a.syncKeys })).sharing,
      certify: async (pub: { device: string; box: string }) => issueDeviceCert(masterIdentity(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, primaryIdentity: a.primaryIdentity }, { kind: 'primary' }), pub),
      register: (cert: Parameters<SyncController['addDevice']>[0], name: string) => a.ctl.addDevice(cert, name),
      trackSlot: (s: string, e: number) => a.ctl.trackSlot(s, e),
      makeDrop: (slot: string) => makeDrop(cfg, slot, { ttlDays: 2, quiet: true }),
    };
    const one = new DropSender(oldDeps);
    await one.start();
    expect(one.state.phase).toBe('no-drop');

    // The new device (another origin: it does not know the read address), the first one scans its code.
    const newDeps: NewDeviceDeps = { readAdapter: reader, writeAdapter: (c) => reach(c) };
    const receiver = new QrReceiver(newDeps, 'laptop');
    const offer = receiver.state;
    if (offer.phase !== 'showing') throw new Error(offer.phase);
    const sender = new QrSender(oldDeps);
    sender.scanned(offer.offer);
    await sender.approve({ kind: 'primary' });
    const shown = sender.state;
    if (shown.phase !== 'showing') throw new Error(`${shown.phase} ${JSON.stringify(shown)}`);
    await receiver.scanned(shown.reply);
    const r = receiver.state;
    if (r.phase !== 'approved') throw new Error(`${r.phase} ${JSON.stringify(r)}`);
    // The hosted storage (its address and token) came from the vault.
    expect(r.joined.storage).toEqual(cfg);
    await sender.poll();
    expect(sender.state.phase).toBe('done');

    // The new device syncs and publishes on the hosted storage.
    const j = joinedIdentity(r.joined, Date.now());
    const b = await device('laptop', { record: j.record, deviceKeys: j.secrets.deviceKeys, sharingKey: j.secrets.sharingKey, syncKeys: null, primaryIdentity: null, recoveryCopy: null }, r.joined.storage as HostedConfig);
    await b.ctl.refresh();
    expect(mine(b)).toEqual(mine(a));
    b.store.putSave({ place: place(100, 'From the laptop') });
    await b.ctl.publishNow();
    await a.ctl.refresh();
    expect(mine(a)).toContain('osm:node/100');
    expect(a.ctl.devices().map((x) => x.name).sort()).toEqual(['laptop', 'phone']);

    // Removed from the first device: a key change, everything re-encrypted and published.
    const rot2 = rotateStoredSharingKey(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, primaryIdentity: a.primaryIdentity }, { revokeDevices: [j.record.deviceId], newKey: true }, { kind: 'primary' });
    a.sharingKey = rot2.sealedForThisDevice;
    await a.ctl.declareLost(rot2, { cancelInvitations: false });
    const idx = verifyIndex((await storage.get('index.json'))!.data, { expectedOwner: a.record.owner });
    expect(idx.revoked_devices).toEqual([j.record.deviceId]);
    await b.ctl.refresh();
    expect(b.wiped).toEqual(['secrets', 'data']);

    // The recovery kit (12 words, read address) on a third device: the hosted storage comes back with it.
    const restored = await restoreWithPhrase(created.phrase, cfg.readUrl, newDeps);
    expect(restored.storage).toEqual(cfg);
    expect(restored.sharing.cert.rotation).toBe(idx.sharing_cert.rotation);
  }, 300_000);
  it('a new device shows the friends’ places at its first sync (friends on other hosted spaces)', async () => {
    const person = async (name: string) => {
      const cfg = await hostedGuest(name);
      const created = createIdentity({ primary: true });
      const rot = rotateStoredSharingKey(created.record, created.secrets, { location: cfg.readUrl }, { kind: 'primary' });
      const d = await device(name, { record: created.record, deviceKeys: created.secrets.deviceKeys, sharingKey: rot.sealedForThisDevice, syncKeys: null, primaryIdentity: created.secrets.primaryIdentity, recoveryCopy: encodeRecoveryCopy(rot.vaultCopy, rot.cert) }, cfg);
      return { cfg, created, d };
    };
    const sam = await person('Sam');
    const ben = await person('Ben');
    const cy = await person('Cy');
    sam.d.store.putSave({ place: place(1, 'Sam’s') });
    ben.d.store.putSave({ place: place(2, 'Ben’s') });
    cy.d.store.putSave({ place: place(3, 'Cy’s') });
    for (const x of [sam, ben, cy]) await x.d.ctl.refresh();
    for (const f of [ben, cy]) {
      await f.d.ctl.addContact({ location: sam.cfg.readUrl, owner: sam.created.record.owner, name: 'Sam', follow: true, share: true });
      await sam.d.ctl.addContact({ location: f.cfg.readUrl, owner: f.created.record.owner, name: f === ben ? 'Ben' : 'Cy', follow: true, share: true });
    }
    for (const x of [ben, cy, sam, ben, cy, sam]) await x.d.ctl.refresh();
    const theirs = (d: Dev, owner: string) => d.store.repo.db.all<{ place_id: string }>(`SELECT place_id FROM saves WHERE owner_id = ? AND deleted_at IS NULL`, [owner]).map((r) => r.place_id);
    expect(theirs(sam.d, ben.created.record.owner)).toEqual(['osm:node/2']);
    expect(theirs(sam.d, cy.created.record.owner)).toEqual(['osm:node/3']);

    // Sam's new device (the way a hosted space pairs), then its first sync.
    const storage = reach(sam.cfg);
    const a = sam.d;
    const oldDeps = {
      storage,
      location: sam.cfg.readUrl,
      sharing: async () => (await openSyncKeys(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, syncKeys: a.syncKeys })).sharing,
      certify: async (pub: { device: string; box: string }) => issueDeviceCert(masterIdentity(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, primaryIdentity: a.primaryIdentity }, { kind: 'primary' }), pub),
      register: (cert: Parameters<SyncController['addDevice']>[0], name: string) => a.ctl.addDevice(cert, name),
    };
    const receiver = new QrReceiver({ readAdapter: reader, writeAdapter: (c) => reach(c) }, 'laptop');
    const offer = receiver.state;
    if (offer.phase !== 'showing') throw new Error(offer.phase);
    const sender = new QrSender(oldDeps);
    sender.scanned(offer.offer);
    await sender.approve({ kind: 'primary' });
    const shown = sender.state;
    if (shown.phase !== 'showing') throw new Error(shown.phase);
    await receiver.scanned(shown.reply);
    const r = receiver.state;
    if (r.phase !== 'approved') throw new Error(`${r.phase} ${JSON.stringify(r)}`);
    const j = joinedIdentity(r.joined, Date.now());
    const b = await device('laptop', { record: j.record, deviceKeys: j.secrets.deviceKeys, sharingKey: j.secrets.sharingKey, syncKeys: null, primaryIdentity: null, recoveryCopy: null }, r.joined.storage as HostedConfig);
    await b.ctl.refresh();
    expect(theirs(b, ben.created.record.owner)).toEqual(['osm:node/2']);
    expect(theirs(b, cy.created.record.owner)).toEqual(['osm:node/3']);
  }, 300_000);

  it('a new device reads a friend who still seals to my earlier key (my key changed, their app did not read it yet)', async () => {
    const person = async (name: string) => {
      const cfg = await hostedGuest(name);
      const created = createIdentity({ primary: true });
      const rot = rotateStoredSharingKey(created.record, created.secrets, { location: cfg.readUrl }, { kind: 'primary' });
      const d = await device(name, { record: created.record, deviceKeys: created.secrets.deviceKeys, sharingKey: rot.sealedForThisDevice, syncKeys: null, primaryIdentity: created.secrets.primaryIdentity, recoveryCopy: encodeRecoveryCopy(rot.vaultCopy, rot.cert) }, cfg);
      return { cfg, created, d };
    };
    const sam = await person('Sam K');
    const ben = await person('Ben K');
    ben.d.store.putSave({ place: place(5, 'Ben’s') });
    for (const x of [sam, ben]) await x.d.ctl.refresh();
    // Ben shares with Sam without following them: his app never reads Sam's certificate again.
    await ben.d.ctl.addContact({ location: sam.cfg.readUrl, owner: sam.created.record.owner, name: 'Sam', follow: false, share: true });
    await sam.d.ctl.addContact({ location: ben.cfg.readUrl, owner: ben.created.record.owner, name: 'Ben', follow: true, share: false });
    // A pass of its own (`refresh` joins a pass already under way, such as the one a change starts after 3 s).
    const pass = async (d: Dev) => {
      await d.ctl.refresh();
      await d.ctl.refresh();
    };
    await ben.d.ctl.publishNow();
    await pass(sam.d);
    const theirs = (d: Dev, owner: string) => d.store.repo.db.all<{ place_id: string }>(`SELECT place_id FROM saves WHERE owner_id = ? AND deleted_at IS NULL`, [owner]).map((r) => r.place_id);
    expect(theirs(sam.d, ben.created.record.owner)).toEqual(['osm:node/5']);

    // Sam's key changes (a device removed); Ben's app publishes again, still sealed to the earlier key.
    const a = sam.d;
    const rot = rotateStoredSharingKey(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, primaryIdentity: a.primaryIdentity }, { newKey: true }, { kind: 'primary' });
    a.sharingKey = rot.sealedForThisDevice;
    await a.ctl.declareLost(rot, { cancelInvitations: false });
    ben.d.store.putSave({ place: place(6, 'Ben’s second') });
    await ben.d.ctl.publishNow();
    await pass(a);
    expect(theirs(a, ben.created.record.owner).sort()).toEqual(['osm:node/5', 'osm:node/6']);
    // Still sealed to the earlier key: Ben's app never read Sam's new certificate.
    expect(ben.d.ctl.snapshot().friends.find((f) => f.owner === sam.created.record.owner)?.follow).toBe(false);

    // Sam's new device: only the current key comes with the approval, the earlier one through the vault.
    const storage = reach(sam.cfg);
    const sender = new QrSender({
      storage,
      location: sam.cfg.readUrl,
      sharing: async () => (await openSyncKeys(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, syncKeys: a.syncKeys })).sharing,
      certify: async (pub: { device: string; box: string }) => issueDeviceCert(masterIdentity(a.record, { deviceKeys: a.deviceKeys, sharingKey: a.sharingKey, primaryIdentity: a.primaryIdentity }, { kind: 'primary' }), pub),
      register: (cert: Parameters<SyncController['addDevice']>[0], name: string) => a.ctl.addDevice(cert, name),
    });
    const receiver = new QrReceiver({ readAdapter: reader, writeAdapter: (c) => reach(c) }, 'laptop');
    const offer = receiver.state;
    if (offer.phase !== 'showing') throw new Error(offer.phase);
    sender.scanned(offer.offer);
    await sender.approve({ kind: 'primary' });
    const shown = sender.state;
    if (shown.phase !== 'showing') throw new Error(shown.phase);
    await receiver.scanned(shown.reply);
    const r = receiver.state;
    if (r.phase !== 'approved') throw new Error(`${r.phase} ${JSON.stringify(r)}`);
    const j = joinedIdentity(r.joined, Date.now());
    const b = await device('laptop', { record: j.record, deviceKeys: j.secrets.deviceKeys, sharingKey: j.secrets.sharingKey, syncKeys: null, primaryIdentity: null, recoveryCopy: null }, r.joined.storage as HostedConfig);
    await pass(b);
    expect(theirs(b, ben.created.record.owner).sort()).toEqual(['osm:node/5', 'osm:node/6']);
  }, 300_000);
});
