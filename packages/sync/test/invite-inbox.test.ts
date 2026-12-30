// SPDX-License-Identifier: MPL-2.0
/**
 * Friend requests dropped in my storage (invite-inbox.ts) and kept in my vault (contacts.ts
 * `idrops`, `freq`): the drop is sealed to the invitation key, answers are sealed and size-limited,
 * junk is deleted, and the requests and refusals merge across my devices (a refusal sticks).
 */
import { createInvitation, generateX25519KeyPair, invitationRecord, parseInvitationLink } from '@triangulair/crypto';
import { describe, expect, it } from 'vitest';
import {
  CANCELLED_KEEP_MS,
  DROP_MAX_BYTES,
  cancelledInvitationsOf,
  withCancelledInvitation,
  InviteDropError,
  MAX_DROPPED_RESPONSE_BYTES,
  MAX_INBOX_FILES,
  clearInviteDrop,
  dropInviteFile,
  friendRequestKey,
  friendRequestsOf,
  inviteDropPath,
  inviteDropsOf,
  inviteHostPath,
  hostOfferPath,
  openHostOffer,
  sealHostOffer,
  inviteInboxPrefix,
  listsReady,
  mergeBooks,
  newInboxFile,
  openInviteAnswer,
  openInviteDrop,
  openInviteHost,
  openInviteHostFile,
  checkPreAcceptProof,
  preAcceptProof,
  preAnswerPath,
  PRE_PROOF_BYTES,
  readInviteInbox,
  sealInviteAnswer,
  sealInviteDrop,
  sealInviteHost,
  withFriendRequest,
  withInviteDrop,
  preAcceptedOf,
  withPreAccepted,
  linkVerifiedOf,
  withLinkVerified,
  type DropTarget,
} from '../src/index.ts';
import { addDevice, makeUser, World } from './helpers.ts';

await listsReady();

const drop: DropTarget = { kind: 'webdav', url: 'https://cloud.example/public.php/dav/files/AbCdEf123/' };

function anna() {
  const w = new World();
  const a = addDevice(w, makeUser(w, 'anna'));
  const { invitation, fragment } = createInvitation(a.signer, a.user.sharing.cert);
  const received = parseInvitationLink(`https://example.org/i#${fragment}`);
  return { a, invitation, keyPair: received.keyPair, records: { ...a.engine.book.records, invitations: [invitationRecord(invitation)] } };
}

describe('invite drops', () => {
  it('the drop is sealed to the invitation key: the link holder opens it, nobody else', () => {
    const { invitation, keyPair } = anna();
    const sealed = sealInviteDrop({ ...drop, share: '42' } as DropTarget, keyPair.publicKey);
    expect(openInviteDrop(sealed, keyPair)).toEqual(drop); // the share id stays mine
    expect(() => openInviteDrop(sealed, generateX25519KeyPair())).toThrow(InviteDropError);
    expect(inviteDropPath(invitation.id)).toBe(`invites/${invitation.id}.bin`);
    expect(inviteInboxPrefix(invitation.id)).toBe(`inbox/${invitation.id}/`);
    expect(() => inviteDropPath('../x')).toThrow(InviteDropError);
  });

  it('answers are sealed with the name hint and size-limited to the drop cap', () => {
    const { keyPair } = anna();
    const response = new Uint8Array(2500).fill(7);
    const sealed = sealInviteAnswer({ response, from: 'Sam\u0000' }, keyPair.publicKey);
    expect(sealed.length).toBeLessThanOrEqual(DROP_MAX_BYTES);
    expect(openInviteAnswer(sealed, keyPair)).toEqual({ response, from: 'Sam' });
    expect(() => openInviteAnswer(sealed, generateX25519KeyPair())).toThrow(/notForMe/);
    // A long name is cut, the biggest response that fits still fits, one byte more does not.
    const max = sealInviteAnswer({ response: new Uint8Array(MAX_DROPPED_RESPONSE_BYTES).fill(1), from: 'é'.repeat(200) }, keyPair.publicKey);
    expect(max.length).toBeLessThanOrEqual(DROP_MAX_BYTES);
    expect(openInviteAnswer(max, keyPair).from.length).toBeLessThanOrEqual(36);
    expect(() => sealInviteAnswer({ response: new Uint8Array(MAX_DROPPED_RESPONSE_BYTES + 1) }, keyPair.publicKey)).toThrow(/tooLarge/);
    expect(() => openInviteAnswer(new Uint8Array(DROP_MAX_BYTES + 1), keyPair)).toThrow(/tooLarge/);
  });

  it('the inbox is read with the invitation key; junk and oversized files are deleted, count-limited', async () => {
    const { a, invitation, keyPair } = anna();
    const s = a.user.storage;
    const prefix = inviteInboxPrefix(invitation.id);
    await s.put(prefix + newInboxFile(), sealInviteAnswer({ response: new Uint8Array([1, 2, 3]), from: 'Sam' }, keyPair.publicKey));
    await s.put(prefix + newInboxFile(), new Uint8Array(100)); // junk
    await s.put(prefix + newInboxFile(), sealInviteAnswer({ response: new Uint8Array([4]) }, generateX25519KeyPair().publicKey)); // another key
    await s.put(prefix + newInboxFile(), new Uint8Array(DROP_MAX_BYTES + 10)); // too big
    await s.put(prefix + 'not-an-answer.txt', new Uint8Array(3)); // not read
    const got = await readInviteInbox(s, invitation.id, keyPair);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ from: 'Sam', response: new Uint8Array([1, 2, 3]) });
    expect((await s.list(prefix)).length).toBe(2); // the answer and the file that is not one
    await dropInviteFile(s, invitation.id, got[0]!.file);
    expect(await readInviteInbox(s, invitation.id, keyPair)).toEqual([]);
    for (let i = 0; i < MAX_INBOX_FILES + 3; i++) await s.put(`${prefix}${(1.7e12 + i).toString(36)}-aaaaaaaaaaaa.tls`, sealInviteAnswer({ response: new Uint8Array([i]) }, keyPair.publicKey));
    expect(await readInviteInbox(s, invitation.id, keyPair)).toHaveLength(MAX_INBOX_FILES);
    await s.put(inviteDropPath(invitation.id), sealInviteDrop(drop, keyPair.publicKey));
    await clearInviteDrop(s, invitation.id);
    expect(await s.list(prefix)).toEqual([]);
    expect(await s.get(inviteDropPath(invitation.id))).toBeNull();
    await expect(dropInviteFile(s, invitation.id, '../index.json')).rejects.toThrow();
  });
});

describe('friend requests in the vault', () => {
  it('drops and requests merge across my devices; a refusal sticks; answering on one clears the other', () => {
    const { invitation, records } = anna();
    const now = Date.now();
    const sam = 'ed25519:' + 'A'.repeat(43);
    let one = withInviteDrop(records, invitation.id, { drop, expires: now + 86_400_000 }, now);
    one = withFriendRequest(one, invitation.id, sam, { name: 'Sam' }, now);
    // My other device got the same vault, then I refuse on it.
    let two = withFriendRequest(one, invitation.id, sam, { refused: true }, now + 5);
    two = withInviteDrop(two, invitation.id, null, now + 5);
    // The first device, meanwhile, saw the answer again (a later hint, no refusal).
    one = withFriendRequest(one, invitation.id, sam, { name: 'Sam B.' }, now + 10);
    for (const merged of [mergeBooks(one, two), mergeBooks(two, one)]) {
      const r = friendRequestsOf(merged)[friendRequestKey(invitation.id, sam)];
      expect(r?.refused).toBe(true);
      expect(inviteDropsOf(merged)[invitation.id]).toMatchObject({ removed: true });
    }
    // A refusal is never undone by a later hint on the same vault.
    const again = withFriendRequest(two, invitation.id, sam, { name: 'Sam' }, now + 20);
    expect(friendRequestsOf(again)[friendRequestKey(invitation.id, sam)]?.refused).toBe(true);
  });

  it('entries dated beyond the clock are refused; entries of invitations gone are pruned', () => {
    const { invitation, records } = anna();
    const sam = 'ed25519:' + 'B'.repeat(43);
    const far = withFriendRequest(records, invitation.id, sam, { name: 'Thief' }, Number.MAX_SAFE_INTEGER - 10);
    expect(friendRequestsOf(mergeBooks(records, far))).toEqual({});
    const ghost = withFriendRequest(records, 'GhostInvitation01', sam, { name: 'X' });
    const pruned = withFriendRequest({ ...ghost }, invitation.id, sam, { name: 'Sam' });
    expect(Object.keys(friendRequestsOf(pruned))).toEqual([friendRequestKey(invitation.id, sam)]);
  });
});

describe('cancelled invitations (« Annuler le lien »)', () => {
  it('a cancel on one device is not undone by a merge with a device that still has the invitation', () => {
    const { invitation, records } = anna();
    const now = Date.now();
    const a = withCancelledInvitation(records, invitation.id, now);
    expect(a.invitations).toEqual([]);
    expect(Object.keys(cancelledInvitationsOf(a, now))).toEqual([invitation.id]);
    for (const merged of [mergeBooks(a, records, { now }), mergeBooks(records, a, { now })]) {
      expect(merged.invitations.map((i) => i.id)).toEqual([]);
      // Merged again with the old copy (a device that synced late): still cancelled.
      expect(mergeBooks(merged, records, { now: now + 1000 }).invitations).toEqual([]);
    }
    // A tombstone dated beyond the clock is refused; old ones are pruned once the invitation cannot exist any more.
    expect(mergeBooks(records, withCancelledInvitation(records, invitation.id, Number.MAX_SAFE_INTEGER - 10), { now }).invitations).toHaveLength(1);
    expect(cancelledInvitationsOf(a, now + CANCELLED_KEEP_MS + 1)).toEqual({});
  });

  it('two devices: cancelled on A while B still lists it; after syncing both, neither lists it again', async () => {
    const w = new World();
    const user = makeUser(w, 'anna');
    const a = addDevice(w, user);
    await a.engine.sync();
    const b = addDevice(w, user);
    await b.engine.sync();
    const { invitation } = createInvitation(a.signer, a.user.sharing.cert);
    a.engine.addInvitation(invitation);
    await a.engine.sync({ publish: true });
    await b.engine.sync();
    const ids = (d: typeof a) => d.engine.book.invitations().map((x) => x.invitation.id);
    expect(ids(b)).toEqual([invitation.id]);
    // Cancelled on A; B, offline, still has it (and even writes its vault again).
    a.engine.book.records = withCancelledInvitation(a.engine.book.records, invitation.id);
    a.engine.own?.touchVault();
    b.engine.own?.touchVault();
    await a.engine.sync({ publish: true });
    expect(ids(a)).toEqual([]);
    await b.engine.sync();
    expect(ids(b)).toEqual([]);
    expect(b.engine.book.records.invitations.map((i) => i.id)).toEqual([]);
    await a.engine.sync();
    await b.engine.sync();
    expect(ids(a)).toEqual([]);
    expect(ids(b)).toEqual([]);
  });
});

describe('a space on the inviter\'s server (invites/<id>.host.bin)', () => {
  const host = { server: 'https://cloud.example/nc', token: 'A'.repeat(43) };

  it('opens only with the invitation key, and keeps the server and token', () => {
    const kp = generateX25519KeyPair();
    const other = generateX25519KeyPair();
    const sealed = sealInviteHost(host, kp.publicKey);
    expect(openInviteHost(sealed, kp)).toEqual(host);
    expect(() => openInviteHost(sealed, other)).toThrow(InviteDropError);
    expect(inviteHostPath('abcdEFGH12')).toBe('invites/abcdEFGH12.host.bin');
    expect(() => inviteHostPath('../x')).toThrow(InviteDropError);
  });

  it('refuses a bad server or token', () => {
    const kp = generateX25519KeyPair();
    for (const bad of [{ ...host, token: 'short' }, { ...host, server: 'javascript:alert(1)' }, { ...host, server: 'https://u:p@cloud.example' }]) {
      expect(() => sealInviteHost(bad, kp.publicKey)).toThrow(InviteDropError);
    }
  });
});

describe('pre-accepted links (one-step hosted invitations)', () => {
  const host = { server: 'https://cloud.example/nc', token: 'B'.repeat(43) };

  it('the host file says pre-accepted, the guest name and used; an older reader still gets the space', () => {
    const kp = generateX25519KeyPair();
    const sealed = sealInviteHost(host, kp.publicKey, { pre: true, name: '  Léa\u0007  la\nnièce ' });
    expect(openInviteHostFile(sealed, kp)).toEqual({ host, pre: true, name: 'Léa la nièce' });
    expect(openInviteHost(sealed, kp)).toEqual(host);
    expect(openInviteHostFile(sealInviteHost(host, kp.publicKey, { pre: true, used: true }), kp)).toEqual({ host, pre: true, used: true });
    // Without extras: exactly the version-1 file of earlier apps.
    expect(openInviteHostFile(sealInviteHost(host, kp.publicKey), kp)).toEqual({ host });
    expect(openInviteHostFile(sealInviteHost(host, kp.publicKey, { name: 'x'.repeat(200) }), kp).name).toHaveLength(40);
  });

  it('the proof of the link secret: bound to the answer bytes and to the link, checked in constant time', () => {
    const { keyPair } = anna();
    const other = anna().keyPair;
    const response = new Uint8Array(600).fill(7);
    const proof = preAcceptProof(keyPair.secretKey, response);
    expect(proof).toHaveLength(PRE_PROOF_BYTES);
    expect(checkPreAcceptProof(keyPair.secretKey, response, proof)).toBe(true);
    // Another link, another answer, a changed byte, no proof: refused.
    expect(checkPreAcceptProof(other.secretKey, response, proof)).toBe(false);
    const changed = response.slice();
    changed[10] = 8;
    expect(checkPreAcceptProof(keyPair.secretKey, changed, proof)).toBe(false);
    const flipped = proof.slice();
    flipped[0]! ^= 1;
    expect(checkPreAcceptProof(keyPair.secretKey, response, flipped)).toBe(false);
    expect(checkPreAcceptProof(keyPair.secretKey, response, undefined)).toBe(false);
    expect(checkPreAcceptProof(keyPair.secretKey, response, proof.slice(0, 16))).toBe(false);
    // Not the invitation's public key: knowing it is not holding the link.
    expect(checkPreAcceptProof(keyPair.publicKey, response, preAcceptProof(keyPair.publicKey, response))).toBe(true);
    expect(checkPreAcceptProof(keyPair.secretKey, response, preAcceptProof(keyPair.publicKey, response))).toBe(false);
  });

  it('the version-2 frame carries the proof, opens only where pre-accepted answers are read', () => {
    const { keyPair } = anna();
    const response = new Uint8Array(900).fill(3);
    const proof = preAcceptProof(keyPair.secretKey, response);
    const sealed = sealInviteAnswer({ response, from: 'Léa', proof }, keyPair.publicKey);
    expect(openInviteAnswer(sealed, keyPair, { pre: true })).toEqual({ response, from: 'Léa', proof });
    // An inbox (older apps, and this one) takes version 1 only.
    expect(() => openInviteAnswer(sealed, keyPair)).toThrow(/invalid/);
    // A plain answer opened where pre-accepted ones are read: no proof.
    expect(openInviteAnswer(sealInviteAnswer({ response, from: 'Léa' }, keyPair.publicKey), keyPair, { pre: true })).toEqual({ response, from: 'Léa' });
    expect(() => sealInviteAnswer({ response, proof: proof.slice(1) }, keyPair.publicKey)).toThrow(InviteDropError);
    expect(() => sealInviteAnswer({ response: new Uint8Array(MAX_DROPPED_RESPONSE_BYTES), proof }, keyPair.publicKey)).toThrow(/tooLarge/);
    expect(preAnswerPath('abcdEFGH12')).toBe('answers/abcdEFGH12.bin');
    expect(() => preAnswerPath('../x')).toThrow(InviteDropError);
  });
});

describe('pre-accepted invitations and "verified by the link" in my vault', () => {
  const host = { server: 'https://cloud.example', token: 'C'.repeat(43) };

  it('every device of mine knows the invitation is pre-accepted; switching it off sticks across a merge', () => {
    const { invitation, records } = anna();
    const now = Date.now();
    const one = withPreAccepted(records, invitation.id, { host, name: ' Léa ' }, now);
    expect(preAcceptedOf(one)).toEqual({ [invitation.id]: { host, name: 'Léa', at: now } });
    for (const merged of [mergeBooks(one, records, { now }), mergeBooks(records, one, { now })]) expect(preAcceptedOf(merged)[invitation.id]?.host).toEqual(host);
    const off = withPreAccepted(one, invitation.id, null, now + 5);
    expect(preAcceptedOf(off)).toEqual({});
    for (const merged of [mergeBooks(one, off, { now }), mergeBooks(off, one, { now })]) expect(preAcceptedOf(merged)).toEqual({});
  });

  it('refuses a bad space, entries dated beyond the clock; prunes invitations gone (cancelled)', () => {
    const { invitation, records } = anna();
    const now = Date.now();
    expect(() => withPreAccepted(records, invitation.id, { host: { ...host, token: 'x' } }, now)).toThrow(InviteDropError);
    const far = withPreAccepted(records, invitation.id, { host }, Number.MAX_SAFE_INTEGER - 10);
    expect(preAcceptedOf(mergeBooks(records, far, { now }))).toEqual({});
    const one = withPreAccepted(records, invitation.id, { host }, now);
    const cancelled = withCancelledInvitation(one, invitation.id, now + 1);
    expect(preAcceptedOf(mergeBooks(one, cancelled, { now: now + 2 }))).toEqual({});
  });

  it('"verified by the link": on, off, merged latest first', () => {
    const { records } = anna();
    const sam = 'ed25519:' + 'D'.repeat(43);
    const now = Date.now();
    const on = withLinkVerified(records, sam, true, now);
    expect([...linkVerifiedOf(on)]).toEqual([sam]);
    expect(withLinkVerified(on, sam, true, now + 1)).toBe(on);
    const off = withLinkVerified(on, sam, false, now + 2);
    expect([...linkVerifiedOf(off)]).toEqual([]);
    for (const merged of [mergeBooks(on, off, { now }), mergeBooks(off, on, { now })]) expect([...linkVerifiedOf(merged)]).toEqual([]);
    expect(withLinkVerified(records, sam, false, now)).toBe(records);
  });
});

describe('a space offered to a friend I already have (offers/<name>.bin)', () => {
  it('the same file name from both sides, opened only by them, with its expiry', () => {
    const me = generateX25519KeyPair();
    const friend = generateX25519KeyPair();
    const other = generateX25519KeyPair();
    const path = hostOfferPath(me, friend.publicKey);
    expect(path).toMatch(/^offers\/[0-9a-f]{32}\.bin$/);
    expect(hostOfferPath(friend, me.publicKey)).toBe(path);
    expect(hostOfferPath(other, me.publicKey)).not.toBe(path);
    const o = { host: { server: 'https://cloud.example', token: 'Z'.repeat(43) }, expires: 1_900_000_000_000 };
    const sealed = sealHostOffer(o, friend.publicKey);
    expect(openHostOffer(sealed, friend)).toEqual(o);
    expect(() => openHostOffer(sealed, other)).toThrow(InviteDropError);
    expect(() => sealHostOffer({ ...o, expires: 0 }, friend.publicKey)).toThrow(InviteDropError);
  });
});
