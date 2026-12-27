/**
 * Opens the local data store once and shares it with every screen. Reads go
 * straight to the repository (synchronous SQLite); every edit goes through
 * `mutate`, which bumps `version` so that derived data is recomputed.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ACCOUNT_MARKS_ROOT, ACCOUNT_PREFS_ROOT, type DataStore, type Repository } from '@triangulair/data';

import { DEMO_SEED, OSM_FIXTURES } from '../config';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { movedFrom } from '../devices/local';
import { purgeExpired } from '../trash/model';
import { DEMO_FRIEND, seedDemoData, seedExamples, seedStarterTags } from './demo';
import { EXAMPLES_WANTED_KEY, exampleOptions } from './examples';
import { getSetting, setSetting } from './deviceSettings';
import { bindAccountStore } from './accountSettings';
import { joinedAccount } from '../firstLaunch/emptyOffer';
import { openAppStore, type AppStore } from './openStore';
import type { Durability } from './openStore.types';

export interface DataState {
  store: DataStore;
  repo: Repository;
  /** Incremented after every change. */
  version: number;
  persistence: AppStore['persistence'];
  /** Is the local database encrypted (gap #7)? */
  encryption: AppStore['encryption'];
  /** Runs an edit and refreshes the screens. */
  mutate: <T>(fn: (store: DataStore) => T) => T;
  /** Redraws after changes made outside `mutate` (the sync engine: friends' cache, my other devices). */
  refresh: () => void;
  /** Deletes the database file (remote wipe, after `store.wipe()`). */
  erase: () => Promise<void>;
  /** Saves pending changes now (web: before the page reloads on a new version). Rejects when they could not be saved. */
  flush: () => Promise<void>;
  /** Web: are my latest changes saved in the browser (`failed`: the last save did not commit)? Always `clean` on the phones. */
  durability: Durability;
  /** Web, after a failed save: saves everything again now. */
  retrySave: () => Promise<void>;
  /** Web: the database file as it is in memory, to download it when it cannot be saved. */
  exportSnapshot: (() => Uint8Array) | null;
}

/** Listeners of my own edits (the sync scheduler publishes them, debounced). */
const editListeners = new Set<() => void>();
export function onLocalEdit(fn: () => void): () => void {
  editListeners.add(fn);
  return () => editListeners.delete(fn);
}

/**
 * Test builds only (seeded with the demo data): `triangulair:e2e.legacyAbsent` in localStorage, sample
 * place ids seeded as marked "Not on OpenStreetMap" by an earlier version (demo.ts `legacyAbsent`).
 */
function e2eLegacyAbsent(): string[] {
  try {
    return (globalThis.localStorage?.getItem('triangulair:e2e.legacyAbsent') ?? '').split(',').filter(Boolean);
  } catch {
    return [];
  }
}

function lastChunk(store: DataStore): number {
  try {
    return store.repo.db.get<{ n: number | null }>(`SELECT max(rowid) AS n FROM doc_chunks`)?.n ?? 0;
  } catch {
    return -1;
  }
}

type Status = { kind: 'loading' } | { kind: 'ready'; app: AppStore } | { kind: 'error'; error: unknown; retry: () => void };

const DataContext = createContext<DataState | null>(null);
const StatusContext = createContext<Status>({ kind: 'loading' });

export function DataProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [version, setVersion] = useState(0);
  const [openAttempt, setOpenAttempt] = useState(0);
  const tRef = useRef(t);
  tRef.current = t;
  const { state: identity, secrets } = useIdentity();
  const meId = identity.kind === 'ready' ? identity.record.owner : null;
  const profile = identity.kind === 'ready' ? identity.profile : null;

  // The store opens once my identity exists (first launch creates it), under its owner id.
  // The secret store holds the database key (native, gap #7): wait for it too.
  const hasSecrets = !!secrets;
  useEffect(() => {
    if (!meId || !hasSecrets) return;
    if (openAttempt > 0) setStatus({ kind: 'loading' });
    let cancelled = false;
    openAppStore(meId, movedFrom(), secrets)
      .then((app) => {
        if (cancelled) return;
        // First launch: the starter tags only (beta feedback: no sample places in real users' data).
        // Test builds keep the former seed, which the end-to-end tests rely on.
        // A device that joined an existing account takes its places from my storage: never seeded.
        const joined = joinedAccount(meId);
        const firstLaunch = getSetting('demo-seeded') !== '1' && !joined;
        if (firstLaunch) {
          try {
            if (DEMO_SEED) {
              seedDemoData(app.store, {
                tagName: (id) => tRef.current(`demoTag.${id}`),
                subTagName: (id) => tRef.current(`demoTag.${id}`),
                fixtures: OSM_FIXTURES,
                legacyAbsent: e2eLegacyAbsent(),
              });
            } else {
              seedStarterTags(app.store, (id) => tRef.current(`demoTag.${id}`));
            }
          } catch (e) {
            console.warn('Starter data could not be seeded', e);
          }
          setSetting('demo-seeded', '1');
        }
        try {
          // "Show me with examples" chosen before the store was open: local only (demo.ts).
          // Never into an account that joined (restored): its own places are on their way.
          if (getSetting(EXAMPLES_WANTED_KEY) === '1' && joined) setSetting(EXAMPLES_WANTED_KEY, 'done');
          else if (getSetting(EXAMPLES_WANTED_KEY) === '1') {
            seedExamples(app.store, exampleOptions(tRef.current));
            setSetting(EXAMPLES_WANTED_KEY, 'done');
          }
          // The example friend is marked as one (also for the 0.9.0-beta.1 seed, named "Léa").
          const friend = app.store.repo.getPerson(DEMO_FRIEND.id);
          const name = exampleOptions(tRef.current).friendName;
          if (friend && friend.displayName !== name) app.store.repo.upsertPerson({ id: DEMO_FRIEND.id, displayName: name });
        } catch (e) {
          console.warn('Example places could not be prepared', e);
        }
        // Items in the trash for more than 30 days leave for good (spec "Editing and deleting"; the launch pass
        // publishes the purge to my other devices).
        purgeExpired(app.store);
        // Star ratings are gone (0.9.0-beta.49): those of earlier versions leave my document (a synced key
        // deletion, so my other devices get it too; an older device writing one again is cleaned next time).
        try {
          app.store.dropRatings();
        } catch (e) {
          console.warn('Could not remove old ratings', e);
        }
        // Saves whose place cannot be read (no valid geometry): restored from their last known place,
        // else hidden (never deleted) and counted in Sync ("N unreadable places ignored").
        try {
          app.store.repairPlaces();
        } catch (e) {
          console.warn('Could not check for unreadable places', e);
        }
        // The first launch's data is saved at once, not after the usual short delay: a page reloaded
        // or closed meanwhile kept "demo-seeded" but lost what it was set for (seen as an empty map).
        if (firstLaunch) void app.flush().catch(() => {});
        setStatus({ kind: 'ready', app });
      })
      .catch((error: unknown) => {
        console.error('Could not open the local database', error);
        // The saved data could not be read (it is left untouched): retry, never start empty over it.
        if (!cancelled) setStatus({ kind: 'error', error, retry: () => setOpenAttempt((n) => n + 1) });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meId, hasSecrets, openAttempt]);

  const app = status.kind === 'ready' ? status.app : null;

  // Settings that follow my account (accountSettings.ts): read and written in my document from now
  // on (a one-time migration of this device's values first); my edits there are published like any.
  useEffect(() => {
    if (!app) return;
    const store = app.store;
    return bindAccountStore(store, {
      onWrite: () => {
        for (const l of editListeners) l();
      },
      observe: (fn) => {
        const doc = store.doc;
        const prefs = doc.getMap(ACCOUNT_PREFS_ROOT);
        const marks = doc.getMap(ACCOUNT_MARKS_ROOT);
        // Changes from my other devices only (a merge), not this device's writes.
        const remote = (_e: unknown, tr: { local: boolean }) => {
          if (tr.local) return;
          fn();
          setVersion((v) => v + 1);
        };
        prefs.observe(remote);
        marks.observe(remote);
        return () => {
          prefs.unobserve(remote);
          marks.unobserve(remote);
        };
      },
    });
  }, [app]);

  const [durability, setDurability] = useState<Durability>('clean');
  useEffect(() => {
    if (!app) return;
    const update = () => setDurability(app.durability ?? 'clean');
    update();
    return app.subscribeDurability?.(update);
  }, [app]);

  // My name and photo, as my friends will see them (people row of "me").
  useEffect(() => {
    if (!app || !profile) return;
    try {
      app.store.repo.upsertPerson({ id: app.store.meId, displayName: profile.name, avatar: profile.avatar, publicKey: app.store.meId });
      setVersion((v) => v + 1);
    } catch (e) {
      console.warn('Could not save the profile', e);
    }
  }, [app, profile?.name, profile?.avatar]);
  const mutate = useCallback(
    <T,>(fn: (store: DataStore) => T): T => {
      if (!app) throw new Error('data store not ready');
      const before = lastChunk(app.store);
      try {
        return fn(app.store);
      } finally {
        setVersion((v) => v + 1);
        // Only edits of my document (not OSM refreshes of the place cache) wait to be published.
        if (editListeners.size && lastChunk(app.store) !== before) for (const l of editListeners) l();
      }
    },
    [app],
  );
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  const value = useMemo<DataState | null>(
    () =>
      app
        ? {
            store: app.store,
            repo: app.store.repo,
            version,
            persistence: app.persistence,
            encryption: app.encryption,
            mutate,
            refresh,
            erase: () => app.erase(),
            flush: () => app.flush(),
            durability,
            retrySave: () => app.retrySave?.() ?? app.flush(),
            exportSnapshot: app.exportSnapshot ? () => app.exportSnapshot!() : null,
          }
        : null,
    [app, version, durability, mutate, refresh],
  );

  return (
    <StatusContext.Provider value={status}>
      <DataContext.Provider value={value}>{children}</DataContext.Provider>
    </StatusContext.Provider>
  );
}

export function useDataStatus(): Status {
  return useContext(StatusContext);
}

/** The data store; only call below a screen that checked `useDataStatus()`. */
export function useData(): DataState {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData() outside a ready DataProvider');
  return ctx;
}

export function useMaybeData(): DataState | null {
  return useContext(DataContext);
}
