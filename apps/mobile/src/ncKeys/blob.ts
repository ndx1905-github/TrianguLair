/**
 * "Keys kept in Nextcloud" (docs/nextcloud-app.md, docs/SPEC.md threat model): the blob the
 * Nextcloud app keeps for the logged-in user, so that TrianguLair opens from any browser logged in
 * to that Nextcloud without pairing and without the 12 words. Pure, unit-tested.
 *
 * What is inside (the payload, JSON, versioned): my identity secret as the primary device keeps it
 * (TLPI: master seed and phrase-derived vault key, the equivalent of the 12 words), my owner id,
 * the certified read address of my storage and the rotation of my sharing key when it was made.
 * A browser that opens it restores like "restore with the 12 words" (devices/sessions.ts): its own
 * device keys and certificate, my current sharing key from `keys/<owner>.bin`, my vault.
 *
 * How it is wrapped: XChaCha20-Poly1305 (libsodium's IETF AEAD, the primitive of the crypto
 * package's packs and vault; packages/crypto is unchanged) under a random 256-bit key K made on
 * the device, the associated data binding the format, the Nextcloud account and the owner id (a
 * blob moved to another account or swapped for another identity does not open). The blob and K
 * both go to the server, which keeps K encrypted with its own secret: the server can open the
 * blob, by design; the user is told so before it is on (rules.ts).
 *
 *   blob = "TLNK" | format (1 byte) | nonce (24 bytes) | ciphertext
 *   AD   = "TLNK" | format | uid (UTF-8) | 0x00 | owner (UTF-8)
 */
import _sodium from 'libsodium-wrappers-sumo';
import { decodePrimaryIdentity, fromB64Url, toB64Url } from '@triangulair/crypto';

/** Version of the blob layout and payload; the server accepts the formats it knows (KeyService::FORMATS). */
export const NC_KEYS_FORMAT = 1;
const MAGIC = new TextEncoder().encode('TLNK');
const NONCE_BYTES = 24;
const KEY_BYTES = 32;

export interface NcKeysPayload {
  v: 1;
  /** "ed25519:…": whose identity this is. */
  owner: string;
  /** b64url TLPI (master seed + vault key). */
  primaryIdentity: string;
  /** Certified read address of my storage when the blob was made (null: none yet). */
  location: string | null;
  /** Rotation of my sharing key when the blob was made. */
  rotation: number;
  savedAt: number;
}

export interface WrappedKeys {
  /** b64url blob (magic, format, nonce, ciphertext). */
  blob: string;
  /** b64url K (32 bytes). */
  key: string;
  owner: string;
  format: number;
  rotation: number;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function ad(format: number, uid: string, owner: string): Uint8Array {
  const e = new TextEncoder();
  return concat(MAGIC, Uint8Array.of(format), e.encode(uid), Uint8Array.of(0), e.encode(owner));
}

/** Checks the payload's shape; throws on anything unexpected. */
export function parsePayload(v: unknown): NcKeysPayload {
  if (!v || typeof v !== 'object') throw new Error('nc-keys: payload');
  const o = v as Record<string, unknown>;
  if (o['v'] !== 1) throw new Error('nc-keys: unknown payload version');
  const owner = o['owner'];
  const primaryIdentity = o['primaryIdentity'];
  const location = o['location'];
  const rotation = o['rotation'];
  const savedAt = o['savedAt'];
  if (typeof owner !== 'string' || !/^ed25519:[A-Za-z0-9_-]{43}$/.test(owner)) throw new Error('nc-keys: owner');
  if (typeof primaryIdentity !== 'string') throw new Error('nc-keys: primaryIdentity');
  if (location !== null && typeof location !== 'string') throw new Error('nc-keys: location');
  if (typeof rotation !== 'number' || !Number.isSafeInteger(rotation) || rotation < 0) throw new Error('nc-keys: rotation');
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) throw new Error('nc-keys: savedAt');
  return { v: 1, owner, primaryIdentity, location, rotation, savedAt };
}

/** Wraps the payload for Nextcloud account `uid`. Call `await ready()` (crypto package) first. */
export function wrapKeys(payload: NcKeysPayload, uid: string): WrappedKeys {
  const p = parsePayload(payload);
  const s = _sodium;
  const key = s.crypto_aead_xchacha20poly1305_ietf_keygen();
  const nonce = s.randombytes_buf(NONCE_BYTES);
  const plain = new TextEncoder().encode(JSON.stringify(p));
  try {
    const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, ad(NC_KEYS_FORMAT, uid, p.owner), null, nonce, key);
    return { blob: toB64Url(concat(MAGIC, Uint8Array.of(NC_KEYS_FORMAT), nonce, ct)), key: toB64Url(key), owner: p.owner, format: NC_KEYS_FORMAT, rotation: p.rotation };
  } finally {
    s.memzero(plain);
    s.memzero(key);
  }
}

/**
 * Opens a blob served to account `uid` for `owner` (the owner id the server keeps beside it).
 * Throws when it does not open, is another format, or holds another identity than `owner`.
 */
export function unwrapKeys(w: { blob: string; key: string; owner: string }, uid: string): NcKeysPayload {
  const bytes = fromB64Url(w.blob, 'blob');
  const key = fromB64Url(w.key, 'key', KEY_BYTES);
  if (bytes.length < MAGIC.length + 1 + NONCE_BYTES + 16 || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error('nc-keys: not a key blob');
  const format = bytes[MAGIC.length]!;
  if (format !== NC_KEYS_FORMAT) throw new Error('nc-keys: unknown format');
  const nonce = bytes.subarray(MAGIC.length + 1, MAGIC.length + 1 + NONCE_BYTES);
  const ct = bytes.subarray(MAGIC.length + 1 + NONCE_BYTES);
  let plain: Uint8Array;
  try {
    plain = _sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ct, ad(format, uid, w.owner), nonce, key);
  } catch {
    throw new Error('nc-keys: does not open');
  } finally {
    _sodium.memzero(key);
  }
  try {
    const p = parsePayload(JSON.parse(new TextDecoder().decode(plain)));
    if (p.owner !== w.owner) throw new Error('nc-keys: another identity');
    // The identity secret must give this very owner id.
    const id = decodePrimaryIdentity(fromB64Url(p.primaryIdentity, 'primaryIdentity'));
    const same = id.owner === p.owner;
    id.master.secretKey.fill(0);
    id.vaultKey.fill(0);
    if (!same) throw new Error('nc-keys: another identity');
    return p;
  } finally {
    _sodium.memzero(plain);
  }
}
