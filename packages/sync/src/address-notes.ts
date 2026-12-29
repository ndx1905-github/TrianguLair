// SPDX-License-Identifier: MPL-2.0
/**
 * A friend who had no storage when I accepted them gets one later (a space I offered them, their
 * first storage, a move): the « address notes » that tell me their new certified read address
 * (spec "Adding a friend", "A friend without storage gets one").
 *
 * Without a read address, a contact is kept with their sharing certificate only (no anchor): I
 * cannot read their index, and the usual way a move is noticed (the old storage's redirect) has no
 * old storage to start from. So the channel runs the other way, through my storage:
 *
 * - **The request (mine).** For each live contact of mine without a read address, my app makes a
 *   drop on my storage (an upload-only link of `inbox/<random id>/`, as for personal links) and
 *   publishes it next to my index at `addr/<name>.bin`, sealed (`crypto_box_seal`) to that friend's
 *   sharing key. The name is derived from our X25519 key agreement, as for `offers/` (only the two
 *   of us can tell which file is for whom). My drops are kept in my account preferences
 *   (`ADDRESS_DROPS_PREF`), so all my devices read the same inboxes. Once the friend has a read
 *   address (or is removed), the drop, its inbox and the file go.
 * - **The note (theirs).** My friend's app, once it has a storage, looks for that file at my
 *   certified read address (its sync passes, and once after each start or change of its
 *   certificate). When it is there, it uploads its current sharing certificate (master-signed: the
 *   same proof as a storage move, it certifies the new address) sealed to my sharing key, at most
 *   once per drop and certificate (a marker on its device), again at every pass until an upload is
 *   taken.
 * - **Adoption (mine).** My app opens each note with my sharing key, checks that the certificate is
 *   my friend's (`expectedOwner`, signed by their master key, not older than the one I hold, with a
 *   read address), then reads and verifies their index at that address (signed for that key, read
 *   where the certificate says) before recording it as their anchor. Nothing in a note is trusted
 *   before that: a forged or replayed note is refused and deleted.
 *
 * Plaintexts (UTF-8 JSON):
 *   request  {"v":1,"drop":<DropTarget>}
 *   note     {"v":1,"cert":<SharingCert>}
 */
import _sodium from 'libsodium-wrappers-sumo';
import { verifySharingCert, type KeyPair, type SharingCert } from '@triangulair/crypto';
import { NotFound, TooLarge, type StorageAdapter } from '@triangulair/storage';
import { DROP_MAX_BYTES, MAX_INBOX_FILES, checkDrop, inboxPrefix, isInboxFile, isLinkId, type DropTarget } from './personal-links.ts';

export const ADDRESS_REQUEST_VERSION = 1;
export const ADDRESS_NOTE_VERSION = 1;
/** Where my requests are published (next to my index). */
export const ADDRESS_DIR = 'addr';
/** My account preference with my address drops, by friend: JSON `{ [owner]: AddressDropEntry }`. */
export const ADDRESS_DROPS_PREF = 'friend-address.drops';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export class AddressNoteError extends Error {
  constructor(readonly problem: 'tooLarge' | 'notForMe' | 'invalid' | 'notTheirs' | 'older' | 'noAddress') {
    super(`address note: ${problem}`);
    this.name = 'AddressNoteError';
  }
}

function sodium(): typeof _sodium {
  if (typeof (_sodium as { crypto_box_seal?: unknown }).crypto_box_seal !== 'function') throw new Error('address notes: call `await listsReady()` first');
  return _sodium;
}

/** `addr/<name>.bin` for the pair (my key pair, their sharing public key); the same from both sides. */
export function addressRequestPath(mine: KeyPair, theirPublicKey: Uint8Array): string {
  const s = sodium();
  const shared = s.crypto_scalarmult(mine.secretKey, theirPublicKey);
  const h = s.crypto_generichash(16, new Uint8Array([...enc.encode('TrianguLair-address-request-v1\n'), ...shared]), null);
  return `${ADDRESS_DIR}/${s.to_hex(h)}.bin`;
}

function openJson(bytes: Uint8Array, mine: KeyPair, max: number): Record<string, unknown> {
  if (!(bytes instanceof Uint8Array) || bytes.length > max) throw new AddressNoteError('tooLarge');
  let raw: unknown;
  try {
    raw = JSON.parse(dec.decode(sodium().crypto_box_seal_open(bytes, mine.publicKey, mine.secretKey)));
  } catch {
    throw new AddressNoteError('notForMe');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AddressNoteError('invalid');
  return raw as Record<string, unknown>;
}

/** The request for one friend: where to drop their note, sealed to their sharing key. */
export function sealAddressRequest(drop: DropTarget, theirPublicKey: Uint8Array): Uint8Array {
  const { share: _share, ...d } = drop as DropTarget & { share?: string };
  return sodium().crypto_box_seal(enc.encode(JSON.stringify({ v: ADDRESS_REQUEST_VERSION, drop: checkDrop(d) })), theirPublicKey);
}

/** The drop in a request, opened with my sharing key pair. Throws AddressNoteError. */
export function openAddressRequest(bytes: Uint8Array, mine: KeyPair): DropTarget {
  const o = openJson(bytes, mine, 4096);
  if (o['v'] !== ADDRESS_REQUEST_VERSION) throw new AddressNoteError('invalid');
  try {
    return checkDrop(o['drop']);
  } catch {
    throw new AddressNoteError('invalid');
  }
}

/** My note: my current sharing certificate (it must certify a read address), sealed to my friend's sharing key. */
export function sealAddressNote(cert: SharingCert, theirPublicKey: Uint8Array): Uint8Array {
  if (cert.location === undefined) throw new AddressNoteError('noAddress');
  const sealed = sodium().crypto_box_seal(enc.encode(JSON.stringify({ v: ADDRESS_NOTE_VERSION, cert })), theirPublicKey);
  if (sealed.length > DROP_MAX_BYTES) throw new AddressNoteError('tooLarge');
  return sealed;
}

/** The (unverified) certificate in a note, opened with my sharing key pair. Throws AddressNoteError. */
export function openAddressNote(bytes: Uint8Array, mine: KeyPair): unknown {
  const o = openJson(bytes, mine, DROP_MAX_BYTES);
  if (o['v'] !== ADDRESS_NOTE_VERSION || !o['cert'] || typeof o['cert'] !== 'object') throw new AddressNoteError('invalid');
  return o['cert'];
}

/**
 * A note's certificate checked against what I know of the friend the drop is for: signed by their
 * master key, not retired, not older than the certificate I hold (a later rotation that does not
 * un-revoke a device), and certifying a read address. Throws AddressNoteError.
 */
export function checkAddressNote(cert: unknown, known: { owner: string; sharingCert: SharingCert }, retiredOwners: readonly string[] = []): SharingCert & { location: string } {
  let c: SharingCert;
  try {
    c = verifySharingCert(cert as never, { expectedOwner: known.owner, retiredOwners: [...retiredOwners] }).cert;
  } catch {
    throw new AddressNoteError('notTheirs');
  }
  try {
    verifySharingCert(c, { lastSeen: known.sharingCert });
  } catch {
    throw new AddressNoteError('older');
  }
  if (c.location === undefined) throw new AddressNoteError('noAddress');
  return c as SharingCert & { location: string };
}

export interface ReceivedAddressNote {
  /** Its file in the drop's inbox. */
  file: string;
  /** The certificate it carries, unverified (`checkAddressNote`). */
  cert: unknown;
}

/**
 * Reads one address drop's inbox on my storage. Files not sealed to me, too big or malformed are
 * deleted; at most MAX_INBOX_FILES are read per pass (oldest names first).
 */
export async function readAddressInbox(storage: StorageAdapter, inboxId: string, mine: KeyPair): Promise<ReceivedAddressNote[]> {
  if (!storage.capabilities.list || !isLinkId(inboxId)) return [];
  const prefix = inboxPrefix(inboxId);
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
  const out: ReceivedAddressNote[] = [];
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
      out.push({ file: f.name, cert: openAddressNote(got.data, mine) });
    } catch (e) {
      if (!(e instanceof AddressNoteError)) throw e;
      await storage.delete(path).catch(() => undefined);
    }
  }
  return out;
}

/** Deletes a handled note. */
export async function dropAddressNote(storage: StorageAdapter, inboxId: string, file: string): Promise<void> {
  if (!isInboxFile(file) || !isLinkId(inboxId)) throw new Error('address inbox: bad file name');
  await storage.delete(inboxPrefix(inboxId) + file).catch((e) => {
    if (!(e instanceof NotFound)) throw e;
  });
}

/** One of my address drops: its inbox id (random) and the drop (with the share id, never published). */
export interface AddressDropEntry {
  id: string;
  drop: DropTarget & { share?: string };
}

/** My address drops by friend, from the account preference's JSON (bad entries skipped). */
export function parseAddressDrops(json: string | null | undefined): Record<string, AddressDropEntry> {
  if (!json) return {};
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return {};
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, AddressDropEntry> = {};
  for (const [owner, e] of Object.entries(v as Record<string, unknown>)) {
    const x = e as { id?: unknown; drop?: { share?: unknown } } | null;
    if (!x || !isLinkId(x.id)) continue;
    let d: DropTarget;
    try {
      d = checkDrop(x.drop);
    } catch {
      continue;
    }
    const share = x.drop?.share;
    out[owner] = { id: x.id, drop: { ...d, ...(typeof share === 'string' && share.length <= 64 && { share }) } };
  }
  return out;
}

/**
 * What my drops should be: one for each live contact without a read address (`create`), none for
 * the others (`remove`: they have an address now, or are no longer my contacts).
 */
export function planAddressDrops(contacts: readonly { owner: string; location?: string | undefined; removed?: boolean }[], drops: Record<string, AddressDropEntry>): { create: string[]; remove: string[] } {
  const want = new Set(contacts.filter((c) => !c.removed && c.location === undefined).map((c) => c.owner));
  return { create: [...want].filter((o) => !drops[o]).sort(), remove: Object.keys(drops).filter((o) => !want.has(o)).sort() };
}

/** The friend's marker for a note sent: the drop it went to and the certificate it carried. */
export function addressNoteMark(drop: DropTarget, cert: SharingCert): string {
  return `${drop.kind}|${drop.url}|${drop.kind === 's3' ? drop.key : ''}|${cert.rotation}|${cert.location ?? ''}`;
}
