import type { DataStore } from '@triangulair/data';

export interface AppStore {
  store: DataStore;
  /** Where the data lives: expo-sqlite file (native), IndexedDB or memory only (web). */
  readonly persistence: 'sqlite' | 'indexeddb' | 'memory';
  /**
   * `sqlcipher`: encrypted with the `db-key` of the secret store (native); `unavailable`: a native build without
   * SQLCipher (unencrypted); `web-test`: the web test build, unencrypted (gap #7).
   */
  readonly encryption: 'sqlcipher' | 'unavailable' | 'web-test';
  /** Writes pending changes now (web; no-op on native). */
  flush(): Promise<void>;
  retryDurability?(): Promise<void>;
  exportSnapshot?(): Uint8Array;
  readonly durability?: 'clean' | 'pending' | 'failed';
  subscribeDurability?(listener: () => void): () => void;
  /** Remote wipe, after `DataStore.wipe()`: deletes the database file itself (and stops saving it). */
  erase(): Promise<void>;
  /** Stops browser lifecycle handlers and closes the in-memory database. */
  dispose?(): Promise<void>;
}
