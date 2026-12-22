/**
 * The memory-only session of a public or shared computer: nothing written to the browser's
 * storage (secret store, database file, settings, translation cache), and the inactivity lock.
 */
import { describe, expect, it, vi } from 'vitest';

import { AUTO_LOCK_MS, createAutoLock, isMemoryOnly, startMemoryOnly } from './memoryOnly';

describe('inactivity lock', () => {
  it('locks once after the delay without activity; activity pushes it back', () => {
    let t = 0;
    const onLock = vi.fn();
    const lock = createAutoLock({ timeoutMs: AUTO_LOCK_MS, now: () => t, onLock });
    expect(AUTO_LOCK_MS).toBe(10 * 60_000);
    t = AUTO_LOCK_MS - 1;
    expect(lock.check()).toBe(false);
    lock.touch();
    t += AUTO_LOCK_MS - 1;
    expect(lock.check()).toBe(false);
    expect(lock.remaining()).toBe(1);
    t += 1;
    expect(lock.check()).toBe(true);
    expect(lock.check()).toBe(true);
    lock.touch();
    expect(lock.locked).toBe(true);
    expect(onLock).toHaveBeenCalledTimes(1);
  });
});

describe('memory-only stores', () => {
  it('writes nothing to localStorage or IndexedDB', async () => {
    const ls = new Map<string, string>();
    const localStorage = {
      getItem: (k: string) => ls.get(k) ?? null,
      setItem: (k: string, v: string) => void ls.set(k, v),
      removeItem: (k: string) => void ls.delete(k),
      key: (i: number) => [...ls.keys()][i] ?? null,
      get length() {
        return ls.size;
      },
    };
    const opened: string[] = [];
    const indexedDB = { open: (name: string) => (opened.push(name), { onsuccess: null, onerror: null }) };
    vi.stubGlobal('localStorage', localStorage);
    vi.stubGlobal('indexedDB', indexedDB);
    ls.set('triangulair:profile', '{"name":"Someone else"}');
    try {
      expect(isMemoryOnly()).toBe(false);
      startMemoryOnly();
      expect(isMemoryOnly()).toBe(true);

      const settings = await import('../data/deviceSettings');
      // A value left by a normal session of this browser is not read either.
      expect(settings.getSetting('profile')).toBeNull();
      settings.setSetting('profile', '{"name":"Me"}');
      expect(settings.getSetting('profile')).toBe('{"name":"Me"}');
      settings.clearSettings();
      expect(settings.getSetting('profile')).toBeNull();
      expect([...ls.keys()]).toEqual(['triangulair:profile']);

      const { openSecretStore } = await import('../identity/secretStore.web');
      const a = await openSecretStore();
      const b = await openSecretStore();
      expect(a.kind).toBe('memory');
      await a.set('identity', 'x');
      // One store for the whole page (the unlock screen writes, the identity reads).
      expect(await b.get('identity')).toBe('x');

      const { openWebFileStore } = await import('../data/webPersistence');
      const files = await openWebFileStore();
      expect(files.persistent).toBe(false);
      expect(await files.save(new Uint8Array([1]))).toBe(false);

      const { indexedDbBackend } = await import('../translation/cache');
      expect(indexedDbBackend()).toBeNull();

      expect(opened).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
