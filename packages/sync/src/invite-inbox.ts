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
 * - **A space on the inviter's server** (hosted friend invitations, docs/nextcloud-app.md): when my
 *   storage is a Nextcloud with the TrianguLair app that lets me host (or I am a hosted guest with
 *   credits left), `invites/<invitation id>.host.bin` holds, sealed the same way, the address of
 *   that server and a single-use hosted-guest invitation token. A friend without storage redeems it
 *   while accepting (their space, connected without a question); a friend with a storage gives it
 *   back. Apps that do not know the file never read it.
 *
 * - **A pre-accepted link** (one-step hosted invitations, docs/SPEC.md "Pre-accepted links"): the
 *   host file also says `pre` (whoever redeems the space is accepted without a friend request) and
 *   may carry the guest's first name typed by the inviter (`name`). Once the space is taken and the
 *   answer accepted, the inviter rewrites it with `used`, so that a later opener is told at once
 *   that the link was already used. Older apps read the server and token only.
 * - **The pre-accepted answer** lives in the redeemer's own new space, at
 *   `answers/<invitation id>.bin` (PRE_ANSWERS_DIR): the same sealed frame, version 2, with a proof
 *   of the link secret (`preAcceptProof`). The inviter finds that space through its own server
 *   (the status of the single-use token: `redeemed` with the space's read address), reads the file
 *   there, and accepts the answer by itself only if the proof verifies and the answer's certified
 *   address is that space. Version-2 frames are never dropped in an inbox (older inviter apps would
 *   delete them as junk).
 *
 * Bytes of the sealed plaintext (version 1; version 2 adds the proof):
 *   0  1  version = 1 (2)
 *   1  1  length n of the name hint (UTF-8, at most MAX_HINT_BYTES)
 *   2  n  name hint
 *   (v2)  32 bytes: proof of the link secret over the return-link bytes (`preAcceptProof`)
 *   …     return-link bytes (the rest)
 */
import _sodium from 'libsodium-wrappers-sumo';
import type { KeyPair } from '@triangulair/crypto';
import { NotFound, TooLarge, type StorageAdapter } from '@triangulair/storage';
import { DROP_MAX_BYTES, MAX_INBOX_FILES, checkDrop, inboxPrefix, isInboxFile, type DropTarget } from './personal-links.ts';

export const INVITE_DROP_VERSION = 1;
export const INVITE_ANSWER_VERSION = 1;
/** A pre-accepted answer (with the proof of the link secret): only in the redeemer's own space. */
export const PRE_ANSWER_VERSION = 2;
/** Bytes of the proof of the link secret. */
export const PRE_PROOF_BYTES = 32;
/** Where a redeemer publishes its pre-accepted answer, in its own space (`answers/<invitation id>.bin`). */
export const PRE_ANSWERS_DIR = 'answers';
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

export const INVITE_HOST_VERSION = 1;

/** A hosted-guest invitation carried by a friend invitation: the server (origin + webroot) and its token. */
export interface InviteHost {
  server: string;
  token: string;
}

const HOST_TOKEN_RE = /^[A-Za-z0-9]{32,64}$/;

/** `invites/<id>.host.bin`: the space offered with this invitation (sealed to the invitation key). */
export const inviteHostPath = (invitationId: string): string => `${INVITES_DIR}/${checkId(invitationId)}.host.bin`;

/** A well-formed space (server address and token), or InviteDropError. */
export function checkInviteHost(h: unknown): InviteHost {
  return checkHost(h);
}

function checkHost(h: unknown): InviteHost {
  const o = h as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || typeof o['token'] !== 'string' || !HOST_TOKEN_RE.test(o['token']) || typeof o['server'] !== 'string' || o['server'].length > 300) throw new InviteDropError('invalid');
  let url: URL;
  try {
    url = new URL(o['server']);
  } catch {
    throw new InviteDropError('invalid');
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.search || url.hash) throw new InviteDropError('invalid');
  return { server: url.href.replace(/\/+$/, ''), token: o['token'] };
}

/** Longest first name the inviter may type for the guest of a pre-accepted link (UTF-16 units). */
export const MAX_GUEST_NAME = 40;

/** What `invites/<id>.host.bin` says beyond the space (one-step hosted invitations). */
export interface InviteHostExtras {
  /** Pre-accepted: whoever redeems the space becomes my friend without a friend request. */
  pre?: boolean;
  /** The guest's first name typed by the inviter (prefilled on the guest's first screen; a label). */
  name?: string;
  /** The space was taken and the answer accepted: a later opener is told the link was already used. */
  used?: boolean;
}

export interface InviteHostFile extends InviteHostExtras {
  host: InviteHost;
}

function guestName(n: unknown): string {
  // eslint-disable-next-line no-control-regex
  return typeof n === 'string' ? n.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_GUEST_NAME) : '';
}

export function sealInviteHost(host: InviteHost, invitationPublicKey: Uint8Array, extras: InviteHostExtras = {}): Uint8Array {
  const name = guestName(extras.name);
  // Extra fields only: an older app reads `v` and `host`, and ignores them.
  const body = { v: INVITE_HOST_VERSION, host: checkHost(host), ...(extras.pre && { pre: 1 }), ...(name && { name }), ...(extras.used && { used: 1 }) };
  return sodium().crypto_box_seal(enc.encode(JSON.stringify(body)), invitationPublicKey);
}

/** `invites/<id>.host.bin` with what it says beyond the space (pre-accepted, the guest's name, used). Throws InviteDropError. */
export function openInviteHostFile(bytes: Uint8Array, invitation: KeyPair): InviteHostFile {
  if (!(bytes instanceof Uint8Array) || bytes.length > 4096) throw new InviteDropError('tooLarge');
  let raw: unknown;
  try {
    raw = JSON.parse(dec.decode(sodium().crypto_box_seal_open(bytes, invitation.publicKey, invitation.secretKey)));
  } catch {
    throw new InviteDropError('notForMe');
  }
  const o = raw as { v?: unknown; host?: unknown; pre?: unknown; name?: unknown; used?: unknown } | null;
  if (!o || o.v !== INVITE_HOST_VERSION) throw new InviteDropError('invalid');
  const name = guestName(o.name);
  return { host: checkHost(o.host), ...(o.pre === 1 && { pre: true }), ...(name && { name }), ...(o.used === 1 && { used: true }) };
}

/** The space offered in `invites/<id>.host.bin`, opened with the invitation key pair. Throws InviteDropError. */
export function openInviteHost(bytes: Uint8Array, invitation: KeyPair): InviteHost {
  return openInviteHostFile(bytes, invitation).host;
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

// ---------------------------------------------------------------------------------------------
// Proof of the link secret (pre-accepted links). Both sides hold the invitation's X25519 secret
// key: the inviter derives it from the seed in the vault record, the redeemer from the link. A key
// is derived from it for this use only, then a keyed BLAKE2b over the exact return-link bytes, so
// the proof cannot be moved to another answer. It shows that the answer was made by someone who
// holds the link (not only its public key), and nothing more: the link is a bearer secret.

const PROOF_KEY_CTX = 'TrianguLair-preaccept-key-v1\n';
const PROOF_CTX = 'TrianguLair-preaccept-v1\n';

function proofKey(invitationSecretKey: Uint8Array): Uint8Array {
  if (!(invitationSecretKey instanceof Uint8Array) || invitationSecretKey.length !== 32) throw new InviteDropError('invalid');
  return sodium().crypto_generichash(32, enc.encode(PROOF_KEY_CTX), invitationSecretKey);
}

/** The proof of the link secret for these return-link bytes (32 bytes). */
export function preAcceptProof(invitationSecretKey: Uint8Array, response: Uint8Array): Uint8Array {
  const msg = new Uint8Array([...enc.encode(PROOF_CTX), ...response]);
  return sodium().crypto_generichash(PRE_PROOF_BYTES, msg, proofKey(invitationSecretKey));
}

/** Whether `proof` is the proof of the link secret for `response` (constant-time comparison). */
export function checkPreAcceptProof(invitationSecretKey: Uint8Array, response: Uint8Array, proof: Uint8Array | undefined): boolean {
  if (!(proof instanceof Uint8Array) || proof.length !== PRE_PROOF_BYTES || !(response instanceof Uint8Array) || response.length === 0) return false;
  try {
    return sodium().memcmp(preAcceptProof(invitationSecretKey, response), proof);
  } catch {
    return false;
  }
}

/** Where a redeemer's pre-accepted answer lives in its own space. */
export const preAnswerPath = (invitationId: string): string => `${PRE_ANSWERS_DIR}/${checkId(invitationId)}.bin`;

/**
 * An answer to drop: the return-link bytes and my first name, sealed to the invitation key; with
 * `proof`, the version-2 frame of a pre-accepted answer (for `answers/<id>.bin` only, never an
 * inbox). Throws InviteDropError('tooLarge').
 */
export function sealInviteAnswer(a: { response: Uint8Array; from?: string; proof?: Uint8Array }, invitationPublicKey: Uint8Array): Uint8Array {
  const hint = hintBytes(a.from ?? '');
  const proof = a.proof;
  if (proof !== undefined && (!(proof instanceof Uint8Array) || proof.length !== PRE_PROOF_BYTES)) throw new InviteDropError('invalid');
  const extra = proof ? PRE_PROOF_BYTES : 0;
  if (a.response.length === 0 || a.response.length > MAX_DROPPED_RESPONSE_BYTES - extra) throw new InviteDropError('tooLarge');
  const plain = new Uint8Array(2 + hint.length + extra + a.response.length);
  plain[0] = proof ? PRE_ANSWER_VERSION : INVITE_ANSWER_VERSION;
  plain[1] = hint.length;
  plain.set(hint, 2);
  if (proof) plain.set(proof, 2 + hint.length);
  plain.set(a.response, 2 + hint.length + extra);
  const sealed = sodium().crypto_box_seal(plain, invitationPublicKey);
  if (sealed.length > DROP_MAX_BYTES) throw new InviteDropError('tooLarge');
  return sealed;
}

/**
 * An answer opened with the invitation key pair: a dropped one (version 1), or with `pre`, also a
 * pre-accepted one (version 2, with its proof, still to check). Throws InviteDropError.
 */
export function openInviteAnswer(bytes: Uint8Array, invitation: KeyPair, opts: { pre?: boolean } = {}): { response: Uint8Array; from: string; proof?: Uint8Array } {
  if (!(bytes instanceof Uint8Array) || bytes.length > DROP_MAX_BYTES) throw new InviteDropError('tooLarge');
  let plain: Uint8Array;
  try {
    plain = sodium().crypto_box_seal_open(bytes, invitation.publicKey, invitation.secretKey);
  } catch {
    throw new InviteDropError('notForMe');
  }
  const v = plain[0];
  if (plain.length < 3 || !(v === INVITE_ANSWER_VERSION || (opts.pre && v === PRE_ANSWER_VERSION))) throw new InviteDropError('invalid');
  const n = plain[1]!;
  const extra = v === PRE_ANSWER_VERSION ? PRE_PROOF_BYTES : 0;
  if (n > MAX_HINT_BYTES || plain.length <= 2 + n + extra) throw new InviteDropError('invalid');
  let from: string;
  try {
    from = dec.decode(plain.subarray(2, 2 + n));
  } catch {
    from = '';
  }
  return { response: plain.slice(2 + n + extra), from, ...(extra && { proof: plain.slice(2 + n, 2 + n + extra) }) };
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
  await storage.delete(inviteHostPath(invitationId)).catch(() => undefined);
  if (!storage.capabilities.list) return;
  const entries = await storage.list(inviteInboxPrefix(invitationId)).catch(() => []);
  for (const e of entries) await storage.delete(e.path).catch(() => undefined);
}

// ---------------------------------------------------------------------------------------------
// A space offered to a friend I already have (hosted friend invitations, "Offer a space on my
// Nextcloud"): `offers/<name>.bin` next to my index, sealed to their sharing key. The name is
// derived from our X25519 key agreement (my sharing secret × their sharing key, and the other way
// round), so only the two of us can tell which file is for them; my friend reads it at my
// certified read address (so it is mine) on their sync passes.

export const HOST_OFFER_VERSION = 1;
export const HOST_OFFERS_DIR = 'offers';

export interface HostOffer {
  host: InviteHost;
  /** ms: unused after this (the server's invitation expires then too). */
  expires: number;
}

/** `offers/<name>.bin` for the pair (my key pair, their sharing public key); the same from both sides. */
export function hostOfferPath(mine: KeyPair, theirPublicKey: Uint8Array): string {
  const s = sodium();
  const shared = s.crypto_scalarmult(mine.secretKey, theirPublicKey);
  const h = s.crypto_generichash(16, new Uint8Array([...enc.encode('TrianguLair-host-offer-v1\n'), ...shared]), null);
  return `${HOST_OFFERS_DIR}/${s.to_hex(h)}.bin`;
}

export function sealHostOffer(o: HostOffer, theirPublicKey: Uint8Array): Uint8Array {
  if (!Number.isSafeInteger(o.expires) || o.expires <= 0) throw new InviteDropError('invalid');
  return sodium().crypto_box_seal(enc.encode(JSON.stringify({ v: HOST_OFFER_VERSION, host: checkHost(o.host), expires: o.expires })), theirPublicKey);
}

/** The offer, opened with my sharing key pair. Throws InviteDropError. */
export function openHostOffer(bytes: Uint8Array, mine: KeyPair): HostOffer {
  if (!(bytes instanceof Uint8Array) || bytes.length > 4096) throw new InviteDropError('tooLarge');
  let raw: unknown;
  try {
    raw = JSON.parse(dec.decode(sodium().crypto_box_seal_open(bytes, mine.publicKey, mine.secretKey)));
  } catch {
    throw new InviteDropError('notForMe');
  }
  const o = raw as { v?: unknown; host?: unknown; expires?: unknown } | null;
  if (!o || o.v !== HOST_OFFER_VERSION || typeof o.expires !== 'number' || !Number.isSafeInteger(o.expires)) throw new InviteDropError('invalid');
  return { host: checkHost(o.host), expires: o.expires };
}
