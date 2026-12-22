// SPDX-License-Identifier: MPL-2.0
/**
 * Friend requests dropped in my storage (invite-inbox.ts) and kept in my vault (contacts.ts
 * `idrops`, `freq`): the drop is sealed to the invitation key, answers are sealed and size-limited,
 * junk is deleted, and the requests and refusals merge across my devices (a refusal sticks).
 */
import { createInvitation, generateX25519KeyPair, invitationRecord, parseInvitationLink } from '@triangulair/crypto';
import { describe, expect, it } from 'vitest';
import {
  DROP_MAX_BYTES,
  InviteDropError,
  MAX_DROPPED_RESPONSE_BYTES,
  MAX_INBOX_FILES,
  clearInviteDrop,
  dropInviteFile,
  friendRequestKey,
  friendRequestsOf,
  inviteDropPath,
  inviteDropsOf,
  inviteInboxPrefix,
  listsReady,
  mergeBooks,
  newInboxFile,
  openInviteAnswer,
  openInviteDrop,
  readInviteInbox,
  sealInviteAnswer,
  sealInviteDrop,
  withFriendRequest,
  withInviteDrop,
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
