/**
 * Runs while the app is open (mounted once, in the root layout):
 *
 * - the background translation of my comments (background.ts), only on a device where I turned it
 *   on in Settings › Translation and that has my Ollama server;
 * - the withdrawal of my proposals to friends that are no longer needed (accepted, stale, gone);
 * - the translation providers that depend on my account: my own Nextcloud's Ollama ("my server",
 *   myServer.ts) and a friend's own server for that friend's comments (ownerServer.ts).
 *
 * Its state ("N comments left") is read by the settings screen with `useBackgroundState`.
 */
import { saveIdFor, type SaveRecord } from '@triangulair/data';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { useMaybeData } from '../data/DataProvider';
import { useNextcloud } from '../nextcloud/state';
import { useStorage } from '../storage/StorageProvider';
import { useSync } from '../sync/SyncProvider';
import { useI18n } from '../i18n';
import { BackgroundTranslator, pendingTranslations, type BackgroundState } from './background';
import { ollamaConfig, ollamaTranslate } from './ollama';
import { backgroundSettings, backgroundTargets } from './settings';
import { ownerServerProvider } from './ownerServer';
import { commentAuthorProvider, registerTranslationProvider } from './providers';
import { proposalsToWithdraw } from './suggestions';
import { myServerProvider, myServerTarget, type MyServerTarget } from './myServer';

// ------------------------------------------------------------------ my server

let currentMyServer: MyServerTarget | null = null;
/** My own Nextcloud's Ollama (one instance: the settings screen tests and resets it). */
export const myServer = myServerProvider({ target: () => currentMyServer });

/** My server's address and credentials from my storage settings and the Nextcloud serving the app. */
export function useMyServerTarget(): MyServerTarget | null {
  const storage = useStorage();
  const nc = useNextcloud();
  const current = storage.state.current;
  const loggedIn = !!nc.config?.user;
  return useMemo(() => myServerTarget(current, { urls: nc.urls, loggedIn }), [current, nc.urls, loggedIn]);
}

// ------------------------------------------------------------------ settings changes and state

const settingsListeners = new Set<() => void>();
let settingsVersion = 0;
/** Call after changing a translation setting (the agent and the screens follow). */
export function translationSettingsChanged(): void {
  settingsVersion++;
  for (const l of settingsListeners) l();
}
export function useTranslationSettingsVersion(): number {
  return useSyncExternalStore(
    (l) => {
      settingsListeners.add(l);
      return () => settingsListeners.delete(l);
    },
    () => settingsVersion,
  );
}

let bgState: BackgroundState = { kind: 'off' };
const stateListeners = new Set<() => void>();
function setBgState(s: BackgroundState): void {
  bgState = s;
  for (const l of stateListeners) l();
}
export function useBackgroundState(): BackgroundState {
  return useSyncExternalStore(
    (l) => {
      stateListeners.add(l);
      return () => stateListeners.delete(l);
    },
    () => bgState,
  );
}

const online = () => typeof navigator === 'undefined' || (navigator as { onLine?: boolean }).onLine !== false;

/** My live saves with a comment. */
function mySaves(repo: NonNullable<ReturnType<typeof useMaybeData>>['repo']): SaveRecord[] {
  const ids = repo.db.all<{ id: string }>(`SELECT id FROM saves WHERE owner_id = ? AND deleted_at IS NULL AND comment <> '' ORDER BY updated_at DESC`, [repo.meId]);
  return ids.map((r) => repo.getSave(r.id)).filter((s): s is SaveRecord => !!s);
}

export function TranslationAgent() {
  const data = useMaybeData();
  const { locale } = useI18n();
  const settings = useTranslationSettingsVersion();
  const dataRef = useRef(data);
  dataRef.current = data;
  const worker = useRef<BackgroundTranslator | null>(null);
  const ready = !!data;
  const sync = useSync();
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const me = data?.repo.meId;

  // My own Nextcloud's Ollama: after the on-device translator (10), before my browser's Ollama (20).
  const target = useMyServerTarget();
  useEffect(() => {
    currentMyServer = target;
    myServer.reset();
    if (!target) return;
    const off = registerTranslationProvider(myServer, 15);
    // Comments already on screen look again.
    translationSettingsChanged();
    return () => {
      off();
      currentMyServer = null;
    };
  }, [target]);

  // A friend's own server (Nextcloud app), for the comments that friend wrote: after my own translators.
  useEffect(() => {
    if (!me) return;
    return registerTranslationProvider(commentAuthorProvider(ownerServerProvider({ me, shareOf: (o) => syncRef.current.controller()?.friendTranslate(o) ?? null })), 30);
  }, [me]);

  // Background translation of my comments.
  useEffect(() => {
    const s = backgroundSettings();
    const config = ollamaConfig();
    if (!ready || !s.on || !config) {
      setBgState({ kind: 'off' });
      return;
    }
    const targets = backgroundTargets(locale, s);
    const w = new BackgroundTranslator({
      pending: () => {
        const d = dataRef.current;
        return d ? pendingTranslations(mySaves(d.repo), targets) : [];
      },
      translate: (item, signal) => ollamaTranslate(config, item.text, item.source, item.lang, { signal }),
      save: (item, text) => {
        const d = dataRef.current;
        const cur = d?.repo.getMySaveForPlace(item.placeId);
        // The comment changed while it was being translated: dropped (it comes back with the new text).
        if (!d || !cur || cur.comment !== item.text) return;
        d.mutate((st) => st.updateSave(item.placeId, { commentTr: { [item.lang]: text.slice(0, 5000) }, commentTrAuto: { [item.lang]: item.src } }));
      },
      online,
      onState: setBgState,
    });
    worker.current = w;
    w.start();
    return () => {
      w.stop();
      worker.current = null;
    };
  }, [ready, settings, locale]);

  // A comment edited, or back online: look again.
  const version = data?.version;
  useEffect(() => {
    worker.current?.nudge();
  }, [version]);

  // My proposals that are no longer needed.
  useEffect(() => {
    if (!data) return;
    let entries: Record<string, string>;
    try {
      entries = data.store.trSuggestions();
    } catch {
      return;
    }
    if (!Object.keys(entries).length) return;
    const gone = proposalsToWithdraw(entries, (friend, place) => {
      if (!data.repo.getPerson(friend)) return null;
      const s = data.repo.getSave(saveIdFor(friend, place));
      return s ? { comment: s.commentVisibility !== 'private' ? s.comment : '', commentTr: s.commentTr ?? null } : undefined;
    });
    if (gone.length) data.mutate((st) => st.editTrSuggestions(Object.fromEntries(gone.map((k) => [k, null]))));
  }, [data?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
