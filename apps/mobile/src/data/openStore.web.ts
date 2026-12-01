/**
 * Web (test build): SQLite through sql.js, the database file persisted to
 * IndexedDB after each write (debounced), memory only when unavailable.
 */
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import { databaseOwner, DataStore, reassignOwner } from '@triangulair/data';

import { deviceActor, LOCAL_ME_ID, newId } from './identity';
import type { AppStore } from './openStore.types';
import { SqlJsDriver } from './sqljsDriver';
import { openWebFileStore } from './webPersistence';

const SAVE_DELAY_MS = 400;
const PENDING_KEY = 'triangulair:browser-save-pending';

/** The saved database belongs to another identity than the one on this device. */
export class ForeignDatabaseError extends Error {
  constructor() {
    super('the saved places belong to another identity');
  }
}

/** `movedFrom`: identities this device left (theft of the primary device): their database moves to `meId`. */
export async function openAppStore(meId: string, movedFrom: readonly string[] = [], _secrets?: unknown): Promise<AppStore> {
  const fileStore = openWebFileStore();
  let SQL: Awaited<ReturnType<typeof initSqlJs>>;
  let files: Awaited<ReturnType<typeof openWebFileStore>>;
  try {
    [SQL, files] = await Promise.all([initSqlJs(), fileStore]);
  } catch (error) {
    (await fileStore.catch(() => null))?.close();
    throw error;
  }
  // A failed read is not an empty install: never let recovery boot overwrite
  // bytes that may still be recoverable.
  let bytes: Uint8Array | null;
  try {
    bytes = await files.load();
  } catch (error) {
    files.close();
    throw error;
  }
  const interrupted = (() => {
    try { return globalThis.localStorage?.getItem(PENDING_KEY) === '1'; } catch { return false; }
  })();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let driver: SqlJsDriver | null = null;
  let recoveryAcknowledged = !interrupted;
  let persistent = files.persistent && recoveryAcknowledged;
  let erased = false;
  let revision = 0;
  let committedRevision = 0;
  let commits = Promise.resolve();
  let durability: 'clean' | 'pending' | 'failed' = interrupted ? 'failed' : 'clean';
  const durabilityListeners = new Set<() => void>();
  const setDurability = (next: typeof durability) => {
    if (durability === next) return;
    durability = next;
    for (const listener of durabilityListeners) listener();
  };

  const save = () => {
    timer = null;
    if (!driver || !persistent || erased || committedRevision === revision) return commits;
    const snapshot = driver.export();
    const savingRevision = revision;
    commits = commits.catch(() => {}).then(async () => {
      if (erased) return;
      const ok = await files.save(snapshot);
      if (!ok) throw new Error('IndexedDB did not commit the database transaction');
      committedRevision = Math.max(committedRevision, savingRevision);
      if (recoveryAcknowledged && savingRevision === revision) {
        try { globalThis.localStorage?.removeItem(PENDING_KEY); } catch { /* diagnostic only */ }
      }
      setDurability(recoveryAcknowledged && committedRevision === revision ? 'clean' : 'pending');
    });
    commits = commits.catch((error: unknown) => {
      setDurability('failed');
      throw error;
    });
    return commits;
  };
  const schedule = () => {
    revision++;
    try { globalThis.localStorage?.setItem(PENDING_KEY, '1'); } catch { /* diagnostic only */ }
    if (!persistent || erased || timer) return;
    setDurability('pending');
    timer = setTimeout(() => {
      void (async () => {
        try { await save(); } catch (error) { console.error('Could not persist browser data', error); }
      })();
    }, SAVE_DELAY_MS);
  };

  const open = (data: Uint8Array | null) => {
    driver = new SqlJsDriver(data ? new SQL.Database(data) : new SQL.Database(), schedule);
    const owner = databaseOwner(driver);
    if (owner !== null && owner !== meId && owner !== LOCAL_ME_ID && !movedFrom.includes(owner)) {
      // Another identity's places (keys cleared but not the data): never overwrite them.
      persistent = false;
      throw new ForeignDatabaseError();
    }
    // Data created before the identity existed (placeholder owner) moves to it once.
    if (reassignOwner(driver, LOCAL_ME_ID, meId).migrated) schedule();
    for (const old of movedFrom) if (databaseOwner(driver) === old && reassignOwner(driver, old, meId).migrated) schedule();
    return DataStore.open({ driver, meId, actor: deviceActor(), newId });
  };

  let store: DataStore;
  try {
    store = open(bytes);
  } catch (e) {
    // Foreign, corrupt and incompatible snapshots all require an explicit
    // recovery path; silently opening empty can replace the only good copy.
    if (timer) clearTimeout(timer);
    timer = null;
    persistent = false;
    (driver as SqlJsDriver | null)?.close();
    driver = null;
    files.close();
    throw e;
  }

  const flush = async () => {
    if (timer) clearTimeout(timer);
    if (!persistent && !erased) throw new Error('Browser database is not durably writable; export or explicitly retry before leaving');
    await save();
  };
  const retryDurability = async () => {
    if (!files.persistent || erased) throw new Error('Persistent browser storage is unavailable');
    recoveryAcknowledged = true;
    persistent = true;
    revision++;
    setDurability('pending');
    try {
      await flush();
    } catch (error) {
      setDurability('failed');
      throw error;
    }
  };
  const onPageHide = () => { void flush().catch((e) => console.error('Could not persist browser data', e)); };
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide);
  }

  let disposal: Promise<void> | null = null;
  const dispose = () => {
    if (disposal) return disposal;
    disposal = (async () => {
      await flush();
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide);
      if (timer) clearTimeout(timer);
      timer = null;
      driver?.close();
      driver = null;
      files.close();
    })();
    return disposal.catch((error: unknown) => {
      disposal = null;
      throw error;
    });
  };
  return {
    store,
    async erase() {
      erased = true;
      if (timer) clearTimeout(timer);
      timer = null;
      persistent = false;
      await commits.catch(() => {});
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide);
      try {
        await files.remove();
      } catch (error) {
        setDurability('failed');
        throw error;
      }
      driver?.close();
      driver = null;
      files.close();
      try { globalThis.localStorage?.removeItem(PENDING_KEY); } catch { /* diagnostic only */ }
      setDurability('clean');
    },
    // The web test build is not encrypted (sql.js has no SQLCipher); the settings say so.
    encryption: 'web-test' as const,
    get persistence() {
      if (erased) return 'memory' as const;
      return persistent ? ('indexeddb' as const) : ('memory' as const);
    },
    get durability() { return durability; },
    subscribeDurability(listener) {
      durabilityListeners.add(listener);
      return () => durabilityListeners.delete(listener);
    },
    flush,
    retryDurability,
    exportSnapshot() {
      if (!driver) throw new Error('Database is closed');
      return driver.export();
    },
    dispose,
  };
}
