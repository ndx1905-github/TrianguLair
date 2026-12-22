/**
 * Translations made for me as a reader, kept on this device only (never synced, never published):
 * one entry per (comment hash, target language). Web: IndexedDB; phones: the device's key-value
 * store (SQLite). A small in-memory map in front, at most `MAX_ENTRIES` entries kept (the oldest
 * are dropped). Erased with the other device data (remote wipe: `clearTranslationCache`).
 */
import { getSetting, removeSetting, setSetting } from '../data/deviceSettings';
import { commentHash } from './hash';
import { isMemoryOnly } from '../session/memoryOnly';

export const MAX_ENTRIES = 500;

export interface CacheBackend {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

export const cacheKey = (text: string, target: string): string => `${commentHash(text)}|${target}`;

interface Entry {
  t: string;
  /** Last use (ms). */
  at: number;
}

export class TranslationCache {
  private readonly mem = new Map<string, Entry>();
  constructor(private readonly backend: CacheBackend | null, private readonly max = MAX_ENTRIES, private readonly now: () => number = Date.now) {}

  async get(text: string, target: string): Promise<string | null> {
    const k = cacheKey(text, target);
    const m = this.mem.get(k);
    if (m) return m.t;
    try {
      const raw = await this.backend?.get(k);
      if (!raw) return null;
      const e = JSON.parse(raw) as Entry;
      if (typeof e?.t !== 'string') return null;
      this.mem.set(k, e);
      return e.t;
    } catch {
      return null;
    }
  }

  /** A cached translation known synchronously (already read in this session), or null. */
  peek(text: string, target: string): string | null {
    return this.mem.get(cacheKey(text, target))?.t ?? null;
  }

  async set(text: string, target: string, translation: string): Promise<void> {
    const k = cacheKey(text, target);
    const e: Entry = { t: translation, at: this.now() };
    this.mem.set(k, e);
    if (this.mem.size > this.max) this.mem.delete(this.mem.keys().next().value!);
    try {
      await this.backend?.set(k, JSON.stringify(e));
      const keys = (await this.backend?.keys()) ?? [];
      if (keys.length > this.max) {
        const dated = await Promise.all(keys.map(async (key) => ({ key, at: ((JSON.parse((await this.backend!.get(key)) ?? '{}') as Partial<Entry>).at ?? 0) })));
        dated.sort((a, b) => a.at - b.at);
        for (const d of dated.slice(0, keys.length - this.max)) await this.backend!.delete(d.key);
      }
    } catch {
      // Storage blocked or full: kept in memory for this session.
    }
  }

  async clear(): Promise<void> {
    this.mem.clear();
    try {
      await this.backend?.clear();
    } catch {
      // nothing kept
    }
  }
}

/** IndexedDB (web). Null when the browser has none (or blocks it). */
export function indexedDbBackend(name = 'triangulair-translations'): CacheBackend | null {
  // A memory-only session (public or shared computer): translations stay in memory.
  if (isMemoryOnly()) return null;
  const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!idb) return null;
  let dbp: Promise<IDBDatabase> | null = null;
  const db = () =>
    (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = idb.open(name, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('t');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  const run = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    db().then(
      (d) =>
        new Promise<T>((resolve, reject) => {
          const req = fn(d.transaction('t', mode).objectStore('t'));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        }),
    );
  return {
    get: async (k) => ((await run('readonly', (s) => s.get(k))) as string | undefined) ?? null,
    set: async (k, v) => void (await run('readwrite', (s) => s.put(v, k))),
    delete: async (k) => void (await run('readwrite', (s) => s.delete(k))),
    keys: async () => ((await run('readonly', (s) => s.getAllKeys())) as IDBValidKey[]).map(String),
    clear: async () => void (await run('readwrite', (s) => s.clear())),
  };
}

/** The device's key-value store (phones: expo-sqlite), with an index of the keys. */
export function kvBackend(prefix = 'trcache:'): CacheBackend {
  const INDEX = `${prefix}index`;
  const index = (): string[] => {
    try {
      const v: unknown = JSON.parse(getSetting(INDEX) ?? '[]');
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };
  return {
    get: async (k) => getSetting(prefix + k),
    set: async (k, v) => {
      setSetting(prefix + k, v);
      const i = index();
      if (!i.includes(k)) setSetting(INDEX, JSON.stringify([...i, k]));
    },
    delete: async (k) => {
      removeSetting(prefix + k);
      setSetting(INDEX, JSON.stringify(index().filter((x) => x !== k)));
    },
    keys: async () => index(),
    clear: async () => {
      for (const k of index()) removeSetting(prefix + k);
      removeSetting(INDEX);
    },
  };
}

let shared: TranslationCache | null = null;
/** This device's cache. */
export function translationCache(): TranslationCache {
  return (shared ??= new TranslationCache(indexedDbBackend() ?? kvBackend()));
}

/** Remote wipe and "delete everything": the cached translations go too. */
export async function clearTranslationCache(): Promise<void> {
  await translationCache().clear();
}
