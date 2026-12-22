/**
 * The storage access, first name and device entry in my vault (beforePublish): marked as written
 * only once signed into the vault and carried by a successful publication, written again when
 * missing from the vault, so that a restore (12 words, passkey) never comes back "local only".
 */
import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { identityFromPhrase, ready, sealSharingKey, toB64Url } from '@triangulair/crypto';
import { DataStore } from '@triangulair/data';
import { MemoryAdapter, StorageError, type StorageAdapter } from '@triangulair/storage';
import { SqliteStateStore, VAULT_PATH, keyPath, type SyncEngine } from '@triangulair/sync';

import { SqlJsDriver } from '../data/sqljsDriver';
import { VALUE_STORAGE, restoreWithPhrase } from '../devices/sessions';
import { createIdentity } from '../identity/create';
import { rotateStoredSharingKey } from '../storage/certify';
import type { StorageConfig } from '../storage/config';
import type { StorageAccess } from '../storage/interfaces';
import { SyncController } from './controller';
import { openSyncKeys } from './keys';

await ready();
const SQL = await initSqlJs();
const LOCATION = 'https://anna.example/tl/';
const config = { kind: 'webdav', flavor: 'generic', url: `${LOCATION}dav/`, username: 'u', password: 'p', readUrl: LOCATION, conditionalWrites: true } as StorageConfig;

/** My storage; `offline` makes every write of the vault fail. */
function flaky() {
  const mem = new MemoryAdapter();
  const s = { offline: false, mem, adapter: null as unknown as StorageAdapter };
  s.adapter = {
    capabilities: mem.capabilities,
    get: (p, o) => mem.get(p, o),
    head: (p) => mem.head(p),
    list: (p) => mem.list(p),
    delete: (p) => mem.delete(p),
    put: async (p, b, o) => {
      if (s.offline && p === VAULT_PATH) throw new StorageError('NETWORK', 'offline');
      return mem.put(p, b, o);
    },
  };
  return s;
}

/** A fresh identity whose storage is connected (rotation 1 certifies the read address); `make()` = an app start. */
function device() {
  const created = createIdentity({ primary: true });
  const rot = rotateStoredSharingKey(created.record, created.secrets, { location: LOCATION }, { kind: 'primary' });
  const storage = flaky();
  const driver = new SqlJsDriver(new SQL.Database());
  let n = 0;
  const store = DataStore.open({ driver, meId: created.record.owner, actor: '1'.padStart(32, '0'), newId: () => `id${++n}` });
  const state = new SqliteStateStore(driver);
  const access = {
    config: () => config,
    writeAdapter: () => storage.adapter,
    readAdapter: () => storage.adapter,
    readAddress: () => LOCATION,
    redirects: () => [],
    republishPending: () => false,
    markRepublished: async () => {},
  } as unknown as StorageAccess;
  const make = () =>
    new SyncController({
      store,
      state,
      loadKeys: async () => openSyncKeys(created.record, { deviceKeys: created.secrets.deviceKeys, sharingKey: rot.sealedForThisDevice, syncKeys: null }),
      saveKeys: async () => {},
      access,
      readAdapter: () => storage.adapter,
      wipe: { secrets: async () => {}, data: async () => {} },
      onData: () => {},
      onChange: () => {},
      author: () => 'Anna',
      device: () => ({ name: 'Laptop', added: 1, primary: true }),
      recoveryCopy: async (s) => toB64Url(sealSharingKey(s, identityFromPhrase(created.phrase))),
    });
  const restore = () => restoreWithPhrase(created.phrase, LOCATION, { readAdapter: () => storage.adapter, writeAdapter: () => storage.adapter });
  return { created, sharing: rot.sharing, storage, state, make, restore };
}

describe('vault values: written until a publication carries them', () => {
  it('a vault write lost on the first connection, then a restart: sent at the next pass; the restore finds the storage access', async () => {
    const d = device();
    const a = d.make();
    await a.publishNow(); // e.g. a share link made right after connecting: a vault without my values
    d.storage.offline = true;
    await a.refresh().catch(() => {}); // signs the values into the local copy, the vault write fails
    d.storage.offline = false;
    a.stop();
    const again = d.make(); // the app restarts: the engine's "vault changed" mark is gone
    await again.refresh();
    const j = await d.restore();
    expect(j.storage).toEqual(config);
    expect(j.profileName).toBe('Anna');
    expect(again.devices().map((x) => x.name)).toEqual(['Laptop']);
    expect(d.state.get('app:vault-unpublished')).toBeUndefined();
  });

  it('self-heal: storage access kept here but missing from the vault is written again', async () => {
    const d = device();
    const a = d.make();
    await a.refresh();
    expect((await d.restore()).storage).toEqual(config);
    a.stop();
    // The vault and my local copy of it lost the values (marked as written here all the same).
    d.state.delete('vault:records');
    for (const k of d.state.keys('own:')) d.state.delete(k);
    await d.storage.mem.delete(VAULT_PATH);
    const again = d.make();
    await again.refresh();
    const j = await d.restore();
    expect(j.storage).toEqual(config);
    expect(j.profileName).toBe('Anna');
    expect(again.devices().map((x) => x.name)).toEqual(['Laptop']);
  });

  it('a device restored from a vault without storage access fills it once its access is entered again', async () => {
    const d = device();
    // The first device's vault: listed, but no storage access in it (the bug's result).
    const a = d.make();
    await a.publishNow();
    a.stop();
    await d.storage.mem.put(keyPath(d.created.record.owner), sealSharingKey(d.sharing, identityFromPhrase(d.created.phrase)));
    expect((await d.restore()).storage).toBeNull();
    // The restored device: storage access typed again; its first pass writes it.
    const b = d.make();
    await b.refresh();
    expect((await d.restore()).storage).toEqual(config);
  });
});

describe('vault values: only marked once signed', () => {
  /** An engine whose device cannot sign yet (setValue does nothing), then can. */
  function fakeEngine() {
    const values = new Map<string, unknown>();
    const e = {
      canSign: false,
      touched: 0,
      owner: 'ed25519:' + 'A'.repeat(43),
      own: { device: { keys: { id: 'dev' }, cert: {} }, storage: new MemoryAdapter(), touchVault: () => void e.touched++, sharing: {} },
      devices: () => [],
      putDevice: () => {},
      contacts: () => [],
      value: (k: string) => (values.has(k) ? { value: values.get(k), at: 1, by: 'dev' } : undefined),
      setValue: (k: string, v: unknown) => {
        if (e.canSign) values.set(k, v);
      },
    };
    return e;
  }

  it('a value that could not be signed is not marked as written and is tried again', async () => {
    const d = device();
    const ctl = d.make() as unknown as { beforePublish(e: SyncEngine): Promise<void> };
    const e = fakeEngine();
    await ctl.beforePublish(e as unknown as SyncEngine);
    expect(e.value(VALUE_STORAGE)).toBeUndefined();
    expect(d.state.get<Record<string, string>>('app:vault-written')?.[VALUE_STORAGE]).toBeUndefined();
    expect(d.state.get('app:device-listed')).toBeUndefined();
    e.canSign = true;
    await ctl.beforePublish(e as unknown as SyncEngine);
    expect(e.value(VALUE_STORAGE)?.value).toEqual(config);
    expect(d.state.get<Record<string, string>>('app:vault-written')?.[VALUE_STORAGE]).toBeDefined();
    expect(d.state.get('app:vault-unpublished')).toBe(true);
    expect(e.touched).toBeGreaterThan(0);
  });
});
