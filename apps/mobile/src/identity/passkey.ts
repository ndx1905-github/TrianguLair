/**
 * Passkeys (WebAuthn with the PRF extension): unlock my keys on a new browser with a passkey,
 * end to end (docs/SPEC.md "Passkeys"; threat model row "Passkey").
 *
 * On a device that has my identity, "Create a passkey" registers a discoverable credential for
 * this site (rpId = the page's host) and asks it for its PRF output on a fixed salt
 * (`PRF_SALT`). A wrapping key is derived from that output with HKDF-SHA-256 (a random salt per
 * passkey), and my master identity (the TLPI bytes: master seed + recovery-vault key, what the 12
 * words give) is sealed with XChaCha20-Poly1305 to `keys/passkey-<locator>.bin` in my storage
 * folder, next to the phrase copy `keys/<owner>.bin`. The PRF output never leaves this module
 * and is never stored: no server, the storage host included, can unwrap the blob.
 *
 * On a new browser, "Sign in with my passkey" runs one WebAuthn `get` without allowCredentials
 * (the credential is discoverable: the browser offers this device's passkeys and a phone by QR
 * code, hybrid), gets the PRF output and the credential id, reads the blob at the locator derived
 * from the credential id, unwraps the identity and runs the restore of the 12 words
 * (`restoreWithIdentity`): a device certificate of its own, the sharing key, the vault.
 *
 * The blob is found from the credential alone; reading it needs storage access only:
 * - elsewhere: the read address of my storage (in my recovery kit), like the 12 words;
 * - on the Nextcloud origin, the screens can pass an adapter of the Nextcloud session instead
 *   (`NewDeviceDeps.readAdapter`), so the address is not even asked.
 *
 * Several passkeys: `keys/passkeys.bin` lists them (credential id, owner, site, date; the name
 * sealed with the vault data key) for Settings on every device of mine. Removing one deletes its
 * blob. When my identity changes (declaration of loss of the primary device), the blobs hold the
 * retired master key: they are replaced by a tombstone and listed "to confirm again"; confirming
 * one (a WebAuthn `get` with that credential, on a device that has the new keys) seals the new
 * identity with a fresh salt.
 *
 * Pure apart from WebAuthn (injectable `WebAuthnLike`) and the storage adapter. Unit-tested
 * (passkey.test.ts) with a mocked authenticator; e2e with Chrome's virtual authenticator.
 */
import _sodium from 'libsodium-wrappers-sumo';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { decodePrimaryIdentity, encodePrimaryIdentity, fromB64Url, ready, toB64Url, type Identity } from '@triangulair/crypto';
import { PreconditionFailed, type StorageAdapter } from '@triangulair/storage';

import { RestoreFailed, restoreWithIdentity, type Joined, type NewDeviceDeps } from '../devices/sessions';
import { masterIdentity, type MasterKeySource } from '../storage/certify';
import type { IdentityRecord } from './create';
import type { SecretStore } from './secretStore.types';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** The PRF input, the same for every passkey (the per-passkey randomness is the HKDF salt). */
export const PRF_SALT: Uint8Array = sha256(enc.encode('TrianguLair/passkey-prf/v1'));
export const PASSKEY_MANIFEST = 'keys/passkeys.bin';
export const PASSKEY_VERSION = 1;
/** At most this many passkeys (the manifest stays small). */
export const MAX_PASSKEYS = 20;
export const MAX_PASSKEY_NAME = 60;
const WRAP_CONTEXT = 'TrianguLair/passkey-wrap/v1';
const NAME_CONTEXT = 'TrianguLair/passkey-name/v1';
const MAX_FILE = 64 * 1024;

export type PasskeyErrorCode =
  /** No WebAuthn here (native app, plain http, old browser). */
  | 'unsupported'
  /** The authenticator made no PRF output (no hmac-secret): this passkey cannot hold keys. */
  | 'no-prf'
  /** The person closed the browser's dialog, or it timed out. */
  | 'cancelled'
  /** This authenticator already has a passkey of mine for this site. */
  | 'exists'
  /** No blob for this passkey at that storage (removed, or another storage / site). */
  | 'not-found'
  /** The blob does not open with this passkey. */
  | 'wrong-passkey'
  /** Made before my identity changed: to confirm again on a device that has my keys. */
  | 'stale'
  /** The storage could not be read or written. */
  | 'storage'
  | 'too-many'
  | 'failed';

export class PasskeyError extends Error {
  constructor(readonly code: PasskeyErrorCode, opts?: { cause?: unknown }) {
    super(`passkey: ${code}`, opts);
  }
}

// ---------------------------------------------------------------------------
// WebAuthn, the parts used here (injectable for the tests).
// ---------------------------------------------------------------------------

export interface PrfCredential {
  rawId: ArrayBuffer;
  getClientExtensionResults(): { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer | ArrayBufferView } } };
}

export interface WebAuthnLike {
  create(options: { publicKey: Record<string, unknown> }): Promise<unknown>;
  get(options: { publicKey: Record<string, unknown>; mediation?: string }): Promise<unknown>;
}

interface PublicKeyCredentialStatic {
  getClientCapabilities?: () => Promise<Record<string, boolean | undefined>>;
  signalUnknownCredential?: (o: { rpId: string; credentialId: string }) => Promise<void>;
}

interface BrowserLike {
  isSecureContext?: boolean;
  location?: { hostname?: string };
  PublicKeyCredential?: PublicKeyCredentialStatic;
  navigator?: { credentials?: WebAuthnLike };
  document?: unknown;
}

function browser(): BrowserLike | null {
  const w = (globalThis as unknown as { window?: BrowserLike }).window;
  // React Native has a `window` but no `document`.
  return w && typeof w.document !== 'undefined' ? w : null;
}

export function defaultWebAuthn(): WebAuthnLike | null {
  const c = browser()?.navigator?.credentials;
  return c && typeof c.create === 'function' && typeof c.get === 'function' ? c : null;
}

/** The relying party id: the page's host. A passkey works only on the site it was made on. */
export function currentRpId(): string {
  return browser()?.location?.hostname ?? '';
}

export type PasskeySupport =
  /** `verified`: the browser said it supports PRF (getClientCapabilities); else it is checked when the passkey is made. */
  | { ok: true; verified: boolean }
  | { ok: false; reason: 'not-web' | 'insecure' | 'ip-host' | 'no-webauthn' | 'no-prf' };

/** A passkey needs a site name: an IP address is not a valid relying party id. */
export function isIpHost(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[');
}

/**
 * Whether passkeys can hold my keys here. Safari 18+, Chrome 116+ (132+ for the capabilities
 * query), Firefox 135+ support PRF; a browser that answers `getClientCapabilities` is believed,
 * else the extension is checked when the passkey is created (`no-prf`).
 */
export async function passkeySupport(env: BrowserLike | null = browser()): Promise<PasskeySupport> {
  if (!env) return { ok: false, reason: 'not-web' };
  if (env.isSecureContext === false) return { ok: false, reason: 'insecure' };
  if (isIpHost(env.location?.hostname ?? '')) return { ok: false, reason: 'ip-host' };
  const pkc = env.PublicKeyCredential;
  if (!pkc || !env.navigator?.credentials) return { ok: false, reason: 'no-webauthn' };
  if (typeof pkc.getClientCapabilities === 'function') {
    try {
      const caps = await pkc.getClientCapabilities();
      if (caps['extension:prf'] === false) return { ok: false, reason: 'no-prf' };
      if (caps['extension:prf'] === true) return { ok: true, verified: true };
    } catch {
      // Unknown: checked at creation.
    }
  }
  return { ok: true, verified: false };
}

function bytes(b: ArrayBuffer | ArrayBufferView): Uint8Array {
  return b instanceof ArrayBuffer ? new Uint8Array(b.slice(0)) : new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

/** A fresh copy in an ArrayBuffer of its own (what WebAuthn wants as BufferSource). */
function buf(u: Uint8Array): ArrayBuffer {
  return u.slice().buffer as ArrayBuffer;
}

function webAuthnError(e: unknown): PasskeyError {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') return new PasskeyError('cancelled', { cause: e });
  if (name === 'InvalidStateError') return new PasskeyError('exists', { cause: e });
  if (name === 'NotSupportedError' || name === 'SecurityError') return new PasskeyError('unsupported', { cause: e });
  return new PasskeyError('failed', { cause: e });
}

function asCredential(c: unknown): PrfCredential {
  const p = c as PrfCredential | null;
  if (!p || !(p.rawId instanceof ArrayBuffer || ArrayBuffer.isView(p.rawId)) || typeof p.getClientExtensionResults !== 'function') throw new PasskeyError('cancelled');
  return p;
}

function prfOutput(c: PrfCredential): Uint8Array | null {
  const first = c.getClientExtensionResults().prf?.results?.first;
  if (!first) return null;
  const out = bytes(first);
  return out.length >= 32 ? out : null;
}

/**
 * One WebAuthn `get` with the PRF on `PRF_SALT`. `allow`: only these credentials (confirming a
 * known passkey); without it, any discoverable passkey of mine for this site, also from a phone.
 * User verification is required: the PRF output differs with and without it.
 */
export async function evaluatePrf(webauthn: WebAuthnLike, rpId: string, allow?: Uint8Array[]): Promise<{ credentialId: Uint8Array; prf: Uint8Array }> {
  await ready();
  let c: PrfCredential;
  try {
    c = asCredential(
      await webauthn.get({
        publicKey: {
          challenge: buf(_sodium.randombytes_buf(32)),
          rpId,
          userVerification: 'required',
          timeout: 120_000,
          allowCredentials: (allow ?? []).map((id) => ({ type: 'public-key', id: buf(id) })),
          extensions: { prf: { eval: { first: buf(PRF_SALT) } } },
        },
      }),
    );
  } catch (e) {
    throw e instanceof PasskeyError ? e : webAuthnError(e);
  }
  const prf = prfOutput(c);
  if (!prf) throw new PasskeyError('no-prf');
  return { credentialId: bytes(c.rawId), prf };
}

// ---------------------------------------------------------------------------
// The wrapped blob: keys/passkey-<locator>.bin
// ---------------------------------------------------------------------------

/** Where a passkey's blob lives: 16 bytes of BLAKE2b of its credential id (the id itself is not written there). */
export function passkeyLocator(credentialId: Uint8Array): string {
  const ctx = enc.encode('TrianguLair/passkey-locator/v1|');
  const m = new Uint8Array(ctx.length + credentialId.length);
  m.set(ctx);
  m.set(credentialId, ctx.length);
  return toB64Url(_sodium.crypto_generichash(16, m, null));
}

export function passkeyBlobPath(locator: string): string {
  if (!/^[A-Za-z0-9_-]{22}$/.test(locator)) throw new PasskeyError('failed');
  return `keys/passkey-${locator}.bin`;
}

type BlobJson = { v: 1; id: string; owner: string; rp: string; salt: string; nonce: string; ct: string } | { v: 1; id: string; owner: string; rp: string; stale: true };

function wrapKey(prf: Uint8Array, salt: Uint8Array, rp: string): Uint8Array {
  return hkdf(sha256, prf, salt, enc.encode(`${WRAP_CONTEXT}|${rp}`), 32);
}

function wrapAd(id: string, owner: string, rp: string): Uint8Array {
  return enc.encode(`${WRAP_CONTEXT}|${id}|${owner}|${rp}`);
}

/** Seals `identity` (TLPI) for the passkey whose PRF output is `prf`. Call `await ready()` first. */
export function sealPasskeyBlob(a: { prf: Uint8Array; credentialId: Uint8Array; identity: Identity; rpId: string }): Uint8Array {
  const id = passkeyLocator(a.credentialId);
  const salt = _sodium.randombytes_buf(32);
  const nonce = _sodium.randombytes_buf(_sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const key = wrapKey(a.prf, salt, a.rpId);
  const plain = encodePrimaryIdentity(a.identity);
  try {
    const ct = _sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, wrapAd(id, a.identity.owner, a.rpId), null, nonce, key);
    const json: BlobJson = { v: 1, id, owner: a.identity.owner, rp: a.rpId, salt: toB64Url(salt), nonce: toB64Url(nonce), ct: toB64Url(ct) };
    return enc.encode(JSON.stringify(json));
  } finally {
    _sodium.memzero(plain);
    _sodium.memzero(key);
  }
}

/** What stays at a passkey's place once my identity changed: no key, only "confirm again". */
export function tombstoneBlob(id: string, owner: string, rp: string): Uint8Array {
  const json: BlobJson = { v: 1, id, owner, rp, stale: true };
  return enc.encode(JSON.stringify(json));
}

function parseBlob(data: Uint8Array): BlobJson {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(dec.decode(data)) as Record<string, unknown>;
  } catch {
    throw new PasskeyError('wrong-passkey');
  }
  if (!o || o.v !== PASSKEY_VERSION || typeof o.id !== 'string' || typeof o.owner !== 'string' || typeof o.rp !== 'string') throw new PasskeyError('wrong-passkey');
  if (o.stale === true) return o as BlobJson;
  if (typeof o.salt !== 'string' || typeof o.nonce !== 'string' || typeof o.ct !== 'string') throw new PasskeyError('wrong-passkey');
  return o as BlobJson;
}

/** Opens a blob with the passkey's PRF output: my master identity (the caller wipes it). Call `await ready()` first. */
export function openPasskeyBlob(data: Uint8Array, a: { prf: Uint8Array; credentialId: Uint8Array }): Identity {
  const b = parseBlob(data);
  if (b.id !== passkeyLocator(a.credentialId)) throw new PasskeyError('wrong-passkey');
  if ('stale' in b) throw new PasskeyError('stale');
  let key: Uint8Array | null = null;
  let plain: Uint8Array | null = null;
  try {
    key = wrapKey(a.prf, fromB64Url(b.salt, 'salt', 32), b.rp);
    plain = _sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, fromB64Url(b.ct, 'ct'), wrapAd(b.id, b.owner, b.rp), fromB64Url(b.nonce, 'nonce', 24), key);
    const identity = decodePrimaryIdentity(plain);
    if (identity.owner !== b.owner) {
      identity.master.secretKey.fill(0);
      identity.vaultKey.fill(0);
      throw new PasskeyError('wrong-passkey');
    }
    return identity;
  } catch (e) {
    throw e instanceof PasskeyError ? e : new PasskeyError('wrong-passkey', { cause: e });
  } finally {
    if (key) _sodium.memzero(key);
    if (plain) _sodium.memzero(plain);
  }
}

// ---------------------------------------------------------------------------
// The list of my passkeys: keys/passkeys.bin
// ---------------------------------------------------------------------------

interface ManifestEntry {
  /** Locator (blob file). */
  id: string;
  /** Credential id, b64url (to ask this passkey again when confirming it). */
  cred: string;
  /** Owner id whose identity the blob holds; another one than mine: to confirm again. */
  owner: string;
  /** Site (relying party id) it was made on. */
  rp: string;
  created: number;
  /** Name sealed with the vault data key: b64url(nonce | ciphertext). */
  name: string;
}

interface Manifest {
  v: 1;
  entries: ManifestEntry[];
}

export interface PasskeyInfo {
  id: string;
  credentialId: string;
  rpId: string;
  createdAt: number;
  /** null: sealed with an earlier vault data key (after a key change); rename to set it again. */
  name: string | null;
  /** Made before my identity changed: confirm again on this device (needs the passkey). */
  needsReconfirm: boolean;
  /** Made on another site: usable (and confirmable) only there. */
  otherSite: boolean;
}

function sealName(name: string, id: string, vaultDataKey: Uint8Array): string {
  const nonce = _sodium.randombytes_buf(24);
  const ct = _sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(enc.encode(name), enc.encode(`${NAME_CONTEXT}|${id}`), null, nonce, vaultDataKey);
  const out = new Uint8Array(24 + ct.length);
  out.set(nonce);
  out.set(ct, 24);
  return toB64Url(out);
}

function openName(sealed: string, id: string, vaultDataKey: Uint8Array): string | null {
  try {
    const b = fromB64Url(sealed, 'name');
    return dec.decode(_sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, b.subarray(24), enc.encode(`${NAME_CONTEXT}|${id}`), b.subarray(0, 24), vaultDataKey));
  } catch {
    return null;
  }
}

function parseManifest(data: Uint8Array | null): Manifest {
  if (!data) return { v: 1, entries: [] };
  let o: { v?: unknown; entries?: unknown };
  try {
    o = JSON.parse(dec.decode(data)) as typeof o;
  } catch {
    throw new PasskeyError('storage');
  }
  if (o?.v !== PASSKEY_VERSION || !Array.isArray(o.entries)) throw new PasskeyError('storage');
  const entries = (o.entries as Partial<ManifestEntry>[]).filter(
    (e): e is ManifestEntry =>
      !!e && typeof e.id === 'string' && /^[A-Za-z0-9_-]{22}$/.test(e.id) && typeof e.cred === 'string' && typeof e.owner === 'string' && typeof e.rp === 'string' && typeof e.created === 'number' && typeof e.name === 'string',
  );
  return { v: 1, entries };
}

async function readManifest(adapter: StorageAdapter): Promise<{ m: Manifest; etag: string | null }> {
  let g;
  try {
    g = await adapter.get(PASSKEY_MANIFEST, { maxBytes: MAX_FILE });
  } catch (e) {
    throw new PasskeyError('storage', { cause: e });
  }
  return { m: parseManifest(g?.data ?? null), etag: g?.etag ?? null };
}

/** Read, change, write back with a condition on what was read (another device may write too). */
async function updateManifest(adapter: StorageAdapter, change: (m: Manifest) => Manifest): Promise<Manifest> {
  for (let attempt = 0; ; attempt++) {
    const { m, etag } = await readManifest(adapter);
    const next = change(m);
    try {
      await adapter.put(PASSKEY_MANIFEST, enc.encode(JSON.stringify(next)), etag ? { ifMatch: etag } : { ifNoneMatch: '*' });
      return next;
    } catch (e) {
      if (e instanceof PreconditionFailed && attempt < 3) continue;
      throw new PasskeyError('storage', { cause: e });
    }
  }
}

function info(e: ManifestEntry, vaultDataKey: Uint8Array, owner: string, rpId: string): PasskeyInfo {
  return { id: e.id, credentialId: e.cred, rpId: e.rp, createdAt: e.created, name: openName(e.name, e.id, vaultDataKey), needsReconfirm: e.owner !== owner, otherSite: e.rp !== rpId };
}

/** My passkeys, for Settings. `owner`: my current owner id. */
export async function listPasskeys(adapter: StorageAdapter, a: { vaultDataKey: Uint8Array; owner: string; rpId?: string }): Promise<PasskeyInfo[]> {
  await ready();
  const { m } = await readManifest(adapter);
  const rp = a.rpId ?? currentRpId();
  return m.entries.map((e) => info(e, a.vaultDataKey, a.owner, rp));
}

export interface PasskeyContext {
  /** My storage, with write access. */
  adapter: StorageAdapter;
  /** The vault data key of my current sharing key (seals the names). */
  vaultDataKey: Uint8Array;
  webauthn?: WebAuthnLike | null;
  rpId?: string;
  now?: () => number;
}

function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, MAX_PASSKEY_NAME);
}

async function putBlob(adapter: StorageAdapter, locator: string, data: Uint8Array): Promise<void> {
  try {
    await adapter.put(passkeyBlobPath(locator), data);
  } catch (e) {
    throw new PasskeyError('storage', { cause: e });
  }
}

/** Tells the browser's password manager that a credential is gone (best effort; Chrome 132+). */
async function forgetCredential(rpId: string, credentialId: string): Promise<void> {
  try {
    await browser()?.PublicKeyCredential?.signalUnknownCredential?.({ rpId, credentialId });
  } catch {
    // Best effort.
  }
}

/**
 * "Create a passkey": registers a discoverable credential with PRF, seals `identity` (my master
 * identity, wiped by the caller) and lists it. Two prompts when the authenticator gives no PRF
 * output at creation (it then only says `enabled`): the create, then a get.
 */
export async function createPasskey(c: PasskeyContext & { identity: Identity; name: string; userName?: string }): Promise<PasskeyInfo> {
  await ready();
  const webauthn = c.webauthn ?? defaultWebAuthn();
  if (!webauthn) throw new PasskeyError('unsupported');
  const rpId = c.rpId ?? currentRpId();
  const name = cleanName(c.name) || 'TrianguLair';
  const { m } = await readManifest(c.adapter);
  if (m.entries.length >= MAX_PASSKEYS) throw new PasskeyError('too-many');
  let cred: PrfCredential;
  try {
    cred = asCredential(
      await webauthn.create({
        publicKey: {
          rp: { id: rpId, name: 'TrianguLair' },
          // A random handle: nothing about me in the authenticator but the name typed.
          user: { id: buf(_sodium.randombytes_buf(16)), name: c.userName ? cleanName(c.userName) : name, displayName: name },
          challenge: buf(_sodium.randombytes_buf(32)),
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -8 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
          excludeCredentials: m.entries.filter((e) => e.rp === rpId).map((e) => ({ type: 'public-key', id: buf(fromB64Url(e.cred, 'cred')) })),
          attestation: 'none',
          timeout: 120_000,
          extensions: { prf: { eval: { first: buf(PRF_SALT) } }, credProps: true },
        },
      }),
    );
  } catch (e) {
    throw e instanceof PasskeyError ? e : webAuthnError(e);
  }
  const credentialId = bytes(cred.rawId);
  const credB64 = toB64Url(credentialId);
  let prf = prfOutput(cred);
  if (!prf) {
    if (cred.getClientExtensionResults().prf?.enabled !== true) {
      await forgetCredential(rpId, credB64);
      throw new PasskeyError('no-prf');
    }
    const got = await evaluatePrf(webauthn, rpId, [credentialId]);
    if (toB64Url(got.credentialId) !== credB64) throw new PasskeyError('wrong-passkey');
    prf = got.prf;
  }
  const locator = passkeyLocator(credentialId);
  try {
    await putBlob(c.adapter, locator, sealPasskeyBlob({ prf, credentialId, identity: c.identity, rpId }));
  } finally {
    _sodium.memzero(prf);
  }
  const entry: ManifestEntry = { id: locator, cred: credB64, owner: c.identity.owner, rp: rpId, created: (c.now ?? Date.now)(), name: sealName(name, locator, c.vaultDataKey) };
  await updateManifest(c.adapter, (cur) => ({ v: 1, entries: [...cur.entries.filter((e) => e.id !== locator), entry] }));
  return info(entry, c.vaultDataKey, c.identity.owner, rpId);
}

export async function renamePasskey(c: Pick<PasskeyContext, 'adapter' | 'vaultDataKey'>, id: string, name: string): Promise<void> {
  await ready();
  const clean = cleanName(name);
  if (!clean) return;
  await updateManifest(c.adapter, (m) => ({ v: 1, entries: m.entries.map((e) => (e.id === id ? { ...e, name: sealName(clean, id, c.vaultDataKey) } : e)) }));
}

/** Removes a passkey: its blob is deleted (the credential stays in the password manager: remove it there too). */
export async function removePasskey(c: Pick<PasskeyContext, 'adapter'>, id: string): Promise<void> {
  let gone: ManifestEntry | undefined;
  try {
    await c.adapter.delete(passkeyBlobPath(id));
  } catch (e) {
    throw new PasskeyError('storage', { cause: e });
  }
  await updateManifest(c.adapter, (m) => {
    gone = m.entries.find((e) => e.id === id);
    return { v: 1, entries: m.entries.filter((e) => e.id !== id) };
  });
  if (gone) await forgetCredential(gone.rp, gone.cred);
}

/**
 * After my identity changed: every blob still holding another owner's identity (the retired
 * master key) is replaced by a tombstone. Its entry stays, "to confirm again". Returns how many.
 */
export async function retireStalePasskeys(adapter: StorageAdapter, owner: string): Promise<number> {
  const { m } = await readManifest(adapter);
  let n = 0;
  for (const e of m.entries) {
    if (e.owner === owner) continue;
    const path = passkeyBlobPath(e.id);
    let g;
    try {
      g = await adapter.get(path, { maxBytes: MAX_FILE });
    } catch (err) {
      throw new PasskeyError('storage', { cause: err });
    }
    if (!g) continue;
    let b: BlobJson | null = null;
    try {
      b = parseBlob(g.data);
    } catch {
      // Unreadable: replaced too.
    }
    if (b && 'stale' in b) continue;
    await putBlob(adapter, e.id, tombstoneBlob(e.id, e.owner, e.rp));
    n++;
  }
  return n;
}

/** "Confirm again": asks that passkey for its PRF and seals my current identity for it. */
export async function reconfirmPasskey(c: PasskeyContext & { identity: Identity }, id: string): Promise<PasskeyInfo> {
  await ready();
  const webauthn = c.webauthn ?? defaultWebAuthn();
  if (!webauthn) throw new PasskeyError('unsupported');
  const rpId = c.rpId ?? currentRpId();
  const { m } = await readManifest(c.adapter);
  const e = m.entries.find((x) => x.id === id);
  if (!e) throw new PasskeyError('not-found');
  if (e.rp !== rpId) throw new PasskeyError('unsupported');
  const got = await evaluatePrf(webauthn, rpId, [fromB64Url(e.cred, 'cred')]);
  try {
    if (toB64Url(got.credentialId) !== e.cred) throw new PasskeyError('wrong-passkey');
    await putBlob(c.adapter, id, sealPasskeyBlob({ prf: got.prf, credentialId: got.credentialId, identity: c.identity, rpId }));
  } finally {
    _sodium.memzero(got.prf);
  }
  const next = await updateManifest(c.adapter, (cur) => ({ v: 1, entries: cur.entries.map((x) => (x.id === id ? { ...x, owner: c.identity.owner } : x)) }));
  return info(next.entries.find((x) => x.id === id) ?? { ...e, owner: c.identity.owner }, c.vaultDataKey, c.identity.owner, rpId);
}

/**
 * My master identity on this device, for creating or confirming a passkey: the primary device's
 * copy, or the 12 words typed now (`MasterKeySource`). Throws `master-key-needed` / `phrase-mismatch`.
 */
export async function masterForPasskey(secrets: SecretStore, record: IdentityRecord, master: MasterKeySource): Promise<Identity> {
  const [deviceKeys, sharingKey, primaryIdentity] = await Promise.all([secrets.get('device-keys'), secrets.get('sharing-key'), secrets.get('primary-identity')]);
  await ready();
  return masterIdentity(record, { deviceKeys: deviceKeys ?? '', sharingKey: sharingKey ?? '', primaryIdentity }, master);
}

// ---------------------------------------------------------------------------
// New browser: "Sign in with my passkey"
// ---------------------------------------------------------------------------

/** The blob at `location`; once, the address an index there points to (a storage I moved from). */
async function findBlob(reader: (location: string) => StorageAdapter, location: string, path: string): Promise<Uint8Array> {
  let at = location;
  for (let hop = 0; hop < 2; hop++) {
    let r: StorageAdapter;
    let g;
    try {
      r = reader(at);
      g = await r.get(path, { maxBytes: MAX_FILE });
    } catch {
      throw new RestoreFailed('address');
    }
    if (g) return g.data;
    // Only a hint to look elsewhere: the blob found there is still authenticated by the passkey,
    // and the restore verifies the index itself.
    try {
      const idx = await r.get('index.json', { maxBytes: 4 * 1024 * 1024 });
      const next = idx ? (JSON.parse(dec.decode(idx.data)) as { sharing_cert?: { location?: unknown } }).sharing_cert?.location : undefined;
      if (typeof next === 'string' && next && next !== at) {
        at = next;
        continue;
      }
    } catch {
      // No hint.
    }
    break;
  }
  throw new PasskeyError('not-found');
}

/**
 * The whole sign-in on a new browser: the passkey (one prompt, this device's or a phone's), then
 * the blob at `location` (the read address of my storage, from my kit; on the Nextcloud origin,
 * `deps.readAdapter` may serve the Nextcloud session whatever the address), then the restore.
 * Throws `PasskeyError` or `RestoreFailed` (same codes as the 12 words). The result goes to
 * `IdentityApi.adoptJoined`, like the other ways of adding a device.
 */
export async function signInWithPasskey(location: string, deps: NewDeviceDeps, o: { webauthn?: WebAuthnLike | null; rpId?: string; primary?: boolean } = {}): Promise<Joined> {
  await ready();
  const webauthn = o.webauthn ?? defaultWebAuthn();
  if (!webauthn) throw new PasskeyError('unsupported');
  const got = await evaluatePrf(webauthn, o.rpId ?? currentRpId());
  let identity: Identity;
  try {
    const data = await findBlob((l) => deps.readAdapter(l), location.trim(), passkeyBlobPath(passkeyLocator(got.credentialId)));
    identity = openPasskeyBlob(data, got);
  } finally {
    _sodium.memzero(got.prf);
  }
  return restoreWithIdentity(identity, location.trim(), deps, { primary: o.primary });
}

/** The error code to show for what `signInWithPasskey` threw. */
export function signInErrorCode(e: unknown): PasskeyErrorCode | `restore-${string}` {
  if (e instanceof PasskeyError) return e.code;
  if (e instanceof RestoreFailed) return `restore-${e.code}`;
  return 'failed';
}
