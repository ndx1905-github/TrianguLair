// SPDX-License-Identifier: MPL-2.0
/**
 * Suggestions without an account on a community map (spec "Community maps", 0.9.0-beta.50).
 *
 * A visitor of the map's public page (`/v#c.…`) has no identity and installs nothing. They type a
 * pseudonym (required, self-declared) and a place or a comment. The page seals it (libsodium
 * `crypto_box_seal`) to the **guest inbox key** of the creator and of each moderator who published
 * one in their feed (`member.guest`, feed.ts), and uploads one file to each one's drop: a Nextcloud
 * upload-only share or an S3 POST policy of `inbox/<guest inbox id>/` on their own storage (the
 * drops of personal links, personal-links.ts; size- and count-capped there). Without a drop, or when
 * every upload fails, the page gives a suggestion link (`/s#…`, sealed to the first inbox) to send.
 *
 * **Edit and withdraw while this browser remembers.** Each suggestion has a random id `sid` and a
 * random token `tok`, both kept in the visitor's browser only. An edit or a withdrawal is a new file
 * with the same `sid` and `tok` (a drop cannot overwrite or delete): the moderator's app applies it
 * only when its `tok` is the one of the first message (`op: "new"`), which only the inboxes' holders
 * can read. Without the browser's copy (cleared, another device), the suggestion can no longer be
 * changed. Once processed (accepted or refused), its `sid` goes into the moderator's published
 * `done` list: other moderators' apps drop their copy, and the visitor's page shows it as processed.
 *
 * Nothing enters the map by itself: an accepted suggestion becomes operations of the moderator's
 * own feed, marked `g` = the visitor's pseudonym (service.ts `acceptGuest`).
 *
 * Sealed plaintext: JSON `{"v":1,"map":"<uuid>","sid","tok","op":"new"|"edit"|"withdraw","s":{…}}`
 * (`s`: a personal-link suggestion, `from` required; a place needs its position), padded to 256
 * bytes, at most MAX_SUGGESTION_BYTES.
 */
import _sodium from 'libsodium-wrappers-sumo';
import { fromB64Url, parseKey, toB64Url, type KeyPair } from '@triangulair/crypto';
import { NotFound, TooLarge, type StorageAdapter } from '@triangulair/storage';
import { utf8 } from '../payload.ts';
import { listKeyPair } from '../lists.ts';
import { MAX_INBOX_FILES, MAX_SEALED_BYTES, MAX_SUGGESTION_BYTES, SuggestionError, checkSuggestion, inboxPrefix, isInboxFile, newInboxFile, type Suggestion } from '../personal-links.ts';

export const GUEST_VERSION = 1;
/** Suggestions a visitor's browser keeps (and may still edit) per map. */
export const MAX_GUEST_PENDING = 10;
/** Edits of one suggestion (each one is a new file in the moderators' inboxes). */
export const MAX_GUEST_EDITS = 5;
/** Moderators' inboxes a suggestion is sent to (the creator's first). */
export const MAX_GUEST_INBOXES = 5;
const ID_RE = /^[A-Za-z0-9_-]{16,32}$/;
const PAD = 256;
const dec = new TextDecoder('utf-8', { fatal: true });

export type GuestOp = 'new' | 'edit' | 'withdraw';

export interface GuestMessage {
  v: 1;
  /** The map's uuid: a message for another map is refused. */
  map: string;
  sid: string;
  tok: string;
  op: GuestOp;
  s?: Suggestion;
}

export interface GuestPending {
  sid: string;
  /** The suggestion as last edited. */
  suggestion: Suggestion;
  /** Its files in my guest inbox (the first message, then edits). */
  files: string[];
  /** When it was first sent (ms, from its file name: the sender's clock), or null. */
  received: number | null;
  edited: boolean;
}

function sodium(): typeof _sodium {
  if (typeof (_sodium as { crypto_box_seal?: unknown }).crypto_box_seal !== 'function') throw new Error('guest: call `await communityReady()` first');
  return _sodium;
}

/** A new suggestion's id and token (the visitor's browser keeps both). */
export function newGuestTicket(): { sid: string; tok: string } {
  return { sid: toB64Url(sodium().randombytes_buf(16)), tok: toB64Url(sodium().randombytes_buf(16)) };
}

/** A new guest inbox: its id (the folder `inbox/<id>/`) and its X25519 secret (base64url). */
export function newGuestInbox(): { id: string; secret: string } {
  return { id: toB64Url(sodium().randombytes_buf(12)), secret: toB64Url(sodium().randombytes_buf(32)) };
}

export function guestKeyPair(secretB64: string): KeyPair {
  return listKeyPair(fromB64Url(secretB64, 'guest inbox key', 32));
}

/** A message as sent or received, cleaned; throws SuggestionError('invalid'). */
export function checkGuestMessage(x: unknown): GuestMessage {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || o['v'] !== GUEST_VERSION) throw new SuggestionError('invalid');
  const { map, sid, tok, op } = o;
  if (typeof map !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(map)) throw new SuggestionError('invalid');
  if (typeof sid !== 'string' || !ID_RE.test(sid) || typeof tok !== 'string' || !ID_RE.test(tok)) throw new SuggestionError('invalid');
  if (op !== 'new' && op !== 'edit' && op !== 'withdraw') throw new SuggestionError('invalid');
  if (op === 'withdraw') return { v: 1, map, sid, tok, op };
  const s = checkSuggestion(o['s']);
  // A pseudonym is required; a place needs its position (it goes into the map as is).
  if (!s.from || (s.kind === 'place' && (s.lat === undefined || s.lon === undefined))) throw new SuggestionError('invalid');
  return { v: 1, map, sid, tok, op, s };
}

export function sealGuestMessage(m: GuestMessage, inboxPublicKey: Uint8Array | string): Uint8Array {
  const json = utf8(JSON.stringify(checkGuestMessage(m)));
  if (json.length > MAX_SUGGESTION_BYTES) throw new SuggestionError('tooLarge');
  const padded = new Uint8Array(Math.min(MAX_SUGGESTION_BYTES, Math.ceil((json.length + 1) / PAD) * PAD)).fill(0x20);
  padded.set(json);
  const pk = typeof inboxPublicKey === 'string' ? parseKey('x25519', inboxPublicKey, 'guest inbox') : inboxPublicKey;
  return sodium().crypto_box_seal(padded, pk);
}

/** Opens a sealed message for map `uuid`. Throws SuggestionError ('notForMe': another key, or another map). */
export function openGuestMessage(bytes: Uint8Array, kp: KeyPair, uuid: string): GuestMessage {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_SEALED_BYTES) throw new SuggestionError('tooLarge');
  let plain: Uint8Array;
  try {
    plain = sodium().crypto_box_seal_open(bytes, kp.publicKey, kp.secretKey);
  } catch {
    throw new SuggestionError('notForMe');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(dec.decode(plain).trimEnd());
  } catch {
    throw new SuggestionError('invalid');
  }
  const m = checkGuestMessage(raw);
  if (m.map !== uuid) throw new SuggestionError('notForMe');
  return m;
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const timeOf = (file: string): number | null => {
  const ms = parseInt(file.split('-')[0]!, 36);
  return Number.isSafeInteger(ms) && ms > 1.5e12 && ms < Date.now() + 86400_000 ? ms : null;
};

/**
 * Reads my guest inbox of one map and folds its files into pending suggestions: an edit replaces
 * the suggestion (same `sid`, same `tok`), a withdrawal removes it. Deleted on the way: junk (not
 * sealed to this key, another map, too big, malformed), withdrawn suggestions, suggestions already
 * processed (`done`: mine and the other moderators'), and edits whose token does not match.
 */
export async function readGuestInbox(storage: StorageAdapter, inbox: { id: string; secret: string }, uuid: string, done: ReadonlySet<string>): Promise<GuestPending[]> {
  if (!storage.capabilities.list) return [];
  const prefix = inboxPrefix(inbox.id);
  let entries;
  try {
    entries = await storage.list(prefix);
  } catch (e) {
    if (e instanceof NotFound) return [];
    throw e;
  }
  const files = entries
    .map((e) => ({ size: e.size, name: nameOf(e.path) }))
    .filter((e) => isInboxFile(e.name))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .slice(0, MAX_INBOX_FILES);
  const kp = guestKeyPair(inbox.secret);
  const del = (name: string) => storage.delete(prefix + name).catch(() => undefined);
  const bySid = new Map<string, { tok: string; s: Suggestion; files: string[]; received: number | null; edited: boolean; gone?: true }>();
  const orphans: { name: string; m: GuestMessage }[] = [];
  for (const f of files) {
    if (f.size > MAX_SEALED_BYTES) {
      await del(f.name);
      continue;
    }
    let got;
    try {
      got = await storage.get(prefix + f.name, { maxBytes: MAX_SEALED_BYTES });
    } catch (e) {
      if (e instanceof TooLarge) {
        await del(f.name);
        continue;
      }
      throw e;
    }
    if (!got) continue;
    let m: GuestMessage;
    try {
      m = openGuestMessage(got.data, kp, uuid);
    } catch (e) {
      if (e instanceof SuggestionError) {
        await del(f.name);
        continue;
      }
      throw e;
    }
    if (done.has(m.sid)) {
      await del(f.name);
      continue;
    }
    const cur = bySid.get(m.sid);
    if (m.op === 'new') {
      if (cur) await del(f.name); // a second "new" for the same id: ignored
      else bySid.set(m.sid, { tok: m.tok, s: m.s!, files: [f.name], received: timeOf(f.name), edited: false });
      continue;
    }
    if (!cur) {
      orphans.push({ name: f.name, m });
      continue;
    }
    if (m.tok !== cur.tok) {
      await del(f.name);
      continue;
    }
    cur.files.push(f.name);
    if (m.op === 'withdraw') cur.gone = true;
    else {
      cur.s = m.s!;
      cur.edited = true;
    }
  }
  // Edits or withdrawals whose first message is not there (processed and gone, or never sent): dropped.
  for (const o of orphans) await del(o.name);
  const out: GuestPending[] = [];
  for (const [sid, x] of bySid) {
    if (x.gone) {
      for (const f of x.files) await del(f);
      continue;
    }
    out.push({ sid, suggestion: x.s, files: x.files, received: x.received, edited: x.edited });
  }
  return out;
}

/** Deletes a processed suggestion's files (accepted or refused). */
export async function dropGuestFiles(storage: StorageAdapter, inboxId: string, files: readonly string[]): Promise<void> {
  for (const f of files) {
    if (!isInboxFile(f)) throw new Error('guest: bad file name');
    await storage.delete(inboxPrefix(inboxId) + f).catch((e) => {
      if (!(e instanceof NotFound)) throw e;
    });
  }
}

/** Empties one of my guest inboxes (the map was deleted): every file under `inbox/<id>/` goes. */
export async function clearGuestInbox(storage: StorageAdapter, inboxId: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(inboxId)) throw new Error('guest: bad inbox id');
  if (!storage.capabilities.list) return;
  let entries;
  try {
    entries = await storage.list(inboxPrefix(inboxId));
  } catch (e) {
    if (e instanceof NotFound) return;
    throw e;
  }
  for (const e of entries) {
    const name = nameOf(e.path);
    if (!name || name.startsWith('.')) continue;
    await storage.delete(inboxPrefix(inboxId) + name).catch((err) => {
      if (!(err instanceof NotFound)) throw err;
    });
  }
}

/** A suggestion link opened on my device, for one of my guest inboxes: written there (like the drop would have). */
export async function storeGuestMessage(storage: StorageAdapter, inbox: { id: string; secret: string }, uuid: string, sealed: Uint8Array, now = Date.now()): Promise<GuestMessage> {
  const m = openGuestMessage(sealed, guestKeyPair(inbox.secret), uuid);
  const files = storage.capabilities.list ? await storage.list(inboxPrefix(inbox.id)).catch(() => []) : [];
  if (files.length >= MAX_INBOX_FILES) throw new SuggestionError('tooLarge');
  await storage.put(inboxPrefix(inbox.id) + newInboxFile(now), sealed);
  return m;
}
