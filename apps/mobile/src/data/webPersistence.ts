/**
 * Web persistence of the sql.js database file in IndexedDB. Opening is
 * guarded: in a private window, with blocked site data or in a sandboxed
 * preview, IndexedDB may be missing or refuse to open, and the app then keeps
 * its data in memory for the session (and says so).
 *
 * Once IndexedDB is open, a failure is reported, never taken for an empty or
 * a saved database: `load` rejects when the saved file cannot be read (the
 * app shows an error with a retry instead of starting empty and overwriting
 * it), and `save` resolves only when the IndexedDB transaction has committed.
 */
import { isMemoryOnly } from '../session/memoryOnly';

const DB_NAME = 'triangulair';
const STORE = 'files';
const KEY = 'main.sqlite';

export class WebPersistenceError extends Error {}

function openIdb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      if (!idb) return resolve(null);
      const req = idb.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export interface WebFileStore {
  /** false when IndexedDB is unavailable (memory only). */
  persistent: boolean;
  /** The saved file, null when there is none; rejects when it cannot be read. */
  load(): Promise<Uint8Array | null>;
  /** Resolves true once the transaction has committed (false: memory only); rejects on failure. */
  save(bytes: Uint8Array): Promise<boolean>;
  /** Keeps a copy of a saved file that could not be opened, beside it (never overwritten). */
  keepUnreadable(bytes: Uint8Array): Promise<void>;
  /** Deletes the saved file (remote wipe). */
  remove(): Promise<void>;
}

export async function openWebFileStore(): Promise<WebFileStore> {
  // A memory-only session (public or shared computer): IndexedDB is not even opened.
  const db = isMemoryOnly() ? null : await openIdb();
  if (!db) {
    return { persistent: false, load: async () => null, save: async () => false, keepUnreadable: async () => {}, remove: async () => {} };
  }
  /** One request in its own transaction: settles when the transaction completes, not when the request succeeds. */
  const tx = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      try {
        const transaction = db.transaction(STORE, mode);
        const req = fn(transaction.objectStore(STORE));
        transaction.oncomplete = () => resolve(req.result);
        transaction.onabort = () => reject(transaction.error ?? req.error ?? new WebPersistenceError('IndexedDB transaction aborted'));
        transaction.onerror = () => reject(transaction.error ?? req.error ?? new WebPersistenceError('IndexedDB transaction failed'));
      } catch (error) {
        reject(error);
      }
    });
  return {
    persistent: true,
    async load() {
      const v = await tx<unknown>('readonly', (s) => s.get(KEY));
      if (v === undefined || v === null) return null;
      if (v instanceof Uint8Array) return v;
      if (v instanceof ArrayBuffer) return new Uint8Array(v);
      throw new WebPersistenceError('The saved database has an unexpected type; it was left untouched');
    },
    async save(bytes) {
      await tx('readwrite', (s) => s.put(bytes, KEY));
      return true;
    },
    async keepUnreadable(bytes) {
      await tx('readwrite', (s) => s.put(bytes, `${KEY}.unreadable-${Date.now()}`));
    },
    async remove() {
      await tx('readwrite', (s) => s.delete(KEY));
    },
  };
}
