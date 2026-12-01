/**
 * Web persistence of the sql.js database file in IndexedDB. Every call is
 * guarded: in a private window, with blocked site data or in a sandboxed
 * preview, IndexedDB may be missing or throw, and the app then keeps its
 * data in memory for the session (and says so). A successful write means the
 * IndexedDB transaction completed, not merely that its request succeeded.
 */
const DB_NAME = 'triangulair';
const STORE = 'files';
const KEY = 'main.sqlite';

export class WebPersistenceError extends Error {}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      if (!idb) return reject(new WebPersistenceError('IndexedDB is unavailable'));
      const req = idb.open(DB_NAME, 1);
      let blocked = false;
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        if (blocked) req.result.close();
        else resolve(req.result);
      };
      req.onerror = () => reject(req.error ?? new WebPersistenceError('Could not open IndexedDB'));
      req.onblocked = () => {
        blocked = true;
        reject(new WebPersistenceError('IndexedDB open is blocked by another connection'));
      };
    } catch (error) {
      reject(error);
    }
  });
}

export interface WebFileStore {
  /** false when IndexedDB is unavailable (memory only). */
  persistent: boolean;
  load(): Promise<Uint8Array | null>;
  save(bytes: Uint8Array): Promise<boolean>;
  /** Deletes the saved file (remote wipe). */
  remove(): Promise<void>;
  close(): void;
}

export async function openWebFileStore(): Promise<WebFileStore> {
  const db = await openIdb();
  const tx = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      try {
        const transaction = db.transaction(STORE, mode);
        let result: T;
        let requestDone = false;
        const req = fn(transaction.objectStore(STORE));
        req.onsuccess = () => {
          result = req.result;
          requestDone = true;
        };
        req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
        transaction.oncomplete = () => {
          if (!requestDone) reject(new Error('IndexedDB transaction completed without a result'));
          else resolve(result!);
        };
        transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
        transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
      } catch (error) {
        reject(error);
      }
    });
  return {
    persistent: true,
    async load() {
      const v = await tx<unknown>('readonly', (s) => s.get(KEY));
      if (v === undefined) return null;
      if (v instanceof Uint8Array) return v;
      if (v instanceof ArrayBuffer) return new Uint8Array(v);
      throw new WebPersistenceError('The saved database has an unsupported value type; it was not changed');
    },
    async save(bytes) {
      await tx('readwrite', (s) => s.put(bytes, KEY));
      return true;
    },
    async remove() {
      await tx('readwrite', (s) => s.delete(KEY));
    },
    close() { db.close(); },
  };
}
