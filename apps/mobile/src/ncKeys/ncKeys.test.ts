/**
 * "Keys kept in Nextcloud": the blob (wrap, open, bindings), the rules matrix (administrator, user,
 * guest), the API client's parsing, and opening a browser from the copy (restore).
 */
import { describe, expect, it } from 'vitest';
import { identityFromPhrase, ready, sealSharingKey, sealVault, toB64Url } from '@triangulair/crypto';
import { MemoryAdapter, ReadOnly, type StorageAdapter } from '@triangulair/storage';
import { ContactBook, VAULT_PATH, keyPath } from '@triangulair/sync';

import { joinedIdentity } from '../devices/identity';
import { VALUE_PROFILE } from '../devices/sessions';
import { checkStoredIdentity, createIdentity } from '../identity/create';
import type { NextcloudConfig } from '../nextcloud/config';
import { masterIdentity, rotateStoredSharingKey } from '../storage/certify';
import { keysClient, parseServed, parseStatus } from './api';
import { NC_KEYS_FORMAT, unwrapKeys, wrapKeys, type NcKeysPayload } from './blob';
import { restoreFromPayload, restoreFromServed, withNextcloudSession } from './deposit';
import { canUseKeys, depositAction, keysEnabled, keysNotice, keysRole, unlockAction, type KeysRole, type KeysStatus } from './rules';

await ready();

const created = createIdentity({ primary: true });
const owner = created.record.owner;
const payload = (over: Partial<NcKeysPayload> = {}): NcKeysPayload => ({
  v: 1,
  owner,
  primaryIdentity: created.secrets.primaryIdentity!,
  location: 'https://cloud.example/public.php/dav/files/tok/',
  rotation: 1,
  savedAt: 1,
  ...over,
});

describe('the key blob', () => {
  it('wraps and opens for the same account and owner', () => {
    const w = wrapKeys(payload(), 'alice');
    expect(w).toMatchObject({ owner, format: NC_KEYS_FORMAT, rotation: 1 });
    expect(w.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(w.blob.length).toBeGreaterThan(64);
    // The identity secret is not readable in the blob.
    expect(w.blob).not.toContain(created.secrets.primaryIdentity!.slice(5, 30));
    expect(unwrapKeys(w, 'alice')).toEqual(payload());
  });

  it('a fresh key and nonce every time', () => {
    const a = wrapKeys(payload(), 'alice');
    const b = wrapKeys(payload(), 'alice');
    expect(a.key).not.toBe(b.key);
    expect(a.blob).not.toBe(b.blob);
  });

  it('does not open for another account, another owner id, another key, or when damaged', () => {
    const w = wrapKeys(payload(), 'alice');
    expect(() => unwrapKeys(w, 'bob')).toThrow('does not open');
    const other = createIdentity({ primary: true });
    expect(() => unwrapKeys({ ...w, owner: other.record.owner }, 'alice')).toThrow('does not open');
    expect(() => unwrapKeys({ ...w, key: wrapKeys(payload(), 'alice').key }, 'alice')).toThrow('does not open');
    const bytes = Buffer.from(w.blob, 'base64url');
    bytes[bytes.length - 1] ^= 1;
    expect(() => unwrapKeys({ ...w, blob: bytes.toString('base64url') }, 'alice')).toThrow('does not open');
    const v2 = Buffer.from(w.blob, 'base64url');
    v2[4] = 2;
    expect(() => unwrapKeys({ ...w, blob: v2.toString('base64url') }, 'alice')).toThrow('unknown format');
    expect(() => unwrapKeys({ ...w, blob: toB64Url(new Uint8Array(80)) }, 'alice')).toThrow('not a key blob');
  });

  it('refuses a payload whose identity secret is not the owner named', () => {
    const other = createIdentity({ primary: true });
    expect(() => wrapKeys(payload({ owner: 'not an owner' }), 'alice')).toThrow('owner');
    const w = wrapKeys(payload({ owner: other.record.owner }), 'alice');
    expect(() => unwrapKeys(w, 'alice')).toThrow('another identity');
  });
});

const status = (over: Partial<KeysStatus> = {}): KeysStatus => ({
  admin: false,
  mode: null,
  enabled: false,
  noticeSeen: false,
  stored: false,
  owner: null,
  format: null,
  rotation: null,
  updatedAt: null,
  ...over,
});

describe('rules matrix', () => {
  const roles: KeysRole[] = ['admin', 'user', 'guest', 'anonymous'];

  it('who may use it, and the defaults', () => {
    expect(roles.map(canUseKeys)).toEqual([true, true, false, false]);
    expect(roles.map((r) => keysEnabled(r, null))).toEqual([true, false, false, false]);
    expect(roles.map((r) => keysEnabled(r, true))).toEqual([true, true, false, false]);
    expect(roles.map((r) => keysEnabled(r, false))).toEqual([false, false, false, false]);
  });

  it('a hosted guest is a guest even in a browser where someone is logged in to Nextcloud', () => {
    expect(keysRole({ loggedIn: true, admin: true, hostedGuest: true })).toBe('guest');
    expect(keysRole({ loggedIn: false, admin: false, hostedGuest: false })).toBe('anonymous');
    expect(keysRole({ loggedIn: true, admin: true, hostedGuest: false })).toBe('admin');
    expect(keysRole({ loggedIn: true, admin: false, hostedGuest: false })).toBe('user');
  });

  it('the explanation shown once: on for an administrator, an offer for a user, nothing for a guest', () => {
    expect(keysNotice('admin', status({ admin: true, enabled: true }))).toBe('admin-on');
    expect(keysNotice('admin', status({ admin: true, enabled: true, noticeSeen: true }))).toBeNull();
    expect(keysNotice('admin', status({ admin: true, mode: false }))).toBeNull();
    expect(keysNotice('user', status())).toBe('user-offer');
    expect(keysNotice('user', status({ mode: false }))).toBeNull();
    expect(keysNotice('user', status({ noticeSeen: true }))).toBeNull();
    expect(keysNotice('guest', status())).toBeNull();
    expect(keysNotice('anonymous', status())).toBeNull();
  });

  const me = { owner, rotation: 3 };

  it('deposits for an administrator by default, never for a user who did not opt in, never for a guest', () => {
    expect(depositAction({ role: 'admin', status: status({ admin: true, enabled: true }), me, hasMaster: true })).toBe('deposit');
    expect(depositAction({ role: 'admin', status: status({ admin: true, enabled: true }), me, hasMaster: false })).toBe('need-master');
    expect(depositAction({ role: 'admin', status: status({ admin: true, mode: false, enabled: false }), me, hasMaster: true })).toBe('none');
    expect(depositAction({ role: 'user', status: status(), me, hasMaster: true })).toBe('none');
    expect(depositAction({ role: 'user', status: status({ mode: true, enabled: true }), me, hasMaster: true })).toBe('deposit');
    expect(depositAction({ role: 'guest', status: status({ mode: true, enabled: true }), me, hasMaster: true })).toBe('none');
    expect(depositAction({ role: 'anonymous', status: status({ mode: true, enabled: true }), me, hasMaster: true })).toBe('none');
    expect(depositAction({ role: 'admin', status: null, me, hasMaster: true })).toBe('none');
  });

  it('refreshes after a key rotation or an older format; never overwrites another identity; replaces mine after a move', () => {
    const on = { admin: true, enabled: true, stored: true, owner, format: NC_KEYS_FORMAT };
    expect(depositAction({ role: 'admin', status: status({ ...on, rotation: 3 }), me, hasMaster: true })).toBe('none');
    expect(depositAction({ role: 'admin', status: status({ ...on, rotation: 2 }), me, hasMaster: true })).toBe('refresh');
    expect(depositAction({ role: 'admin', status: status({ ...on, rotation: 2 }), me, hasMaster: false })).toBe('none');
    expect(depositAction({ role: 'admin', status: status({ ...on, rotation: 3, format: 0 }), me, hasMaster: true })).toBe('refresh');
    expect(depositAction({ role: 'admin', status: status({ ...on, owner: 'ed25519:someone-else', rotation: 0 }), me, hasMaster: true })).toBe('conflict');
    expect(depositAction({ role: 'admin', status: status({ ...on, owner: 'ed25519:old', rotation: 9 }), me: { ...me, movedFrom: 'ed25519:old' }, hasMaster: true })).toBe('deposit');
  });

  it('a browser without an identity unlocks only with a copy that is on, for an account', () => {
    const kept = status({ admin: true, enabled: true, stored: true, owner });
    expect(unlockAction({ role: 'admin', status: kept, hasLocalIdentity: false })).toBe('unlock');
    expect(unlockAction({ role: 'user', status: status({ mode: true, enabled: true, stored: true }), hasLocalIdentity: false })).toBe('unlock');
    expect(unlockAction({ role: 'admin', status: kept, hasLocalIdentity: true })).toBe('none');
    expect(unlockAction({ role: 'admin', status: status({ admin: true, enabled: false, stored: true }), hasLocalIdentity: false })).toBe('none');
    expect(unlockAction({ role: 'admin', status: status({ admin: true, enabled: true }), hasLocalIdentity: false })).toBe('none');
    expect(unlockAction({ role: 'guest', status: kept, hasLocalIdentity: false })).toBe('none');
  });
});

describe('API client', () => {
  it('parses answers defensively', () => {
    expect(parseStatus({ keys: { admin: true, mode: 'yes', enabled: true, stored: true, owner, format: 1, rotation: 2, updatedAt: 5 } })).toEqual(
      status({ admin: true, mode: null, enabled: true, stored: true, owner, format: 1, rotation: 2, updatedAt: 5 }),
    );
    expect(() => parseStatus({})).toThrow();
    expect(() => parseServed({ blob: { blob: 1 } })).toThrow();
  });

  it('sends the CSRF token, same origin, JSON; a missing copy is null; refusals throw', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const answers: [number, unknown][] = [
      [200, { keys: { enabled: true } }],
      [404, { error: 'notFound' }],
      [409, { error: 'off' }],
    ];
    const f = async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init! });
      const [s, body] = answers.shift()!;
      return new Response(JSON.stringify(body), { status: s });
    };
    const c = keysClient({ server: 'https://c.example', web: 'https://c.example/index.php/apps/triangulair/web', api: 'https://c.example/index.php/apps/triangulair/api/v1' }, async () => 'tok', { fetch: f as never });
    expect((await c.status()).enabled).toBe(true);
    expect(await c.fetch()).toBeNull();
    await expect(c.store(wrapKeys(payload(), 'alice'))).rejects.toMatchObject({ status: 409, code: 'off' });
    expect(calls.map((x) => `${x.init.method} ${x.url}`)).toEqual([
      'GET https://c.example/index.php/apps/triangulair/api/v1/keys',
      'GET https://c.example/index.php/apps/triangulair/api/v1/keys/blob',
      'PUT https://c.example/index.php/apps/triangulair/api/v1/keys',
    ]);
    for (const x of calls) {
      expect(x.init.credentials).toBe('same-origin');
      expect((x.init.headers as Record<string, string>)['requesttoken']).toBe('tok');
    }
    expect(Object.keys(JSON.parse(String(calls[2]!.init.body))).sort()).toEqual(['blob', 'blobFormat', 'key', 'owner', 'rotation']);
  });
});

describe('opening a browser from the copy', () => {
  const SERVER = 'https://cloud.example';
  const LOCATION = `${SERVER}/public.php/dav/files/tok/`;
  const readOnly = (a: StorageAdapter): StorageAdapter => ({
    capabilities: { ...a.capabilities, readOnly: true },
    get: (p, o) => a.get(p, o),
    head: (p) => a.head(p),
    put: async (p) => {
      throw new ReadOnly(p);
    },
    delete: async (p) => {
      throw new ReadOnly(p);
    },
    list: (p) => a.list(p),
  });

  async function setup() {
    const c = createIdentity({ primary: true });
    const rot = rotateStoredSharingKey(c.record, c.secrets, { location: LOCATION }, { kind: 'primary' });
    const secrets = { ...c.secrets, sharingKey: rot.sealedForThisDevice };
    const storage = new MemoryAdapter();
    const master = masterIdentity(c.record, secrets, { kind: 'primary' });
    const book = ContactBook.empty(c.record.owner);
    book.setValue(VALUE_PROFILE, { name: 'Anna' }, { id: c.record.owner, secretKey: master.master.secretKey });
    await storage.put(VAULT_PATH, sealVault(book.records, rot.sharing.vaultDataKey));
    await storage.put(keyPath(c.record.owner), sealSharingKey(rot.sharing, identityFromPhrase(c.phrase)));
    const deps = {
      readAdapter: (loc: string) => {
        if (loc !== LOCATION) throw new Error('no server');
        return readOnly(storage);
      },
      writeAdapter: () => storage,
    };
    const config: NextcloudConfig = {
      version: '1',
      server: SERVER,
      web: `${SERVER}/index.php/apps/triangulair/web`,
      user: { uid: 'anna', displayName: 'Anna N.', folder: 'TrianguLair', davUrl: `${SERVER}/remote.php/dav/files/anna/TrianguLair/`, requestToken: 't' },
      share: { readUrl: LOCATION, shareUrl: `${SERVER}/s/tok`, expiration: null, problem: null },
      hosting: false,
    };
    const p: NcKeysPayload = { v: 1, owner: c.record.owner, primaryIdentity: secrets.primaryIdentity!, location: LOCATION, rotation: rot.cert.rotation, savedAt: 1 };
    return { c, rot, deps, config, p };
  }

  it('restores a new device of mine, not primary, writing to my Nextcloud folder with the session', async () => {
    const { c, deps, config, p } = await setup();
    const w = wrapKeys(p, 'anna');
    const j = await restoreFromServed({ ...w }, config, deps);
    expect(j.owner).toBe(c.record.owner);
    expect(j.profileName).toBe('Anna');
    expect(j.primaryIdentity).toBeNull();
    expect(j.deviceKeys.id).not.toBe(c.record.deviceId);
    expect(j.storage).toMatchObject({ kind: 'webdav', url: config.user!.davUrl, readUrl: LOCATION, password: '', nextcloud: { session: true } });
    const { record, secrets } = joinedIdentity(j, 5);
    expect(record.primary).toBe(false);
    expect(() => checkStoredIdentity(record, secrets)).not.toThrow();
    // Served to another account: does not open.
    await expect(restoreFromServed(w, { ...config, user: { ...config.user!, uid: 'bob' } }, deps)).rejects.toThrow('does not open');
  });

  it('without a location in the copy, uses the folder’s public link; another folder keeps no storage', async () => {
    const { deps, config, p } = await setup();
    const j = await restoreFromPayload({ primaryIdentity: p.primaryIdentity, location: null }, config, deps);
    expect(j.storage).toMatchObject({ readUrl: LOCATION });
    const other = await restoreFromPayload(p, { ...config, share: { ...config.share!, readUrl: `${SERVER}/public.php/dav/files/other/` } }, deps);
    expect(other.storage).toBeNull();
    await expect(restoreFromPayload({ primaryIdentity: p.primaryIdentity, location: null }, { ...config, share: null }, deps)).rejects.toThrow('no-location');
  });

  it('a passkey sign-in on the Nextcloud origin gets the session storage too; elsewhere what the vault gave', async () => {
    const { deps, config, p } = await setup();
    const vaultOnly = await restoreFromPayload(p, { ...config, user: null }, deps);
    expect(vaultOnly.storage).toBeNull();
    expect(withNextcloudSession(vaultOnly, config).storage).toMatchObject({ readUrl: LOCATION, nextcloud: { session: true } });
    expect(withNextcloudSession(vaultOnly, null)).toBe(vaultOnly);
  });
});
