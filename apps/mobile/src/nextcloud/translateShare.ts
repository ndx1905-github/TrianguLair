/**
 * The owner's side of "Share my Ollama with my friends" on the Nextcloud app
 * (nextcloud/lib/Controller/TranslateController.php): the state of the user's settings, a new
 * token (shown once: it goes to my vault, then to my friends' packs) and its revocation. With the
 * browser's Nextcloud session and its CSRF token (the web app served by this Nextcloud).
 */
import { checkTranslateShare, type TranslateShare } from '@triangulair/sync';
import type { FetchLike } from '@triangulair/storage';

import type { NextcloudUrls } from './env';
import { refreshSessionToken, sessionFetch, sessionToken } from './session';

export interface TranslateServerState {
  /** The administrator allows it. */
  allowed: boolean;
  /** The user turned it on, with an address and a model. */
  ready: boolean;
  /** A token is active on the server. */
  tokenSet: boolean;
  /** Something translates on my server (its Assistant, or my Ollama server set there). */
  sourceReady: boolean;
  /** My friends may use it (`tshare_enabled`), and their daily limit. */
  enabled: boolean;
  daily: number;
  /** The public endpoint friends call. */
  translateUrl: string;
}

const api = (f?: FetchLike): FetchLike => sessionFetch(sessionToken, refreshSessionToken, f);

async function json(res: Response, what: string): Promise<Record<string, unknown>> {
  if (!res.ok) throw new Error(`nextcloud ${what}: HTTP ${res.status}`);
  const v = (await res.json()) as unknown;
  if (!v || typeof v !== 'object') throw new Error(`nextcloud ${what}: not an object`);
  return v as Record<string, unknown>;
}

export function parseTranslateState(v: Record<string, unknown>): TranslateServerState {
  const s = (v['settings'] ?? {}) as Record<string, unknown>;
  return {
    allowed: s['allowed'] === true,
    // Sharing on, and something translates (this Nextcloud's own translation, or the Ollama server).
    ready: s['enabled'] === true && ('source' in s ? s['source'] === 'nextcloud' || s['source'] === 'ollama' : typeof s['url'] === 'string' && s['url'] !== '' && typeof s['model'] === 'string' && s['model'] !== ''),
    tokenSet: s['tokenSet'] === true,
    sourceReady: 'source' in s ? s['source'] === 'nextcloud' || s['source'] === 'ollama' : typeof s['url'] === 'string' && s['url'] !== '' && typeof s['model'] === 'string' && s['model'] !== '',
    enabled: s['enabled'] === true,
    daily: typeof s['daily'] === 'number' && Number.isFinite(s['daily']) && s['daily'] > 0 ? s['daily'] : 200,
    translateUrl: typeof v['translateUrl'] === 'string' ? v['translateUrl'] : '',
  };
}

const headers = { Accept: 'application/json' };

export async function fetchTranslateState(urls: NextcloudUrls, f?: FetchLike): Promise<TranslateServerState> {
  return parseTranslateState(await json(await api(f)(`${urls.api}/translate/settings`, { method: 'GET', headers, cache: 'no-store' }), 'translate settings'));
}

/** A new token (the previous one stops working at once), with the endpoint: what my packs carry. */
export async function rotateTranslateToken(urls: NextcloudUrls, f?: FetchLike): Promise<TranslateShare> {
  const v = await json(await api(f)(`${urls.api}/translate/token`, { method: 'POST', headers }), 'translate token');
  const share = checkTranslateShare({ url: v['url'], token: v['token'] });
  if (!share || new URL(share.url).origin !== new URL(urls.server).origin) throw new Error('nextcloud translate token: unexpected answer');
  return share;
}

/**
 * The Ollama server this browser calls directly (Settings › Translation), told to the Nextcloud that
 * serves the web app so that its Content Security Policy lets the page call it (`ollama_url`). Empty:
 * removed.
 */
export async function saveBrowserOllama(urls: NextcloudUrls, url: string, f?: FetchLike): Promise<void> {
  await json(await api(f)(`${urls.api}/settings`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ ollamaUrl: url }) }), 'settings');
}

/**
 * « My friends can use my translation to read my comments » and their daily limit: set from the
 * app only (Settings › Translation), through the existing settings API.
 */
export async function saveFriendsSharing(urls: NextcloudUrls, v: { enabled?: boolean; daily?: number }, f?: FetchLike): Promise<TranslateServerState> {
  const body = { ...(v.enabled !== undefined && { enabled: v.enabled }), ...(v.daily !== undefined && { daily: Math.max(1, Math.round(v.daily)) }) };
  return parseTranslateState(await json(await api(f)(`${urls.api}/translate/settings`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), 'translate settings'));
}

export async function revokeTranslateToken(urls: NextcloudUrls, f?: FetchLike): Promise<void> {
  await json(await api(f)(`${urls.api}/translate/token`, { method: 'DELETE', headers }), 'translate token');
}
