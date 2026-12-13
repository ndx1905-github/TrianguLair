/**
 * The Nextcloud app's config for the screens (Nextcloud build only): loaded once at start, again
 * on demand (`reloadNextcloud`). It also keeps the session's CSRF token for WebDAV (session.ts).
 * Outside the Nextcloud build everything here is inert (`useNextcloud().urls === null`).
 */
import { useSyncExternalStore } from 'react';

import { fetchNextcloudConfig, type NextcloudConfig } from './config';
import { isEmbedded } from './embed';
import { currentNextcloudUrls, type NextcloudUrls } from './env';
import { setSessionToken } from './session';

export interface NextcloudState {
  urls: NextcloudUrls | null;
  status: 'off' | 'loading' | 'ready' | 'error';
  config: NextcloudConfig | null;
  /** Shown inside the Nextcloud page (under its header). */
  embedded: boolean;
  /** Why the folder could not be connected by itself (settings › Storage shows it). */
  problem: string | null;
}

let state: NextcloudState = { urls: null, status: 'off', config: null, embedded: false, problem: null };
const listeners = new Set<() => void>();
let started = false;

function set(next: Partial<NextcloudState>): void {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

async function freshToken(): Promise<string> {
  const urls = state.urls;
  if (!urls) return '';
  const c = await fetchNextcloudConfig(urls);
  set({ config: c, status: 'ready' });
  return c.user?.requestToken ?? '';
}

export function setNextcloudProblem(problem: string | null): void {
  set({ problem });
}

export async function reloadNextcloud(): Promise<NextcloudConfig | null> {
  const urls = state.urls;
  if (!urls) return null;
  try {
    const c = await fetchNextcloudConfig(urls);
    setSessionToken(c.user?.requestToken ?? '', freshToken);
    set({ config: c, status: 'ready' });
    return c;
  } catch (e) {
    console.warn('Could not read the Nextcloud app config', e);
    set({ status: 'error' });
    return null;
  }
}

function start(): void {
  if (started) return;
  started = true;
  const urls = currentNextcloudUrls();
  if (!urls) return;
  set({ urls, status: 'loading', embedded: isEmbedded() });
  void reloadNextcloud();
}

function subscribe(fn: () => void): () => void {
  start();
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function nextcloudState(): NextcloudState {
  start();
  return state;
}

export function useNextcloud(): NextcloudState {
  return useSyncExternalStore(subscribe, nextcloudState, nextcloudState);
}
