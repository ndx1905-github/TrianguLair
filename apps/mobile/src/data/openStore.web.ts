/**
 * Web (test build): SQLite through sql.js, the database file persisted to
 * IndexedDB after each write (debounced), memory only when unavailable. A
 * save that fails is reported (`durability`), retried at the next edit or on
 * demand, and the database can be downloaded meanwhile.
 */
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import { databaseOwner, DataStore, reassignOwner } from '@triangulair/data';

import { deviceActor, LOCAL_ME_ID, newId } from './identity';
import type { AppStore, Durability } from './openStore.types';
import { SqlJsDriver } from './sqljsDriver';
import { openWebFileStore } from './webPersistence';

const SAVE_DELAY_MS = 400;

/** The saved database belongs to another identity than the one on this device. */
export class ForeignDatabaseError extends Error {
  constructor() {
    super('the saved places belong to another identity');
  }
}

/** `movedFrom`: identities this device left (theft of the primary device): their database moves to `meId`. */
export async function openAppStore(meId: string, movedFrom: readonly string[] = [], _secrets?: unknown): Promise<AppStore> {
  const [SQL, files] = await Promise.all([initSqlJs(), openWebFileStore()]);
  // A saved file that cannot be read is not an empty install: fail (the app shows an error with a
  // retry) rather than start empty and overwrite it at the first save.
  const bytes = await files.load();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let driver: SqlJsDriver | null = null;
  let persistent = files.persistent;
  let erased = false;
  /** Edits made / edits saved: the database is saved when they differ. */
  let revision = 0;
  let savedRevision = 0;
  let commits: Promise<void> = Promise.resolve();
  let durability: Durability = 'clean';
  const listeners = new Set<() => void>();
  const setDurability = (next: Durability) => {
    if (durability === next) return;
    durability = next;
    for (const l of listeners) l();
  };

  /** Saves the current state, after any save under way; resolves once IndexedDB has committed it. */
  const save = (): Promise<void> => {
    timer = null;
    if (!driver || !persistent || erased || savedRevision === revision) return commits;
    const snapshot = driver.export();
    const saving = revision;
    commits = commits
      .catch(() => {})
      .then(async () => {
        if (erased) return;
        const ok = await files.save(snapshot);
        if (!ok) throw new Error('the database could not be saved in this browser');
        savedRevision = Math.max(savedRevision, saving);
        setDurability(savedRevision === revision ? 'clean' : 'pending');
      });
    commits.catch((error: unknown) => {
      console.error('Could not save the local database', error);
      setDurability('failed');
    });
    return commits;
  };
  const schedule = () => {
    revision++;
    if (!persistent || erased || timer) return;
    if (durability !== 'failed') setDurability('pending');
    timer = setTimeout(() => void save().catch(() => {}), SAVE_DELAY_MS);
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
    if (e instanceof ForeignDatabaseError || !bytes) throw e;
    // A corrupt or incompatible saved file must not brick the app: start empty, but keep a copy of
    // it first (beside it, in IndexedDB), so that starting empty never destroys the only copy.
    console.warn('Could not open the saved database, starting from an empty one', e);
    try {
      await files.keepUnreadable(bytes);
    } catch (keepError) {
      console.error('Could not keep a copy of the unreadable database: this session stays in memory', keepError);
      persistent = false;
    }
    store = open(null);
  }

  const flush = async () => {
    if (timer) clearTimeout(timer);
    await save();
  };
  /** After a failed save: saves everything again now. */
  const retrySave = async () => {
    if (!persistent || erased) return;
    revision++;
    setDurability('pending');
    await flush();
  };
  if (typeof window !== 'undefined') {
    // For end-to-end tests: everything written so far is in IndexedDB once it resolves (before a
    // reload; the save is debounced, and a save begun as the page unloads may not finish).
    (window as unknown as { __tlFlush?: () => Promise<void> }).__tlFlush = flush;
    const background = () => void flush().catch(() => {});
    window.addEventListener('pagehide', background);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') background();
    });
  }

  return {
    store,
    async erase() {
      erased = true;
      if (timer) clearTimeout(timer);
      timer = null;
      persistent = false;
      // A save under way must not write the database back after it is deleted.
      await commits.catch(() => {});
      await files.remove();
      setDurability('clean');
    },
    // The web test build is not encrypted (sql.js has no SQLCipher); the settings say so.
    encryption: 'web-test' as const,
    get persistence() {
      if (erased) return 'memory' as const;
      return persistent ? ('indexeddb' as const) : ('memory' as const);
    },
    get durability() {
      return durability;
    },
    subscribeDurability(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    flush,
    retrySave,
    exportSnapshot() {
      if (!driver) throw new Error('the database is closed');
      return driver.export();
    },
  };
}
