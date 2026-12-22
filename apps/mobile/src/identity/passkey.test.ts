/**
 * Passkeys (identity/passkey.ts) with a mocked WebAuthn authenticator: PRF outputs are HMAC-SHA-256
 * of the salt with a per-credential secret, like CTAP2 hmac-secret. Wrap and unwrap, the sign-in on
 * a new browser (restore of the identity), several passkeys, rotation marking after an identity
 * change, and feature detection.
 */
import { describe, expect, it } from 'vitest';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { identityFromPhrase, ready, sealSharingKey, sealVault, toB64Url } from '@triangulair/crypto';
import { MemoryAdapter, type StorageAdapter } from '@triangulair/storage';
import { ContactBook, VAULT_PATH, keyPath } from '@triangulair/sync';

import { VALUE_PROFILE, VALUE_STORAGE } from '../devices/sessions';
import { masterIdentity, rotateStoredSharingKey } from '../storage/certify';
import type { StorageConfig } from '../storage/config';
import { createIdentity } from './create';
import {
  PASSKEY_MANIFEST,
  PRF_SALT,
  PasskeyError,
  createPasskey,
  listPasskeys,
  openPasskeyBlob,
  passkeyBlobPath,
  passkeyLocator,
  passkeySupport,
  reconfirmPasskey,
  removePasskey,
  renamePasskey,
  retireStalePasskeys,
  sealPasskeyBlob,
  signInWithPasskey,
  type WebAuthnLike,
} from './passkey';

await ready();

const RP = 'app.example';
const LOCATION = 'https://anna.example/tl/';
const config: StorageConfig = { kind: 'webdav', flavor: 'generic', url: 'https://dav.example/anna/', username: 'anna', password: 'pw', readUrl: LOCATION, conditionalWrites: true };

interface MockCred {
  id: Uint8Array;
  rp: string;
  secret: Uint8Array;
}

/**
 * A mocked authenticator. `prfAtCreate`: PRF results already at creation (else only `enabled`, and
 * a get is needed). `prf: false`: no hmac-secret. `pick`: the credential chosen in a discoverable get.
 */
class MockAuthenticator implements WebAuthnLike {
  creds: MockCred[] = [];
  prompts = 0;
  cancelNext = false;
  pick: (list: MockCred[]) => MockCred | undefined = (l) => l[l.length - 1];
  constructor(private readonly o: { prf?: boolean; prfAtCreate?: boolean } = {}) {}

  private out(c: MockCred, ext: { prf?: { eval?: { first?: ArrayBuffer } } } | undefined, uv: unknown) {
    const first = ext?.prf?.eval?.first;
    if (this.o.prf === false || !first) return {};
    // hmac-secret: different outputs with and without user verification.
    const key = uv === 'required' ? c.secret : sha256(c.secret);
    return { prf: { results: { first: hmac(sha256, key, new Uint8Array(first)).buffer } } };
  }

  async create(options: { publicKey: Record<string, unknown> }): Promise<unknown> {
    this.prompts++;
    if (this.cancelNext) {
      this.cancelNext = false;
      throw Object.assign(new Error('cancelled'), { name: 'NotAllowedError' });
    }
    const pk = options.publicKey as { rp: { id: string }; excludeCredentials: { id: ArrayBuffer }[]; extensions: { prf?: { eval?: { first?: ArrayBuffer } } }; authenticatorSelection: { userVerification: string } };
    for (const ex of pk.excludeCredentials) if (this.creds.some((c) => toB64Url(c.id) === toB64Url(new Uint8Array(ex.id)))) throw Object.assign(new Error('exists'), { name: 'InvalidStateError' });
    const c: MockCred = { id: crypto.getRandomValues(new Uint8Array(32)), rp: pk.rp.id, secret: crypto.getRandomValues(new Uint8Array(32)) };
    this.creds.push(c);
    const ext = this.o.prf === false ? {} : this.o.prfAtCreate ? { prf: { enabled: true, ...this.out(c, pk.extensions, pk.authenticatorSelection.userVerification).prf } } : { prf: { enabled: true } };
    return { rawId: c.id.slice().buffer, getClientExtensionResults: () => ext };
  }

  async get(options: { publicKey: Record<string, unknown> }): Promise<unknown> {
    this.prompts++;
    if (this.cancelNext) {
      this.cancelNext = false;
      throw Object.assign(new Error('cancelled'), { name: 'NotAllowedError' });
    }
    const pk = options.publicKey as { rpId: string; userVerification: string; allowCredentials: { id: ArrayBuffer }[]; extensions: { prf?: { eval?: { first?: ArrayBuffer } } } };
    const mine = this.creds.filter((c) => c.rp === pk.rpId);
    const allowed = pk.allowCredentials.length ? mine.filter((c) => pk.allowCredentials.some((a) => toB64Url(new Uint8Array(a.id)) === toB64Url(c.id))) : mine;
    const c = pk.allowCredentials.length ? allowed[0] : this.pick(allowed);
    if (!c) throw Object.assign(new Error('none'), { name: 'NotAllowedError' });
    const ext = this.out(c, pk.extensions, pk.userVerification);
    return { rawId: c.id.slice().buffer, getClientExtensionResults: () => ext };
  }
}

/** Anna, primary device, storage connected, vault and phrase copy published. */
async function anna() {
  const created = createIdentity({ primary: true });
  const rot = rotateStoredSharingKey(created.record, created.secrets, { location: LOCATION }, { kind: 'primary' });
  const secrets = { ...created.secrets, sharingKey: rot.sealedForThisDevice };
  const storage = new MemoryAdapter();
  const master = () => masterIdentity(created.record, secrets, { kind: 'primary' });
  const book = ContactBook.empty(created.record.owner);
  const m = master();
  const signer = { id: created.record.owner, secretKey: m.master.secretKey };
  book.setValue(VALUE_STORAGE, config, signer);
  book.setValue(VALUE_PROFILE, { name: 'Anna' }, signer);
  await storage.put(VAULT_PATH, sealVault(book.records, rot.sharing.vaultDataKey));
  await storage.put(keyPath(created.record.owner), sealSharingKey(rot.sharing, m));
  return { created, owner: created.record.owner, storage, master, vaultDataKey: rot.sharing.vaultDataKey, phrase: created.phrase };
}

const readOnlyDeps = (storage: StorageAdapter) => ({
  readAdapter: (loc: string) => {
    if (loc !== LOCATION) throw new Error('no server');
    return storage;
  },
  writeAdapter: () => storage,
});

describe('passkey blob', () => {
  it('wraps the master identity under the PRF output and opens only with the same passkey', () => {
    const id = identityFromPhrase(createIdentity({ primary: true }).phrase);
    const prf = crypto.getRandomValues(new Uint8Array(32));
    const credentialId = crypto.getRandomValues(new Uint8Array(32));
    const blob = sealPasskeyBlob({ prf, credentialId, identity: id, rpId: RP });
    const text = new TextDecoder().decode(blob);
    // Nothing secret in clear: no master seed, no PRF output.
    expect(text).not.toContain(toB64Url(id.master.secretKey.subarray(0, 32)));
    expect(text).not.toContain(toB64Url(prf));
    expect(text).not.toContain(toB64Url(credentialId));
    const back = openPasskeyBlob(blob, { prf, credentialId });
    expect(back.owner).toBe(id.owner);
    expect(toB64Url(back.vaultKey)).toBe(toB64Url(id.vaultKey));
    // Another PRF output, another credential, a tampered blob: refused.
    expect(() => openPasskeyBlob(blob, { prf: crypto.getRandomValues(new Uint8Array(32)), credentialId })).toThrow(expect.objectContaining({ code: 'wrong-passkey' }));
    expect(() => openPasskeyBlob(blob, { prf, credentialId: crypto.getRandomValues(new Uint8Array(32)) })).toThrow(expect.objectContaining({ code: 'wrong-passkey' }));
    const o = JSON.parse(text) as Record<string, string>;
    const other = identityFromPhrase(createIdentity({ primary: true }).phrase);
    expect(() => openPasskeyBlob(new TextEncoder().encode(JSON.stringify({ ...o, owner: other.owner })), { prf, credentialId })).toThrow(expect.objectContaining({ code: 'wrong-passkey' }));
    expect(() => openPasskeyBlob(new TextEncoder().encode(JSON.stringify({ ...o, rp: 'evil.example' })), { prf, credentialId })).toThrow(expect.objectContaining({ code: 'wrong-passkey' }));
    // Same inputs, fresh salt and nonce each time.
    expect(new TextDecoder().decode(sealPasskeyBlob({ prf, credentialId, identity: id, rpId: RP }))).not.toBe(text);
    expect(PRF_SALT).toHaveLength(32);
  });
});

describe('create a passkey, then sign in on a new browser', () => {
  it('a new browser gets my identity back from the passkey and the read address only', async () => {
    const a = await anna();
    const auth = new MockAuthenticator({ prfAtCreate: true });
    const id = a.master();
    const p = await createPasskey({ adapter: a.storage, vaultDataKey: a.vaultDataKey, identity: id, name: '  Mon  iPhone ', webauthn: auth, rpId: RP, now: () => 42 });
    expect(auth.prompts).toBe(1);
    expect(p).toMatchObject({ name: 'Mon iPhone', rpId: RP, createdAt: 42, needsReconfirm: false, otherSite: false });
    // Stored in my folder, under keys/ (not in any pack), the name sealed.
    const files = (await a.storage.list('')).map((f) => f.path);
    expect(files).toContain(passkeyBlobPath(p.id));
    expect(files).toContain(PASSKEY_MANIFEST);
    expect(new TextDecoder().decode((await a.storage.get(PASSKEY_MANIFEST))!.data)).not.toContain('iPhone');

    // New browser: nothing but the passkey (discoverable: no allowCredentials) and the address.
    const j = await signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: auth, rpId: RP });
    expect(auth.prompts).toBe(2);
    expect(j.owner).toBe(a.owner);
    expect(j.storage).toEqual(config);
    expect(j.profileName).toBe('Anna');
    expect(j.primaryIdentity).toBeNull();
    // Wrong address, cancelled prompt.
    await expect(signInWithPasskey('https://elsewhere.example/', readOnlyDeps(a.storage), { webauthn: auth, rpId: RP })).rejects.toMatchObject({ code: 'address' });
    auth.cancelNext = true;
    await expect(signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: auth, rpId: RP })).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('asks the PRF with a second prompt when the authenticator gives it only at assertion', async () => {
    const a = await anna();
    const auth = new MockAuthenticator({ prfAtCreate: false });
    await createPasskey({ adapter: a.storage, vaultDataKey: a.vaultDataKey, identity: a.master(), name: 'Clé', webauthn: auth, rpId: RP });
    expect(auth.prompts).toBe(2);
    expect((await signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: auth, rpId: RP })).owner).toBe(a.owner);
  });

  it('refuses an authenticator without PRF, and a passkey of another site', async () => {
    const a = await anna();
    await expect(createPasskey({ adapter: a.storage, vaultDataKey: a.vaultDataKey, identity: a.master(), name: 'x', webauthn: new MockAuthenticator({ prf: false }), rpId: RP })).rejects.toMatchObject({ code: 'no-prf' });
    expect(await a.storage.get(PASSKEY_MANIFEST)).toBeNull();
    const auth = new MockAuthenticator({ prfAtCreate: true });
    await createPasskey({ adapter: a.storage, vaultDataKey: a.vaultDataKey, identity: a.master(), name: 'x', webauthn: auth, rpId: RP });
    // Bound to its relying party: on another host the browser offers none.
    await expect(signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: auth, rpId: 'other.example' })).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe('several passkeys', () => {
  it('lists, renames and removes; removing deletes the blob; one authenticator, one passkey per site', async () => {
    const a = await anna();
    const phone = new MockAuthenticator({ prfAtCreate: true });
    const laptop = new MockAuthenticator({ prfAtCreate: true });
    const ctx = { adapter: a.storage, vaultDataKey: a.vaultDataKey, rpId: RP };
    const p1 = await createPasskey({ ...ctx, identity: a.master(), name: 'Phone', webauthn: phone });
    const p2 = await createPasskey({ ...ctx, identity: a.master(), name: 'Laptop', webauthn: laptop });
    await expect(createPasskey({ ...ctx, identity: a.master(), name: 'Again', webauthn: phone })).rejects.toMatchObject({ code: 'exists' });
    expect((await listPasskeys(a.storage, { vaultDataKey: a.vaultDataKey, owner: a.owner, rpId: RP })).map((p) => p.name)).toEqual(['Phone', 'Laptop']);

    await renamePasskey(ctx, p1.id, 'Pixel');
    const list = await listPasskeys(a.storage, { vaultDataKey: a.vaultDataKey, owner: a.owner, rpId: RP });
    expect(list.map((p) => p.name)).toEqual(['Pixel', 'Laptop']);
    // Another vault data key (after a key change): the name is unreadable, the entry stays.
    expect((await listPasskeys(a.storage, { vaultDataKey: new Uint8Array(32), owner: a.owner, rpId: RP })).map((p) => p.name)).toEqual([null, null]);
    // On another site, listed as such.
    expect((await listPasskeys(a.storage, { vaultDataKey: a.vaultDataKey, owner: a.owner, rpId: 'nc.example' }))[0]!.otherSite).toBe(true);

    // Both sign in.
    expect((await signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: phone, rpId: RP })).owner).toBe(a.owner);
    expect((await signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: laptop, rpId: RP })).owner).toBe(a.owner);

    await removePasskey(ctx, p2.id);
    expect(await a.storage.get(passkeyBlobPath(p2.id))).toBeNull();
    expect((await listPasskeys(a.storage, { vaultDataKey: a.vaultDataKey, owner: a.owner, rpId: RP })).map((p) => p.id)).toEqual([p1.id]);
    await expect(signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: laptop, rpId: RP })).rejects.toMatchObject({ code: 'not-found' });
    expect((await signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: phone, rpId: RP })).owner).toBe(a.owner);
  });

  it('finds the blob from the credential id alone', () => {
    const cred = new Uint8Array(16).fill(7);
    expect(passkeyLocator(cred)).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(passkeyLocator(cred)).toBe(passkeyLocator(cred.slice()));
    expect(passkeyLocator(cred)).not.toBe(passkeyLocator(new Uint8Array(16).fill(8)));
    expect(() => passkeyBlobPath('../index')).toThrow(PasskeyError);
  });
});

describe('rotation: my identity changed', () => {
  it('marks passkeys "to confirm again", drops the retired key from the blobs, re-wraps on confirmation', async () => {
    const a = await anna();
    const auth = new MockAuthenticator({ prfAtCreate: true });
    const ctx = { adapter: a.storage, vaultDataKey: a.vaultDataKey, rpId: RP };
    const p = await createPasskey({ ...ctx, identity: a.master(), name: 'Phone', webauthn: auth });
    // A new identity (declaration of loss of the primary device).
    const moved = identityFromPhrase(createIdentity({ primary: true }).phrase);
    const list = await listPasskeys(a.storage, { vaultDataKey: a.vaultDataKey, owner: moved.owner, rpId: RP });
    expect(list[0]).toMatchObject({ id: p.id, needsReconfirm: true });
    expect(await retireStalePasskeys(a.storage, moved.owner)).toBe(1);
    expect(await retireStalePasskeys(a.storage, moved.owner)).toBe(0);
    // The blob no longer holds the old master key; the sign-in says why.
    const before = auth.prompts;
    await expect(signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: auth, rpId: RP })).rejects.toMatchObject({ code: 'stale' });
    expect(new TextDecoder().decode((await a.storage.get(passkeyBlobPath(p.id)))!.data)).not.toContain('"ct"');

    // Confirm again on a device with the new keys: one prompt for that very credential.
    const again = await reconfirmPasskey({ ...ctx, identity: moved, webauthn: auth }, p.id);
    expect(auth.prompts).toBe(before + 2);
    expect(again.needsReconfirm).toBe(false);
    const g = await a.storage.get(passkeyBlobPath(p.id));
    const got = await auth.get({ publicKey: { rpId: RP, userVerification: 'required', allowCredentials: [], extensions: { prf: { eval: { first: PRF_SALT.slice().buffer } } } } });
    const c = got as { rawId: ArrayBuffer; getClientExtensionResults(): { prf: { results: { first: ArrayBuffer } } } };
    expect(openPasskeyBlob(g!.data, { prf: new Uint8Array(c.getClientExtensionResults().prf.results.first), credentialId: new Uint8Array(c.rawId) }).owner).toBe(moved.owner);
    // Cancelled confirmation: still to confirm.
    const auth2 = new MockAuthenticator({ prfAtCreate: true });
    const p2 = await createPasskey({ ...ctx, identity: a.master(), name: 'Old', webauthn: auth2 });
    auth2.cancelNext = true;
    await expect(reconfirmPasskey({ ...ctx, identity: moved, webauthn: auth2 }, p2.id)).rejects.toMatchObject({ code: 'cancelled' });
    expect((await listPasskeys(a.storage, { vaultDataKey: a.vaultDataKey, owner: moved.owner, rpId: RP })).find((x) => x.id === p2.id)!.needsReconfirm).toBe(true);
  });
});

describe('feature detection', () => {
  const creds = { create: async () => null, get: async () => null };
  it('hides passkeys where they cannot hold keys, and says why', async () => {
    expect(await passkeySupport(null)).toEqual({ ok: false, reason: 'not-web' });
    expect(await passkeySupport({ isSecureContext: false, document: {} })).toEqual({ ok: false, reason: 'insecure' });
    expect(await passkeySupport({ isSecureContext: true, document: {}, location: { hostname: '192.168.1.20' } })).toEqual({ ok: false, reason: 'ip-host' });
    expect(await passkeySupport({ isSecureContext: true, document: {}, location: { hostname: '[::1]' } })).toEqual({ ok: false, reason: 'ip-host' });
    expect(await passkeySupport({ isSecureContext: true, document: {}, navigator: { credentials: creds } })).toEqual({ ok: false, reason: 'no-webauthn' });
    const caps = (prf: boolean | undefined) => ({ isSecureContext: true, document: {}, navigator: { credentials: creds }, PublicKeyCredential: { getClientCapabilities: async () => ({ 'extension:prf': prf }) } });
    expect(await passkeySupport(caps(false))).toEqual({ ok: false, reason: 'no-prf' });
    expect(await passkeySupport(caps(true))).toEqual({ ok: true, verified: true });
    expect(await passkeySupport(caps(undefined))).toEqual({ ok: true, verified: false });
    // Older browsers without the capabilities query: checked at creation.
    expect(await passkeySupport({ isSecureContext: true, document: {}, navigator: { credentials: creds }, PublicKeyCredential: {} })).toEqual({ ok: true, verified: false });
  });

  it('without WebAuthn (native app), creating or signing in says unsupported', async () => {
    const a = await anna();
    await expect(createPasskey({ adapter: a.storage, vaultDataKey: a.vaultDataKey, identity: a.master(), name: 'x', webauthn: null, rpId: RP })).rejects.toMatchObject({ code: 'unsupported' });
    await expect(signInWithPasskey(LOCATION, readOnlyDeps(a.storage), { webauthn: null, rpId: RP })).rejects.toMatchObject({ code: 'unsupported' });
  });
});
