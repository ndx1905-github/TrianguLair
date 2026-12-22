// SPDX-License-Identifier: MPL-2.0
/**
 * Friend requests that arrive by themselves (spec "Adding a friend", "Answers dropped in my
 * storage"): the answer to one of my invitations is dropped in my storage by my friend's app,
 * instead of a return link they send me back. It reuses the drops of personal links
 * (personal-links.ts, inbox.ts): a Nextcloud upload-only share or an S3 POST policy for one inbox
 * folder `inbox/<invitation id>/`, size- and count-capped by the Nextcloud app (FriendsCorsPlugin)
 * or by the policy.
 *
 * - **Where to drop.** The invitation link is the frozen format (no room for a drop, and it must
 *   stay short for its QR code). The drop is published next to my index instead, at
 *   `invites/<invitation id>.bin`, sealed (`crypto_box_seal`) to the invitation's X25519 public
 *   key: only someone holding the link opens it. Without the file (another storage, an older app,
 *   no drop possible), the friend sends the return link as before.
 * - **What is dropped.** The return-link bytes (the frozen response format: device-signed, sealed
 *   to the invitation key) and the friend's first name as a hint, sealed again to the invitation
 *   key, at most DROP_MAX_BYTES. My app reads the inbox of each open invitation that has a drop,
 *   opens each file with the invitation key and handles the answer exactly as an opened return
 *   link: the crypto package checks it. Files that do not open, or are too big, are deleted.
 * - **Nothing is accepted by itself.** A dropped answer becomes a friend request that I accept or
 *   refuse; my decision is kept in my vault (`freq` in contacts.ts), so every device of mine shows
 *   the same requests and answering on one clears the others.
 *
 * Bytes of the sealed plaintext (version 1):
 *   0  1  version = 1
 *   1  1  length n of the name hint (UTF-8, at most MAX_HINT_BYTES)
 *   2  n  name hint
 *   …     return-link bytes (the rest)
 */
import _sodium from 'libsodium-wrappers-sumo';
import type { KeyPair } from '@triangulair/crypto';
import { NotFound, TooLarge, type StorageAdapter } from '@triangulair/storage';
import { DROP_MAX_BYTES, MAX_INBOX_FILES, checkDrop, inboxPrefix, isInboxFile, type DropTarget } from './personal-links.ts';

export const INVITE_DROP_VERSION = 1;
export const INVITE_ANSWER_VERSION = 1;
/** Where my invitations' drops are published (read address), one file per invitation. */
export const INVITES_DIR = 'invites';
/** A name hint in a dropped answer (the same bound as the link's `~name`, with UTF-8 room). */
export const MAX_HINT_BYTES = 72;
/** Overhead of `crypto_box_seal`. */
const SEAL_BYTES = 48;
/** Largest return-link bytes that fit a drop once framed and sealed. */
export const MAX_DROPPED_RESPONSE_BYTES = DROP_MAX_BYTES - SEAL_BYTES - 2 - MAX_HINT_BYTES;
const ID_RE = /^[A-Za-z0-9_-]{8,32}$/;

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export class InviteDropError extends Error {
  constructor(readonly problem: 'tooLarge' | 'notForMe' | 'invalid') {
    super(`invite drop: ${problem}`);
    this.name = 'InviteDropError';
  }
}

function sodium(): typeof _sodium {
  if (typeof (_sodium as { crypto_box_seal?: unknown }).crypto_box_seal !== 'function') throw new Error('invite drops: call `await listsReady()` first');
  return _sodium;
}

function checkId(id: string): string {
  if (!ID_RE.test(id)) throw new InviteDropError('invalid');
  return id;
}

/** The published file that tells a link holder where to drop their answer. */
export const inviteDropPath = (invitationId: string): string => `${INVITES_DIR}/${checkId(invitationId)}.bin`;
/** The inbox folder of one invitation (the same layout as personal links' inboxes). */
export const inviteInboxPrefix = (invitationId: string): string => inboxPrefix(checkId(invitationId));

/** `invites/<id>.bin`: the drop, sealed to the invitation's public key. */
export function sealInviteDrop(drop: DropTarget, invitationPublicKey: Uint8Array): Uint8Array {
  const { share: _share, ...d } = drop as DropTarget & { share?: string };
  return sodium().crypto_box_seal(enc.encode(JSON.stringify({ v: INVITE_DROP_VERSION, drop: checkDrop(d) })), invitationPublicKey);
}

/** The drop in `invites/<id>.bin`, opened with the invitation key pair (from the link). Throws InviteDropError. */
export function openInviteDrop(bytes: Uint8Array, invitation: KeyPair): DropTarget {
  if (!(bytes instanceof Uint8Array) || bytes.length > 4096) throw new InviteDropError('tooLarge');
  let raw: unknown;
  try {
    raw = JSON.parse(dec.decode(sodium().crypto_box_seal_open(bytes, invitation.publicKey, invitation.secretKey)));
  } catch {
    throw new InviteDropError('notForMe');
  }
  const o = raw as { v?: unknown; drop?: unknown } | null;
  if (!o || o.v !== INVITE_DROP_VERSION) throw new InviteDropError('invalid');
  try {
    return checkDrop(o.drop);
  } catch {
    throw new InviteDropError('invalid');
  }
}

function hintBytes(name: string): Uint8Array {
  // eslint-disable-next-line no-control-regex
  let s = (typeof name === 'string' ? name : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  let b = enc.encode(s);
  while (b.length > MAX_HINT_BYTES) {
    s = [...s].slice(0, -1).join('');
    b = enc.encode(s);
  }
  return b;
}

/** An answer to drop: the return-link bytes and my first name, sealed to the invitation key. Throws InviteDropError('tooLarge'). */
export function sealInviteAnswer(a: { response: Uint8Array; from?: string }, invitationPublicKey: Uint8Array): Uint8Array {
  const hint = hintBytes(a.from ?? '');
  if (a.response.length === 0 || a.response.length > MAX_DROPPED_RESPONSE_BYTES) throw new InviteDropError('tooLarge');
  const plain = new Uint8Array(2 + hint.length + a.response.length);
  plain[0] = INVITE_ANSWER_VERSION;
  plain[1] = hint.length;
  plain.set(hint, 2);
  plain.set(a.response, 2 + hint.length);
  const sealed = sodium().crypto_box_seal(plain, invitationPublicKey);
  if (sealed.length > DROP_MAX_BYTES) throw new InviteDropError('tooLarge');
  return sealed;
}

/** A dropped answer opened with the invitation key pair. Throws InviteDropError. */
export function openInviteAnswer(bytes: Uint8Array, invitation: KeyPair): { response: Uint8Array; from: string } {
  if (!(bytes instanceof Uint8Array) || bytes.length > DROP_MAX_BYTES) throw new InviteDropError('tooLarge');
  let plain: Uint8Array;
  try {
    plain = sodium().crypto_box_seal_open(bytes, invitation.publicKey, invitation.secretKey);
  } catch {
    throw new InviteDropError('notForMe');
  }
  if (plain.length < 3 || plain[0] !== INVITE_ANSWER_VERSION) throw new InviteDropError('invalid');
  const n = plain[1]!;
  if (n > MAX_HINT_BYTES || plain.length <= 2 + n) throw new InviteDropError('invalid');
  let from: string;
  try {
    from = dec.decode(plain.subarray(2, 2 + n));
  } catch {
    from = '';
  }
  return { response: plain.slice(2 + n), from };
}

export interface DroppedAnswer {
  /** Its file in the invitation's inbox. */
  file: string;
  response: Uint8Array;
  from: string;
}

/**
 * Reads one invitation's inbox on my storage. Files not sealed to this invitation, too big or
 * malformed are deleted; at most MAX_INBOX_FILES are read per pass (oldest names first).
 */
export async function readInviteInbox(storage: StorageAdapter, invitationId: string, invitation: KeyPair): Promise<DroppedAnswer[]> {
  if (!storage.capabilities.list) return [];
  const prefix = inviteInboxPrefix(invitationId);
  let entries;
  try {
    entries = await storage.list(prefix);
  } catch (e) {
    if (e instanceof NotFound) return [];
    throw e;
  }
  const files = entries
    .map((e) => ({ ...e, name: e.path.slice(e.path.lastIndexOf('/') + 1) }))
    .filter((e) => isInboxFile(e.name))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .slice(0, MAX_INBOX_FILES);
  const out: DroppedAnswer[] = [];
  for (const f of files) {
    const path = prefix + f.name;
    if (f.size > DROP_MAX_BYTES) {
      await storage.delete(path).catch(() => undefined);
      continue;
    }
    let got;
    try {
      got = await storage.get(path, { maxBytes: DROP_MAX_BYTES });
    } catch (e) {
      if (e instanceof TooLarge) {
        await storage.delete(path).catch(() => undefined);
        continue;
      }
      throw e;
    }
    if (!got) continue;
    try {
      out.push({ file: f.name, ...openInviteAnswer(got.data, invitation) });
    } catch (e) {
      if (!(e instanceof InviteDropError)) throw e;
      await storage.delete(path).catch(() => undefined);
    }
  }
  return out;
}

/** Deletes a handled answer file. */
export async function dropInviteFile(storage: StorageAdapter, invitationId: string, file: string): Promise<void> {
  if (!isInboxFile(file)) throw new Error('invite inbox: bad file name');
  await storage.delete(inviteInboxPrefix(invitationId) + file).catch((e) => {
    if (!(e instanceof NotFound)) throw e;
  });
}

/** Removes an invitation's published drop and its inbox (accepted, cancelled, expired). */
export async function clearInviteDrop(storage: StorageAdapter, invitationId: string): Promise<void> {
  await storage.delete(inviteDropPath(invitationId)).catch(() => undefined);
  if (!storage.capabilities.list) return;
  const entries = await storage.list(inviteInboxPrefix(invitationId)).catch(() => []);
  for (const e of entries) await storage.delete(e.path).catch(() => undefined);
}
