import type { DataStore } from '@triangulair/data';

/** Web: are my latest changes saved in the browser? `failed`: the last save did not commit. */
export type Durability = 'clean' | 'pending' | 'failed';

export interface AppStore {
  store: DataStore;
  /** Where the data lives: expo-sqlite file (native), IndexedDB or memory only (web). */
  readonly persistence: 'sqlite' | 'indexeddb' | 'memory';
  /**
   * `sqlcipher`: encrypted with the `db-key` of the secret store (native); `unavailable`: a native build without
   * SQLCipher (unencrypted); `web-test`: the web test build, unencrypted (gap #7).
   */
  readonly encryption: 'sqlcipher' | 'unavailable' | 'web-test';
  /** Writes pending changes now (web; no-op on native). Rejects when they could not be saved. */
  flush(): Promise<void>;
  /** Web only: whether my latest changes are saved, and its listeners. */
  readonly durability?: Durability;
  subscribeDurability?(listener: () => void): () => void;
  /** Web only: saves everything again after a failed save. */
  retrySave?(): Promise<void>;
  /** Web only: the database file as it is in memory (download it when it cannot be saved). */
  exportSnapshot?(): Uint8Array;
  /** Remote wipe, after `DataStore.wipe()`: deletes the database file itself (and stops saving it). */
  erase(): Promise<void>;
}
