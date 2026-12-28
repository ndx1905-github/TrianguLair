/**
 * "My server": my own Nextcloud translates the comments I read (docs/nextcloud-app.md
 * "Translations"): with its own translation when its administrator set one up (Assistant: Task
 * Processing or a translation provider), else with the Ollama server I set in Nextcloud › Settings ›
 * TrianguLair, which my Nextcloud calls for me. So it works on any of my devices, from anywhere,
 * even when Ollama itself is only on my private network (loopback, LAN, Tailscale or Headscale) or
 * speaks plain http (no mixed content).
 *
 * Where: the TrianguLair app of my storage's Nextcloud (`<server>/index.php/apps/triangulair/api/
 * v1/translate/mine`), logged in as me with my storage's app password (Basic, no cookies), or with
 * the browser's Nextcloud session and its CSRF token when the web app is served by that Nextcloud.
 * No friend token. The server has its own daily limit for me (separate from my friends' quota) and
 * the same length limit.
 *
 * Scope `'mine'` (providers.ts): any comment I read. Order: after the on-device translator, before
 * the Ollama server my browser calls directly (Settings › Translation › Advanced).
 */
import type { FetchLike } from '@triangulair/storage';

import { base64Utf8 } from '../nextcloud/config';
import type { NextcloudUrls } from '../nextcloud/env';
import { refreshSessionToken, sessionFetch, sessionToken } from '../nextcloud/session';
import type { StorageConfig } from '../storage/config';
import { nextcloudShape } from '../storage/nextcloudDetect';
import { probe as probeNoCors } from '../devices/reach';
import { detailOf, OWNER_SERVER_TIMEOUT_MS, OwnerServerError, problemOf, type OwnerServerProblem } from './ownerServer';
import type { TranslationProvider, TranslationRequest } from './providers';
import { sameLanguage } from './languages';

const ROUTE = '/index.php/apps/triangulair/api/v1/translate/mine';

/** How to reach my server's route. */
export interface MyServerTarget {
  url: string;
  fetch: FetchLike;
  headers: Record<string, string>;
  /** Identifies the account and the way in (a cache key, no secret). */
  key: string;
  /** The server's host and the login name (what the app says when it fails), no secret. */
  host?: string;
  user?: string;
  /** After a failure without an answer: whether the server answers at all from this site (`mode: 'no-cors'`). */
  probe?: () => Promise<'cors' | 'unreachable'>;
}

/** What my server says (`GET …/translate/mine`). */
export interface MyServerState {
  allowed: boolean;
  /** Something translates: this Nextcloud's own translation, or my Ollama server. */
  ready: boolean;
  /** `nextcloud` (its Assistant) or `ollama` (my Ollama server), when ready. */
  source: 'nextcloud' | 'ollama' | null;
  /** The provider's name (Assistant) or "Ollama". */
  provider: string;
  /** The Ollama model (source `ollama`). */
  model: string;
  daily: number;
  maxChars: number;
  usedToday: number;
}

/**
 * My server, or null: my storage when it is a Nextcloud with an app password (by its flavor, or by
 * its address for settings made with the « WebDAV » form: the server is the part before
 * `/remote.php/…`, whatever the folder, and the login name and app password are the storage's),
 * else the Nextcloud that serves this web app when I am logged in to it (or my storage writes with
 * its session).
 */
export function myServerTarget(storage: StorageConfig | null, nc: { urls: NextcloudUrls | null; loggedIn: boolean }, base?: FetchLike): MyServerTarget | null {
  const f: FetchLike = base ?? ((i, init) => globalThis.fetch(i, init));
  const headers = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  const session = storage?.kind === 'webdav' && storage.nextcloud?.session === true;
  const named = storage?.kind === 'webdav' && storage.flavor === 'nextcloud' && storage.nextcloud?.server ? storage.nextcloud.server : null;
  const shape = storage?.kind === 'webdav' && !named ? nextcloudShape(storage.url) : null;
  if (storage && storage.kind === 'webdav' && !session && storage.password && storage.username && (named || shape)) {
    const server = (named ?? shape!.server).replace(/\/+$/, '');
    const url = `${server}${ROUTE}`;
    return {
      url,
      fetch: (i, init) => f(i, { ...init, credentials: 'omit' }),
      headers: { ...headers, Authorization: `Basic ${base64Utf8(`${storage.username}:${storage.password}`)}` },
      key: `basic|${server}|${storage.username}`,
      host: hostOf(server),
      user: storage.username,
      probe: () => probeNoCors(url, f),
    };
  }
  if (nc.urls && nc.loggedIn) {
    const url = `${nc.urls.server}${ROUTE}`;
    return { url, fetch: sessionFetch(sessionToken, refreshSessionToken, f), headers, key: `session|${nc.urls.server}`, host: hostOf(nc.urls.server), probe: () => probeNoCors(url, f) };
  }
  return null;
}

const hostOf = (u: string): string => {
  try {
    return new URL(u).host;
  } catch {
    return u.slice(0, 80);
  }
};

/** A failure without any answer: `cors` when the server answers but does not let this site read it, else `network`. */
async function noAnswer(t: MyServerTarget, problem: 'unreachable' | 'timeout'): Promise<OwnerServerError> {
  if (problem === 'timeout' || !t.probe) return new OwnerServerError(problem);
  const r = await t.probe().catch(() => 'unreachable' as const);
  return new OwnerServerError('unreachable', undefined, { reach: r === 'cors' ? 'cors' : 'network' });
}

export function parseMyServerState(v: unknown): MyServerState | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : d);
  const str = (x: unknown) => (typeof x === 'string' ? x.slice(0, 200) : '');
  // A server before the Assistant source said only `ready` with a model: its Ollama.
  const source = o['source'] === 'nextcloud' || o['source'] === 'ollama' ? o['source'] : o['source'] === undefined && o['ready'] === true && str(o['model']) ? 'ollama' : null;
  return {
    allowed: o['allowed'] === true,
    ready: o['ready'] === true && source !== null,
    source: o['ready'] === true ? source : null,
    provider: str(o['provider']),
    model: typeof o['model'] === 'string' ? o['model'].slice(0, 200) : '',
    daily: n(o['daily'], 0),
    maxChars: n(o['maxChars'], 2000),
    usedToday: n(o['usedToday'], 0),
  };
}

/** My server's state; throws OwnerServerError (`unauthorized` when it does not know me, …). */
export async function fetchMyServerState(t: MyServerTarget): Promise<MyServerState> {
  let res: Response;
  try {
    res = await t.fetch(t.url, { method: 'GET', headers: t.headers, cache: 'no-store' });
  } catch {
    throw await noAnswer(t, 'unreachable');
  }
  if (!res.ok) throw new OwnerServerError(problemOf(res.status), res.status, await detailOf(res));
  let s: MyServerState | null = null;
  try {
    s = parseMyServerState(await res.json());
  } catch {
    // Not JSON (a proxy's page).
  }
  if (!s) throw new OwnerServerError('http', res.status);
  return s;
}

/** My server's translation of `text`; throws OwnerServerError. */
export async function myServerTranslate(
  t: MyServerTarget,
  text: string,
  target: string,
  source?: string | null,
  opts: { signal?: AbortSignal; timeoutMs?: number; test?: boolean; onDetected?: (lang: string) => void } = {},
): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? OWNER_SERVER_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort);
  let res: Response;
  try {
    res = await t.fetch(t.url, {
      method: 'POST',
      headers: { ...t.headers, 'Content-Type': 'application/json' },
      // No source: my server detects it (Task Processing `detect_language`; Ollama answers the code too, `lang`).
      body: JSON.stringify({ text, target, ...(source ? { source } : { detect: true }), ...(opts.test && { test: true }) }),
      cache: 'no-store',
      signal: ctrl.signal,
    });
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    throw await noAnswer(t, ctrl.signal.aborted ? 'timeout' : 'unreachable');
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
  if (!res.ok) throw new OwnerServerError(problemOf(res.status), res.status, await detailOf(res));
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new OwnerServerError('http', res.status);
  }
  const out = body && typeof body === 'object' && typeof (body as { text?: unknown }).text === 'string' ? (body as { text: string }).text.trim() : '';
  if (!out) throw new OwnerServerError('empty');
  const lang = (body as { lang?: unknown }).lang;
  if (!source && typeof lang === 'string' && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(lang)) opts.onDetected?.(lang);
  return out.slice(0, 20_000);
}

/**
 * The settings' « Test »: my server tries its Nextcloud's translation again and gives Ollama up to
 * 120 s (a model's first load), so the app waits a little longer.
 */
export const MY_SERVER_TEST_TIMEOUT_MS = 130_000;

/**
 * What to say about my server's failure: the reason its route gave (no source, Ollama unreachable
 * at the address as my server sees it, model not found, timeout, HTTP n), else the general text of
 * the problem. `key` is an i18n key, `params` its values.
 */
export function myServerErrorText(e: unknown, t?: Pick<MyServerTarget, 'host' | 'user'> | null): { key: string; params?: Record<string, string> } {
  if (!(e instanceof OwnerServerError)) return { key: 'translation.myServer.unreachable' };
  const d = e.detail ?? {};
  const url = d.url ?? '';
  const host = t?.host ?? '';
  // No answer from this site: blocked by the browser (CORS: the server is there), or nothing gets through.
  if (e.problem === 'unreachable' && d.reach && host) return { key: d.reach === 'cors' ? 'translation.myServer.cors' : 'translation.myServer.network', params: { host } };
  if (e.problem === 'unauthorized' && host) return t?.user ? { key: 'translation.myServer.unauthorizedUser', params: { host, user: t.user } } : { key: 'translation.myServer.unauthorizedAt', params: { host } };
  switch (d.code) {
    case 'notConfigured':
      return { key: 'translation.myServer.notConfigured' };
    case 'nextcloudFailed':
      return { key: 'translation.myServer.nextcloudFailed', params: { error: d.nextcloudError ?? d.message ?? '' } };
    case 'unreachable':
      if (url) return { key: 'translation.myServer.ollamaUnreachable', params: { url } };
      break;
    case 'timeout':
      if (url) return { key: 'translation.myServer.ollamaTimeout', params: { url } };
      break;
    case 'modelNotFound':
      return { key: 'translation.myServer.modelNotFound', params: { url, model: d.model ?? '' } };
    case 'noModel':
      return { key: 'translation.myServer.noModel', params: { url } };
    case 'ollama':
      return { key: 'translation.myServer.ollamaHttp', params: { url, status: String(d.status ?? '') } };
    case 'addressNotAllowed':
      return { key: 'translation.myServer.addressNotAllowed', params: { url } };
    case 'empty':
      if (url) return { key: 'translation.myServer.ollamaEmpty', params: { url } };
      break;
    case 'languageNotOffered':
      return { key: 'translation.myServer.languageNotOffered' };
  }
  if (e.problem === 'http') {
    const status = String(e.status ?? '');
    return d.message ? { key: 'translation.myServer.httpMessage', params: { status, message: d.message } } : { key: 'translation.myServer.httpStatus', params: { status } };
  }
  return { key: `translation.myServer.${e.problem}` };
}

export const MY_SERVER_STATE_TTL_MS = 10 * 60_000;
export const MY_SERVER_RETRY_MS = 2 * 60_000;

/** The start of the next UTC day (the server counts its daily limit by UTC day). */
const nextUtcDay = (now: number) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};

export interface MyServerDeps {
  target: () => MyServerTarget | null;
  now?: () => number;
}

export interface MyServerProvider extends TranslationProvider {
  /** Forget what the server said (after a settings change, the test button). */
  reset(): void;
  /** What the server said last: 'unknown' before it answered, else whether it translates. */
  status(): 'unknown' | 'ready' | 'not-ready';
  /** Its daily limit and use today, when known (the background queue stops at 80%). */
  quota(): { daily: number; usedToday: number } | null;
  /** The longest text it takes, when known. */
  maxChars(): number | null;
  /** Asks the server for its state now (cached), for the background queue. */
  refresh(): Promise<void>;
}

/**
 * The provider: asks my server for its state once in a while (cached), steps aside for the rest of
 * the UTC day once its daily limit is reached, and for a few minutes when it cannot translate (the
 * next provider, my browser's own Ollama, is then used).
 */
export function myServerProvider(d: MyServerDeps): MyServerProvider {
  const now = d.now ?? (() => Date.now());
  let cache: { key: string; state: MyServerState | null; until: number } | null = null;
  let pausedUntil = 0;
  let limitUntil = 0;
  let loading: Promise<MyServerState | null> | null = null;

  const state = async (t: MyServerTarget): Promise<MyServerState | null> => {
    if (cache && cache.key === t.key && cache.until > now()) return cache.state;
    if (loading) return loading;
    loading = fetchMyServerState(t).then(
      (s) => ((cache = { key: t.key, state: s, until: now() + MY_SERVER_STATE_TTL_MS }), s),
      () => ((cache = { key: t.key, state: null, until: now() + MY_SERVER_RETRY_MS }), null),
    );
    try {
      return await loading;
    } finally {
      loading = null;
    }
  };

  return {
    id: 'my-server',
    scope: 'mine',
    reset() {
      cache = null;
      pausedUntil = 0;
      limitUntil = 0;
    },
    status() {
      const t = d.target();
      if (!t || !cache || cache.key !== t.key) return 'unknown';
      return cache.state && cache.state.allowed && cache.state.ready ? 'ready' : cache.state ? 'not-ready' : 'unknown';
    },
    quota() {
      const s = cache?.state;
      if (limitUntil > now() && s) return { daily: s.daily, usedToday: Math.max(s.usedToday, s.daily) };
      return s ? { daily: s.daily, usedToday: s.usedToday } : null;
    },
    maxChars() {
      return cache?.state ? cache.state.maxChars : null;
    },
    async refresh() {
      const t = d.target();
      if (t) await state(t);
    },
    async canTranslate(req: TranslationRequest) {
      const t = d.target();
      if (!t || !req.text.trim() || sameLanguage(req.source, req.target) || pausedUntil > now()) return false;
      const s = await state(t);
      return !!s && s.allowed && s.ready && req.text.length <= s.maxChars && s.usedToday < s.daily;
    },
    async translate(req: TranslationRequest) {
      const t = d.target();
      if (!t) throw new OwnerServerError('unauthorized');
      try {
        const out = await myServerTranslate(t, req.text, req.target, req.source, { ...(req.signal && { signal: req.signal }), ...(req.onDetected && { onDetected: req.onDetected }) });
        if (cache?.state) cache.state = { ...cache.state, usedToday: cache.state.usedToday + 1 };
        return out;
      } catch (e) {
        if (e instanceof OwnerServerError) {
          if (e.problem === 'limit') pausedUntil = limitUntil = nextUtcDay(now());
          else if (e.problem === 'unavailable' || e.problem === 'timeout' || e.problem === 'unreachable') pausedUntil = now() + MY_SERVER_RETRY_MS;
          // Not configured any more, disabled, logged out: ask the server again next time.
          if (e.problem === 'unauthorized' || e.problem === 'off' || e.status === 503) cache = null;
        }
        throw e;
      }
    },
  };
}

/** What Settings › Translation knows about my Nextcloud's translation. */
export type MyServerView = { kind: 'checking' } | { kind: 'state'; s: MyServerState } | { kind: 'error'; problem: OwnerServerProblem; error?: unknown } | null;
