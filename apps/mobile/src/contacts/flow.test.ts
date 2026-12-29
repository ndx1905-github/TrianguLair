/**
 * Full scenario between simulated users (T-208 acceptance criterion, T-209 revocation), through
 * the ContactsService and the real sync engine: sql.js databases (the web driver), in-memory
 * storages reached by "HTTPS" through a shared map, real crypto. No React.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import {
  devicePublicKeys,
  generateDeviceKeys,
  generateRecoveryPhrase,
  generateVaultDataKey,
  generateX25519KeyPair,
  identityFromPhrase,
  issueDeviceCert,
  issueSharingCert,
  ready,
  toB64Url,
  type DeviceSigner,
  type Identity,
  type SharingKey,
} from '@triangulair/crypto';
import { DataStore } from '@triangulair/data';
import { MemoryAdapter, type StorageAdapter } from '@triangulair/storage';
import {
  MemoryStateStore,
  SyncEngine,
  dropInviteFile,
  inviteDropPath,
  inviteDropsOf,
  inviteHostPath,
  inviteInboxPrefix,
  listsReady,
  readInviteInbox,
  sealInviteDrop,
  withInviteDrop,
  type DropTarget,
} from '@triangulair/sync';

import { SqlJsDriver } from '../data/sqljsDriver';
import { findLink, MAX_INVITE_LINK_CHARS } from './links';
import { memoryKV, memorySecrets } from './local';
import { engineSyncPort, type SyncPort } from './port';
import { linkProblemOf } from './problems';
import { createContactsService, type ContactsService } from './service';

const SQL = await initSqlJs();
const DAY = 24 * 60 * 60 * 1000;

class World {
  readonly storages = new Map<string, StorageAdapter>();
  readAdapter = (location: string): StorageAdapter => {
    const s = this.storages.get(location);
    if (!s) throw new Error(`no storage at ${location}`);
    return s;
  };
}

interface User {
  name: string;
  identity: Identity;
  owner: string;
  signer: DeviceSigner;
  sharing: SharingKey;
  store: DataStore;
  engine: SyncEngine;
  svc: ContactsService;
  clock: { now: number };
}

let actor = 0;
/** Hosted invitations given back (hosted/friendHost.ts releaseHostedInvite). */
const released: string[] = [];
/** Drops of the test (a Nextcloud file drop): drop URL → the inviter's storage. */
const drops = new Map<string, StorageAdapter>();
const upload = async (d: DropTarget, file: string, bytes: Uint8Array) => {
  const target = d.kind === 'webdav' ? drops.get(d.url) : undefined;
  if (!target || bytes.length > 8192) return false;
  const id = /\/inbox\/([^/]+)\/$/.exec(d.url)![1]!;
  await target.put(inviteInboxPrefix(id) + file, bytes);
  return true;
};

async function user(w: World, name: string, opts: { storage?: boolean; clock?: { now: number }; friendKeys?: boolean; drops?: boolean } = {}): Promise<User> {
  const identity = identityFromPhrase(generateRecoveryPhrase());
  const keys = generateDeviceKeys();
  const signer: DeviceSigner = { keys, cert: issueDeviceCert(identity, devicePublicKeys(keys)) };
  const withStorage = opts.storage ?? true;
  const location = `https://${name}.example/tl/`;
  const kp = generateX25519KeyPair();
  const sharing: SharingKey = {
    keyPair: kp,
    cert: issueSharingCert(identity, kp.publicKey, { rotation: withStorage ? 1 : 0, ...(withStorage && { location }) }),
    vaultDataKey: generateVaultDataKey(),
  };
  const storage = withStorage ? new MemoryAdapter() : undefined;
  if (storage) w.storages.set(location, storage);
  const driver = new SqlJsDriver(new SQL.Database());
  const store = DataStore.open({ driver, meId: identity.owner, actor: (++actor).toString(16).padStart(32, '0') });
  const state = new MemoryStateStore();
  const clock = opts.clock ?? { now: Date.parse('2026-10-23T16:30:00Z') };
  // As the SyncProvider does: every pass reads a friend with the invitation keys of links I answered.
  let svc: ContactsService | null = null;
  const friendKeys = opts.friendKeys === false ? undefined : (owner: string) => svc?.invitationKeysFor(owner) ?? [];
  const engine = new SyncEngine({ store, state, sharing, device: signer, ...(storage && { storage }), readAdapter: w.readAdapter, fullCheckMs: 0, now: () => new Date(clock.now), ...(friendKeys && { friendKeys }) });
  let port: SyncPort = engineSyncPort({ engine, state, sharing: () => sharing.cert, device: () => signer, readAdapter: w.readAdapter });
  if (opts.drops) {
    const base = port;
    port = {
      ...base,
      makeInviteDrop: async (id, pk, expires) => {
        if (!storage) return false;
        const drop: DropTarget = { kind: 'webdav', url: `https://drop.example/${name}/inbox/${id}/` };
        drops.set(drop.url, storage);
        await storage.put(inviteDropPath(id), sealInviteDrop(drop, pk));
        base.updateRecords((r) => withInviteDrop(r, id, { drop, expires }, clock.now));
        return true;
      },
      removeInviteDrop: async (id) => base.updateRecords((r) => withInviteDrop(r, id, null, clock.now)),
      inviteDropIds: () => Object.entries(inviteDropsOf(base.records())).filter(([, e]) => !('removed' in e)).map(([id]) => id),
      readInviteInbox: (id, kp) => readInviteInbox(storage!, id, kp),
      dropInviteFile: (id, f) => dropInviteFile(storage!, id, f),
      readFile: async (loc, path, max) => (await w.readAdapter(loc).get(path, { maxBytes: max }))?.data ?? null,
      putInviteHost: async (id, sealed) => {
        await storage!.put(inviteHostPath(id), sealed);
      },
      removeInviteHost: async (id) => {
        await storage?.delete(inviteHostPath(id)).catch(() => undefined);
      },
    };
  }
  svc = await createContactsService({ port, local: memoryKV(), secrets: memorySecrets(), now: () => clock.now, upload, releaseHost: async (h) => void released.push(h.token) });
  return { name, identity, owner: identity.owner, signer, sharing, store, engine, svc: svc!, clock };
}

function point(id: number, name: string) {
  return { osm: { type: 'node' as const, id }, name, category: 'amenity=restaurant', geometry: { type: 'Point' as const, coordinates: [2.35 + id * 1e-4, 48.85] as [number, number] } };
}

function friendPlaces(u: User, owner: string): string[] {
  return u.store.repo.db.all<{ place_id: string }>(`SELECT place_id FROM saves WHERE owner_id = ? ORDER BY place_id`, [owner]).map((r) => r.place_id);
}

async function problemOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return linkProblemOf(e);
  }
  return 'none';
}

beforeAll(async () => {
  await ready();
});

describe('answers dropped in my storage (friend requests)', () => {
  it('the answer arrives by itself, sealed; a persistent request on both my devices; refusing on one clears the other', async () => {
    await listsReady();
    const w = new World();
    const alice = await user(w, 'alice', { drops: true });
    const sam = await user(w, 'sam', { drops: true });
    alice.store.putSave({ place: point(1, 'Shared') });
    await alice.engine.sync();
    const inv = await alice.svc.createInvitation({ name: '' });
    const opened = await sam.svc.openInvitation(inv.link);
    const r = await sam.svc.answerInvitation(opened.token, { name: 'Alice', shareBack: true, from: 'Sam' });
    expect(r.delivered).toBe(true);
    // Nothing yet until Alice's app reads the inbox; then a request named by the hint, nothing accepted.
    expect(alice.svc.friendRequests()).toEqual([]);
    expect(await alice.svc.pollRequests()).toBe(1);
    expect(alice.svc.friendRequests()).toMatchObject([{ owner: sam.owner, name: 'Sam' }]);
    expect(alice.svc.contacts()).toEqual([]);
    expect(await alice.svc.pollRequests()).toBe(0); // the file went
    // It survives: it is in the vault (another device of Alice's reads the same records).
    const records = alice.engine.book.records;
    expect(JSON.stringify(records)).toContain('freq');
    await alice.svc.refuseRequest(inv.id, sam.owner);
    expect(alice.svc.friendRequests()).toEqual([]);
    expect(alice.svc.contacts()).toEqual([]);

    // A second invitation: accepted from the request; the drop goes.
    const inv2 = await alice.svc.createInvitation({});
    const o2 = await sam.svc.openInvitation(inv2.link);
    expect((await sam.svc.answerInvitation(o2.token, { name: 'Alice', shareBack: true, from: 'Sam' })).delivered).toBe(true);
    await alice.svc.pollRequests();
    await alice.svc.acceptRequest(inv2.id, sam.owner);
    expect(alice.svc.contacts()).toMatchObject([{ owner: sam.owner, name: 'Sam', follow: true, share: { kind: 'all' } }]);
    expect(inviteDropsOf(alice.engine.book.records)[inv2.id]).toMatchObject({ removed: true });
    // Without a drop (an inviter on another storage), the return link as before.
    const bob = await user(w, 'bob');
    await bob.engine.sync();
    const inv3 = await bob.svc.createInvitation({});
    const o3 = await sam.svc.openInvitation(inv3.link);
    expect((await sam.svc.answerInvitation(o3.token, { name: 'Bob', shareBack: false })).delivered).toBe(false);
  });
});

describe('an invitation that carries a space on my server (hosted friend invitations)', () => {
  const host = (token: string) => async () => ({ server: 'https://cloud.example/nc', token });

  it('the space travels sealed next to my index; the friend opens it with the link; off gives it back', async () => {
    await listsReady();
    const w = new World();
    const alice = await user(w, 'alice', { drops: true });
    const sam = await user(w, 'sam', { drops: true, storage: false });
    await alice.engine.sync();
    const t1 = 'A'.repeat(43);
    const inv = await alice.svc.addFriendInvitation('Alice', host(t1));
    expect(alice.svc.invitations().find((i) => i.id === inv.id)?.hosted).toBe(true);
    expect(MAX_INVITE_LINK_CHARS).toBeGreaterThanOrEqual(inv.link.length); // the link itself is unchanged
    const opened = await sam.svc.openInvitation(inv.link);
    expect(opened.hosted).toEqual({ server: 'https://cloud.example/nc', token: t1 });
    // Bob, who has another invitation's key, cannot open it (sealed to this invitation's key).
    const other = await alice.svc.createInvitation({});
    const bob = await user(w, 'bob', { drops: true });
    expect((await bob.svc.openInvitation(other.link)).hosted).toBeUndefined();

    // Switch turned off: the file goes and the token is given back.
    expect(await alice.svc.setInvitationHost(inv.id, null)).toBe(false);
    expect(released).toContain(t1);
    expect((await sam.svc.openInvitation(inv.link)).hosted).toBeUndefined();
    // On again (the same invitation): a new token.
    const t2 = 'B'.repeat(43);
    expect(await alice.svc.setInvitationHost(inv.id, host(t2))).toBe(true);
    expect((await sam.svc.openInvitation(inv.link)).hosted?.token).toBe(t2);
    // The screen opened again with the switch off: the same invitation, without the space.
    const again = await alice.svc.addFriendInvitation('Alice', null);
    expect(again.id).toBe(inv.id);
    expect(released).toContain(t2);
    // Cancelled while carrying one: given back too.
    const t3 = 'C'.repeat(43);
    const inv3 = await alice.svc.createInvitation({ host: host(t3) });
    await alice.svc.cancelInvitation(inv3.id);
    expect(released).toContain(t3);
  });

  it('no space when my server refuses (no credits left): today\'s invitation', async () => {
    await listsReady();
    const w = new World();
    const alice = await user(w, 'alice', { drops: true });
    await alice.engine.sync();
    const inv = await alice.svc.createInvitation({ host: async () => null });
    expect(alice.svc.invitations().find((i) => i.id === inv.id)?.hosted).toBe(false);
    const sam = await user(w, 'sam', { drops: true, storage: false });
    expect((await sam.svc.openInvitation(inv.link)).hosted).toBeUndefined();
  });
});

describe('invitation by link and return link', () => {
  it('regular passes keep reading with the invitation key until the answer is accepted', async () => {
    const w = new World();
    const alice = await user(w, 'alice');
    const bob = await user(w, 'bob');
    const carol = await user(w, 'carol', { friendKeys: false });
    alice.store.putSave({ place: point(1, 'Shared') });
    await alice.engine.sync();
    for (const who of [bob, carol]) {
      const inv = await alice.svc.createInvitation({ name: who.name });
      const opened = await who.svc.openInvitation(inv.link);
      await who.svc.answerInvitation(opened.token, { name: 'Alice', shareBack: false });
      expect(friendPlaces(who, alice.owner)).toEqual(['osm:node/1']);
    }
    // Alice saves another place; regular passes (launch, foreground, edit) on both sides.
    alice.store.putSave({ place: point(3, 'Another') });
    await alice.engine.sync();
    await bob.engine.sync();
    await bob.engine.sync();
    expect(friendPlaces(bob, alice.owner)).toEqual(['osm:node/1', 'osm:node/3']);
    // Without the hook (what the app did before the wiring), the pass erases what the invitation showed.
    await carol.engine.sync();
    expect(friendPlaces(carol, alice.owner)).toEqual([]);
  });

  it('invite, see the places right away, answer, accept with re-encryption, then remove', async () => {
    const w = new World();
    const alice = await user(w, 'alice');
    const bob = await user(w, 'bob');
    alice.store.putSave({ place: point(1, 'Shared') });
    alice.store.putSave({ place: point(2, 'Private'), sharing: 'private' });
    await alice.engine.sync();

    // Inviting publishes the index that lists the invitation first; the link is short.
    const inv = await alice.svc.createInvitation({ name: 'Bob' });
    expect(inv.link.length).toBeLessThanOrEqual(MAX_INVITE_LINK_CHARS);
    expect(findLink(`Alice invites you: ${inv.link}`)!.link).toBe(inv.link);
    expect(alice.svc.invitations()).toMatchObject([{ id: inv.id, name: 'Bob', phase: 'waiting' }]);

    // Bob checks it against Alice's index, sees the same safety code, answers.
    const opened = await bob.svc.openInvitation(`Alice invites you: ${inv.link}`);
    expect(opened.owner).toBe(alice.owner);
    expect(opened.safety).toEqual(alice.svc.safetyCode(bob.owner));
    expect(opened.safety).toHaveLength(12);
    const { link: returnLink } = await bob.svc.answerInvitation(opened.token, { name: 'Alice', shareBack: true });
    expect(returnLink.startsWith('https://example.org/r#')).toBe(true);
    // Her shared place is visible right away (invitation key); the private one never.
    expect(friendPlaces(bob, alice.owner)).toEqual(['osm:node/1']);
    expect(bob.svc.contacts()).toMatchObject([{ owner: alice.owner, name: 'Alice', follow: true, share: { kind: 'all' }, verified: false, checkable: true }]);
    expect(bob.svc.invitationKeysFor(alice.owner)).toHaveLength(1);

    // Alice receives the answer from afar: a friend request ("Bob wants to be your friend"), then
    // Accept, with everything she shares with friends, both ways (spec "Adding a friend"); the
    // invitation key stops reading anything new (packs re-sealed with new pack keys).
    const invKey = bob.svc.invitationKeysFor(alice.owner)[0]!;
    const got = await alice.svc.receiveAnswer(`here: ${returnLink}`);
    expect(got).toEqual({ invitationId: inv.id, responder: bob.owner, decision: 'confirm', accepted: false });
    expect(alice.svc.friendRequests()).toMatchObject([{ invitationId: inv.id, owner: bob.owner, name: 'Bob' }]);
    await alice.svc.acceptRequest(inv.id, bob.owner);
    expect(alice.svc.friendRequests()).toEqual([]);
    // The same answer twice is still one responder, and nothing more to do.
    expect(await alice.svc.receiveAnswer(returnLink)).toMatchObject({ decision: 'already', accepted: false });
    const detail = alice.svc.answers(inv.id)!;
    expect(detail.warnings).toEqual([]);
    expect(detail.rows).toHaveLength(1);
    expect(detail.names[bob.owner]).toBe('Bob');
    expect(detail.safety[bob.owner]).toEqual(opened.safety);
    expect(alice.svc.invitations()[0]!.phase).toBe('accepted');
    expect(alice.svc.contacts()).toMatchObject([{ owner: bob.owner, name: 'Bob', follow: true, share: { kind: 'all' }, verified: false }]);
    const linkHolder = await user(w, 'mallory');
    const r = await linkHolder.engine.reader.read({ owner: alice.owner, location: 'https://alice.example/tl/', extraKeys: [invKey] });
    expect(r.status).not.toBe('error');
    expect(friendPlaces(linkHolder, alice.owner)).toEqual([]);
    // Bob reads her with his own key now.
    await bob.engine.sync();
    expect(friendPlaces(bob, alice.owner)).toEqual(['osm:node/1']);
    // And Alice sees Bob's (he shares back).
    bob.store.putSave({ place: point(7, 'Bob spot') });
    await bob.engine.sync();
    await alice.engine.sync();
    expect(friendPlaces(alice, bob.owner)).toEqual(['osm:node/7']);

    // "They see my places" off, then removal: Bob loses her places at his next sync.
    await alice.svc.setShare(bob.owner, { kind: 'none' });
    await bob.engine.sync();
    expect(friendPlaces(bob, alice.owner)).toEqual([]);
    await alice.svc.setShare(bob.owner, { kind: 'all' });
    await bob.engine.sync();
    expect(friendPlaces(bob, alice.owner)).toEqual(['osm:node/1']);
    await alice.svc.removeContact(bob.owner);
    expect(alice.svc.contacts()).toEqual([]);
    await bob.engine.sync();
    expect(friendPlaces(bob, alice.owner)).toEqual([]);
    expect(friendPlaces(alice, bob.owner)).toEqual([]);
  });

  it('an answer without a storage is accepted as "cannot be checked"; verified is local', async () => {
    const w = new World();
    const alice = await user(w, 'alice');
    const carol = await user(w, 'carol', { storage: false });
    alice.store.putSave({ place: point(1, 'Shared') });
    await alice.engine.sync();
    const inv = await alice.svc.createInvitation();
    const opened = await carol.svc.openInvitation(inv.link);
    const { link } = await carol.svc.answerInvitation(opened.token, { name: 'Alice', shareBack: true });
    // No storage: sharing back is recorded now, it starts with Carol's first publication.
    expect(carol.svc.contacts()[0]).toMatchObject({ share: { kind: 'all' }, follow: true });
    await alice.svc.receiveAnswer(link);
    expect(alice.svc.answers(inv.id)!.rows[0]!.warnings).toEqual(['uncheckable']);
    await alice.svc.acceptAnswer(inv.id, carol.owner, { name: 'Carol', share: { kind: 'all' }, follow: true });
    expect(alice.svc.contact(carol.owner)).toMatchObject({ checkable: false, follow: false, verified: false, share: { kind: 'all' } });
    await carol.engine.sync();
    expect(friendPlaces(carol, alice.owner)).toEqual(['osm:node/1']);
    // The safety code compared by QR: the mark is mine only.
    expect(alice.svc.matchSafetyQr(carol.owner, carol.svc.safetyQr(alice.owner))).toBe(true);
    expect(alice.svc.matchSafetyQr(carol.owner, 'tlsafe1:AAAA')).toBe(false);
    alice.svc.setVerified(carol.owner, true);
    expect(alice.svc.contact(carol.owner)!.verified).toBe(true);
    expect(carol.svc.contact(alice.owner)!.verified).toBe(false);
  });

  it('a device without this device\'s local values (restored with the kit) gets the verified mark and the name from the vault', async () => {
    const w = new World();
    const alice = await user(w, 'alice');
    const carol = await user(w, 'carol');
    const inv = await alice.svc.createInvitation({ name: 'Carol' });
    const opened = await carol.svc.openInvitation(inv.link);
    const { link } = await carol.svc.answerInvitation(opened.token, { name: 'Alice', shareBack: true });
    await alice.svc.receiveAnswer(link);
    await alice.svc.acceptAnswer(inv.id, carol.owner, { name: 'Carol', share: { kind: 'all' }, follow: true });
    alice.svc.setVerified(carol.owner, true);
    expect(alice.engine.contacts().find((c) => c.owner === carol.owner)!.verified).toBe(true); // in the vault record
    // The same vault, none of the device-local values (a new phone restored with the kit).
    const port = engineSyncPort({ engine: alice.engine, state: new MemoryStateStore(), sharing: () => alice.sharing.cert, device: () => alice.signer, readAdapter: w.readAdapter });
    const fresh = await createContactsService({ port, local: memoryKV(), secrets: memorySecrets(), now: () => alice.clock.now });
    expect(fresh.contact(carol.owner)).toMatchObject({ verified: true, name: '' });
    fresh.adoptName(carol.owner, ' Carol ');
    expect(fresh.contact(carol.owner)!.name).toBe('Carol');
    fresh.adoptName(carol.owner, 'Someone else'); // a name given here is kept
    expect(fresh.contact(carol.owner)!.name).toBe('Carol');
    // Taking the mark away reaches the vault too.
    fresh.setVerified(carol.owner, false);
    expect(fresh.contact(carol.owner)!.verified).toBe(false);
    expect(alice.engine.contacts().find((c) => c.owner === carol.owner)!.verified).toBe(false);
  });

  it('several answers, a late one after acceptance, one opened after expiry', async () => {
    const w = new World();
    const clock = { now: Date.parse('2026-10-23T16:30:00Z') };
    const alice = await user(w, 'alice', { clock });
    const bob = await user(w, 'bob', { clock });
    const eve = await user(w, 'eve', { clock });
    await alice.engine.sync();
    const inv = await alice.svc.createInvitation({ name: 'Bob' });
    const answer = async (u: User) => (await u.svc.answerInvitation((await u.svc.openInvitation(inv.link)).token, { name: 'A', shareBack: false })).link;
    const fromBob = await answer(bob);
    const fromEve = await answer(eve);
    // Bob's storage cannot be reached when his answer arrives: it is kept, not accepted.
    const bobStorage = w.storages.get('https://bob.example/tl/')!;
    w.storages.delete('https://bob.example/tl/');
    expect(await alice.svc.receiveAnswer(fromBob)).toMatchObject({ decision: 'confirm', accepted: false });
    expect(alice.svc.invitations()[0]!.phase).toBe('answered');
    w.storages.set('https://bob.example/tl/', bobStorage);
    // A second person answers the same link (it was forwarded): nobody is accepted, I choose.
    expect(await alice.svc.receiveAnswer(fromEve)).toMatchObject({ decision: 'choose', accepted: false });
    expect(alice.svc.invitations()[0]!.phase).toBe('several');
    const d = alice.svc.answers(inv.id)!;
    expect(d.warnings).toEqual(['several']);
    expect(d.rows.every((r) => r.confirm)).toBe(true);
    expect(alice.svc.contacts()).toEqual([]);
    await alice.svc.acceptAnswer(inv.id, bob.owner, { name: 'Bob', share: { kind: 'all' }, follow: false });
    expect(alice.svc.invitations()[0]!.phase).toBe('accepted-late');
    expect(alice.svc.answers(inv.id)!.warnings).toEqual(['late-after-accept']);

    // Single use: once one answer is accepted, a later one is never accepted automatically.
    const inv3 = await alice.svc.createInvitation();
    const a3 = async (u: User) => (await u.svc.answerInvitation((await u.svc.openInvitation(inv3.link)).token, { name: 'A', shareBack: false })).link;
    const bob3 = await a3(bob);
    const eve3 = await a3(eve);
    expect(await alice.svc.receiveAnswer(bob3)).toMatchObject({ decision: 'confirm', accepted: false });
    await alice.svc.acceptRequest(inv3.id, bob.owner);
    expect(await alice.svc.receiveAnswer(eve3)).toMatchObject({ decision: 'accepted-other', accepted: false });
    expect(alice.svc.friendRequests().filter((r) => r.invitationId === inv3.id)).toEqual([]);
    expect(alice.svc.contact(eve.owner)).toBeUndefined();
    expect(alice.svc.invitations().find((i) => i.id === inv3.id)!.phase).toBe('accepted-late');

    // Another invitation, answered on day 6, opened by Alice on day 8: flagged.
    const inv2 = await alice.svc.createInvitation();
    clock.now += 6 * DAY;
    const opened = await bob.svc.openInvitation(inv2.link);
    const late = (await bob.svc.answerInvitation(opened.token, { name: 'A', shareBack: false })).link;
    clock.now += 2 * DAY;
    // The link expired: never accepted without asking.
    expect(await alice.svc.receiveAnswer(late)).toMatchObject({ decision: 'confirm-expired', accepted: false });
    const d2 = alice.svc.answers(inv2.id)!;
    expect(d2.rows[0]).toMatchObject({ openedAfterExpiry: true, confirm: true });
    expect(d2.warnings).toEqual(['after-expiry']);
    // The link itself no longer opens.
    expect(await problemOf(eve.svc.openInvitation(inv2.link))).toBe('expired');
    // After the grace period, answers are no longer opened.
    clock.now += 7 * DAY;
    expect(await problemOf(alice.svc.receiveAnswer(late))).toBe('expired');
    expect(alice.svc.invitations().find((i) => i.id === inv2.id)!.phase).toBe('over');
  });

  it('face to face: the scanned answer is accepted at once and marked verified on both sides; name hints travel with the links', async () => {
    const w = new World();
    const alice = await user(w, 'alice');
    const bob = await user(w, 'bob');
    const eve = await user(w, 'eve');
    await alice.engine.sync();
    // "Add a friend": one invitation, reused while it is neither sent nor answered.
    const inv = await alice.svc.addFriendInvitation('Alice');
    expect(inv.link.endsWith('~Alice')).toBe(true);
    expect(inv.link.length).toBeLessThanOrEqual(MAX_INVITE_LINK_CHARS);
    expect(await alice.svc.addFriendInvitation('Alice')).toEqual(inv);
    expect(alice.svc.invitations()[0]).toMatchObject({ id: inv.id, unsent: true });
    // Someone else answered the link first (it was also sent by message).
    const fromEve = (await eve.svc.answerInvitation((await eve.svc.openInvitation(inv.link)).token, { name: '', shareBack: false })).link;
    const evesStorage = w.storages.get('https://eve.example/tl/')!;
    w.storages.delete('https://eve.example/tl/');
    await alice.svc.receiveAnswer(fromEve); // not accepted (unreachable): kept
    w.storages.set('https://eve.example/tl/', evesStorage);
    // Bob scans Alice's code: he is invited by "Alice", verified.
    const opened = await bob.svc.openInvitation(inv.link, { faceToFace: true });
    expect(opened.name).toBe('Alice');
    const { link } = await bob.svc.answerInvitation(opened.token, { name: opened.name, shareBack: true, verified: true, from: 'Bob' });
    expect(link.endsWith('~Bob')).toBe(true);
    expect(bob.svc.contact(alice.owner)).toMatchObject({ name: 'Alice', verified: true, follow: true, share: { kind: 'all' } });
    // Alice scans Bob's answer: accepted although Eve answered too (in person, who he is is not in doubt).
    expect(await alice.svc.receiveAnswer(link, { faceToFace: true })).toMatchObject({ decision: 'accept', accepted: true });
    expect(alice.svc.contact(bob.owner)).toMatchObject({ name: 'Bob', verified: true, follow: true, share: { kind: 'all' } });
    expect(alice.svc.contact(eve.owner)).toBeUndefined();
    // The next "Add a friend" makes a new invitation.
    expect((await alice.svc.addFriendInvitation('Alice')).id).not.toBe(inv.id);
  });

  it('refuses forged, withdrawn, foreign and own links; a key change cancels open invitations', async () => {
    const w = new World();
    const alice = await user(w, 'alice');
    const bob = await user(w, 'bob');
    await alice.engine.sync();
    const inv = await alice.svc.createInvitation();
    expect(await problemOf(alice.svc.openInvitation(inv.link))).toBe('own-link');
    expect(await problemOf(bob.svc.openInvitation('hello'))).toBe('malformed');
    // Another expiry (one bit changed in the fragment): another token, not listed.
    const f = findLink(inv.link)!.fragment;
    const bytes = Uint8Array.from(atob(f.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (f.length % 4)) % 4)), (c) => c.charCodeAt(0));
    bytes[57] = bytes[57]! ^ 1;
    expect(await problemOf(bob.svc.openInvitation(`https://example.org/i#${toB64Url(bytes)}`))).toBe('no-longer-works');
    // An answer to someone else's invitation.
    const carol = await user(w, 'carol');
    await carol.engine.sync();
    const other = await carol.svc.createInvitation();
    const toCarol = (await bob.svc.answerInvitation((await bob.svc.openInvitation(other.link)).token, { name: 'C', shareBack: false })).link;
    expect(await problemOf(alice.svc.receiveAnswer(toCarol))).toBe('not-mine');
    expect(await problemOf(alice.svc.receiveAnswer(inv.link))).toBe('wrong-kind');

    // Withdrawn: the link stops working.
    const rec = alice.engine.book.records.invitations.find((r) => r.id === inv.id)!;
    await alice.svc.cancelInvitation(inv.id);
    expect(alice.svc.invitations()).toEqual([]);
    // Another device of mine still had it (its copy merged back): still cancelled, never listed.
    alice.engine.book.records = { ...alice.engine.book.records, invitations: [...alice.engine.book.records.invitations, rec] };
    expect(alice.svc.invitations()).toEqual([]);
    expect(alice.engine.book.invitations().map((x) => x.invitation.id)).not.toContain(inv.id);
    expect(await problemOf(bob.svc.openInvitation(inv.link))).toBe('no-longer-works');

    // A new sharing certificate (storage move, key change) cancels the open ones.
    const inv3 = await alice.svc.createInvitation();
    const kp = generateX25519KeyPair();
    const next: SharingKey = { keyPair: kp, cert: issueSharingCert(alice.identity, kp.publicKey, { rotation: 2, location: 'https://alice.example/tl/' }), vaultDataKey: alice.sharing.vaultDataKey };
    await alice.engine.own!.rotate(next);
    alice.sharing.cert = next.cert;
    alice.sharing.keyPair = next.keyPair;
    await alice.engine.sync();
    expect(alice.svc.invitations().find((i) => i.id === inv3.id)!.phase).toBe('cancelled');
    expect(await problemOf(bob.svc.openInvitation(inv3.link))).toBe('no-longer-works');
  });

  it('a contact\'s key change becomes a notice', async () => {
    const w = new World();
    const alice = await user(w, 'alice');
    const bob = await user(w, 'bob');
    await alice.engine.sync();
    const inv = await alice.svc.createInvitation();
    await bob.svc.answerInvitation((await bob.svc.openInvitation(inv.link)).token, { name: 'Alice', shareBack: false });
    bob.svc.refresh();
    expect(bob.svc.notices()).toEqual([]);
    const kp = generateX25519KeyPair();
    const next: SharingKey = { keyPair: kp, cert: issueSharingCert(alice.identity, kp.publicKey, { rotation: 2, location: 'https://alice.example/tl/' }), vaultDataKey: alice.sharing.vaultDataKey };
    await alice.engine.own!.rotate(next);
    alice.sharing.cert = next.cert;
    await alice.engine.sync();
    await bob.engine.sync();
    bob.svc.refresh();
    expect(bob.svc.notices()).toMatchObject([{ owner: alice.owner, kind: 'key-changed' }]);
    bob.svc.dismissNotice(alice.owner);
    expect(bob.svc.notices()).toEqual([]);
  });
});
