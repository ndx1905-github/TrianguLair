/**
 * Web secrets (TEST BUILD ONLY, spec "The web version is for testing, not
 * for publishing"). A browser has no equivalent of the phone's secure vault:
 *
 * - Values go to their own IndexedDB database, each encrypted with AES-GCM
 *   under a random **non-extractable** WebCrypto key stored next to them.
 *   This keeps raw key bytes out of IndexedDB exports, disk images and
 *   scripts that copy storage, but any script running on the page can still
 *   ask the browser to decrypt: it is not protection against XSS, a malicious
 *   extension or someone using this browser profile.
 * - Without WebCrypto (plain http on a LAN address), values are stored
 *   unencrypted (`web-plain`).
 * - Without IndexedDB (private window, blocked site data), they live in
 *   memory only and the identity is lost when the page closes.
 *
 * The app labels all three as test-only. A passcode-derived key was not
 * chosen: it would add a prompt to every page load of a build that must not
 * hold real secrets anyway.
 */
import type { SecretKey, SecretStore } from './secretStore.types';
import { currentBrowserWriterGeneration } from '../data/browserWriterDrain';
import { trackBrowserWriterOperation, type BrowserWriterPermit } from '../data/browserWriteFence';

const DB_NAME = 'triangulair-secrets';
const STORE = 'secrets';
const WRAP_KEY = '__wrap-key';
const pendingTransactions = new WeakMap<IDBDatabase, Set<Promise<unknown>>>();

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      if (!idb) return reject(new Error('IndexedDB is unavailable; browser identity was not opened'));
      const req = idb.open(DB_NAME, 1);
      let blocked = false;
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        if (blocked) req.result.close();
        else resolve(req.result);
      };
      req.onerror = () => reject(req.error ?? new Error('Could not open browser identity storage'));
      req.onblocked = () => {
        blocked = true;
        reject(new Error('Browser identity storage is blocked by another connection'));
      };
    } catch (error) {
      reject(error);
    }
  });
}

function request<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const pending = new Promise<T>((resolve, reject) => {
    try {
      const transaction = db.transaction(STORE, mode);
      const req = fn(transaction.objectStore(STORE));
      let result: T;
      let requestDone = false;
      req.onsuccess = () => {
        result = req.result as T;
        requestDone = true;
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
      transaction.oncomplete = () => requestDone ? resolve(result!) : reject(new Error('IndexedDB transaction completed without a result'));
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    } catch (e) {
      reject(e);
    }
  });
  let set = pendingTransactions.get(db);
  if (!set) pendingTransactions.set(db, (set = new Set()));
  set.add(pending);
  void pending.finally(() => set!.delete(pending)).catch(() => {});
  return pending;
}

async function closeAfterTransactions(db: IDBDatabase): Promise<void> {
  await Promise.all([...(pendingTransactions.get(db) ?? [])].map((p) => p.catch(() => {})));
  db.close();
}

async function wrapKey(db: IDBDatabase, subtle: SubtleCrypto): Promise<CryptoKey | null> {
  try {
    const existing = await request<unknown>(db, 'readonly', (s) => s.get(WRAP_KEY));
    if (existing !== undefined) {
      if (
        !existing || typeof existing !== 'object' || !('type' in existing) ||
        existing.type !== 'secret' || !('algorithm' in existing) ||
        !('name' in (existing.algorithm as object)) ||
        (existing.algorithm as { name: string }).name !== 'AES-GCM' ||
        !('usages' in existing) || !(existing.usages as string[]).includes('decrypt') ||
        !(existing.usages as string[]).includes('encrypt') || !('extractable' in existing) || existing.extractable !== false
      ) throw new Error('The browser identity wrapping key is unreadable; it was preserved');
      return existing as CryptoKey;
    }
    const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await request(db, 'readwrite', (s) => s.put(key, WRAP_KEY));
    return key;
  } catch {
    return null;
  }
}

interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  ct: ArrayBuffer;
}

export async function openSecretStore(): Promise<SecretStore> {
  const generation = currentBrowserWriterGeneration();
  const db = await openIdb();
  let closing = false;
  const ensureOpen = () => {
    if (closing) throw new Error('Browser identity session is closing');
  };
  const dispose = async () => {
    closing = true;
    await closeAfterTransactions(db);
  };
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  const key = subtle ? await wrapKey(db, subtle) : null;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  if (!subtle) {
    return {
      kind: 'web-plain',
      get: async (k) => {
        ensureOpen();
        const v = await request<unknown>(db, 'readonly', (s) => s.get(k));
        if (v === undefined) return null;
        if (typeof v !== 'string') throw new Error('The saved browser identity entry has an unsupported type; it was preserved');
        return v;
      },
      set: (k, v, permit?: BrowserWriterPermit) => trackBrowserWriterOperation(async () => {
        ensureOpen();
        await request(db, 'readwrite', (s) => s.put(v, k));
      }, { permit, generation }),
      remove: (k, permit?: BrowserWriterPermit) => trackBrowserWriterOperation(async () => {
        ensureOpen();
        await request(db, 'readwrite', (s) => s.delete(k));
      }, { permit, generation }),
      dispose,
    };
  }
  if (!key) {
    await closeAfterTransactions(db);
    throw new Error('Could not unlock browser identity storage; existing identity was not changed');
  }
  return {
    kind: 'web-wrapped',
    async get(k) {
      ensureOpen();
      const v = await request<unknown>(db, 'readonly', (s) => s.get(k));
      if (v === undefined) return null;
      if (!v || typeof v !== 'object' || !('iv' in v) || !('ct' in v) ||
        !(v.iv instanceof Uint8Array) || !(v.ct instanceof ArrayBuffer)) {
        throw new Error('The saved browser identity entry is unreadable; it was preserved');
      }
      const sealed = v as Sealed;
      // The key name is the associated data: a value cannot be moved to another entry.
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv, additionalData: enc.encode(k) }, key, sealed.ct);
      return dec.decode(plain);
    },
    async set(k, value, permit?: BrowserWriterPermit) {
      return trackBrowserWriterOperation(async () => {
        ensureOpen();
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(k) }, key, enc.encode(value));
        ensureOpen();
        await request(db, 'readwrite', (s) => s.put({ iv, ct } satisfies Sealed, k));
      }, { permit, generation });
    },
    async remove(k, permit?: BrowserWriterPermit) {
      return trackBrowserWriterOperation(async () => {
        ensureOpen();
        await request(db, 'readwrite', (s) => s.delete(k));
      }, { permit, generation });
    },
    dispose,
  };
}
