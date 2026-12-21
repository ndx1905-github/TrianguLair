/**
 * What the Nextcloud app tells the web app (`GET <api>/config`, nextcloud/lib/Controller/ApiController.php):
 * who is logged in, their TrianguLair folder and its WebDAV address, and the state of the folder's
 * public link (the read address friends use). Asked with the browser's Nextcloud session (the page
 * inside Nextcloud) or with a phone's app password (Basic auth). Parsed defensively: nothing from
 * the answer is trusted beyond its shape, and every address must be on the same server.
 */
import type { FetchLike } from '@triangulair/storage';

import type { NextcloudUrls } from './env';

/** Why the folder has no usable public link (the app's settings explain each). */
export type ShareProblem =
  | 'linksDisabled' // the administrator does not allow public links
  | 'passwordEnforced' // links must have a password: friends' apps cannot read through it
  | 'publicDavMissing' // Nextcloud before 29: no public WebDAV endpoint to read the link anonymously
  | 'failed';

export interface NextcloudShare {
  /** Public WebDAV folder of the link (`…/public.php/dav/files/<token>/`), null when there is none. */
  readUrl: string | null;
  /** The link as Nextcloud shows it (`…/s/<token>`). */
  shareUrl: string | null;
  /** Expiry date the server set (an enforced default): friends lose access then. */
  expiration: string | null;
  problem: ShareProblem | null;
}

export interface NextcloudUser {
  /** Account id (the WebDAV path), not always the login name. */
  uid: string;
  displayName: string;
  /** The TrianguLair folder, relative to the user's files ("TrianguLair"). */
  folder: string;
  /** WebDAV address of that folder, ending with "/". */
  davUrl: string;
  /** CSRF token of this browser session (sent as `requesttoken`); "" with an app password. */
  requestToken: string;
}

export interface NextcloudConfig {
  /** Version of the Nextcloud app. */
  version: string;
  server: string;
  web: string;
  /** Null: nobody is logged in (a phone before Login Flow). */
  user: NextcloudUser | null;
  share: NextcloudShare | null;
  /** The administrator allows this user to host guests (src/hosted). */
  hosting: boolean;
}

const SHARE_PROBLEMS: readonly ShareProblem[] = ['linksDisabled', 'passwordEnforced', 'publicDavMissing', 'failed'];

function str(o: Record<string, unknown>, k: string, required = true): string {
  const v = o[k];
  if (typeof v === 'string') return v;
  if (!required && (v === null || v === undefined)) return '';
  throw new Error(`nextcloud config: ${k}`);
}

/** An https (or local http) address on `server`'s origin, or throws. */
function sameServer(url: string, server: string, what: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`nextcloud config: ${what}`);
  }
  if (u.origin !== new URL(server).origin || u.username || u.password || u.search || u.hash) throw new Error(`nextcloud config: ${what} on another server`);
  return u.href;
}

export function parseShare(v: unknown, server: string): NextcloudShare | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object') throw new Error('nextcloud config: share');
  const o = v as Record<string, unknown>;
  const readUrl = str(o, 'readUrl', false);
  const shareUrl = str(o, 'shareUrl', false);
  const expiration = str(o, 'expiration', false);
  const problem = o['problem'];
  return {
    readUrl: readUrl ? sameServer(readUrl.endsWith('/') ? readUrl : `${readUrl}/`, server, 'readUrl') : null,
    shareUrl: shareUrl ? sameServer(shareUrl, server, 'shareUrl') : null,
    expiration: expiration || null,
    problem: typeof problem === 'string' && (SHARE_PROBLEMS as readonly string[]).includes(problem) ? (problem as ShareProblem) : problem ? 'failed' : null,
  };
}

/** The `config` answer, checked against the addresses this page derived itself (`urls`). */
export function parseNextcloudConfig(v: unknown, urls: NextcloudUrls): NextcloudConfig {
  if (!v || typeof v !== 'object') throw new Error('nextcloud config: not an object');
  const o = v as Record<string, unknown>;
  if (o['app'] !== 'triangulair') throw new Error('nextcloud config: not the TrianguLair app');
  const u = o['user'];
  let user: NextcloudUser | null = null;
  if (u !== null && u !== undefined) {
    if (typeof u !== 'object') throw new Error('nextcloud config: user');
    const r = u as Record<string, unknown>;
    const uid = str(r, 'uid');
    if (!uid) throw new Error('nextcloud config: uid');
    const davUrl = sameServer(str(r, 'davUrl'), urls.server, 'davUrl');
    if (!davUrl.startsWith(`${urls.server}/remote.php/dav/files/`) || !davUrl.endsWith('/')) throw new Error('nextcloud config: davUrl');
    user = { uid, displayName: str(r, 'displayName', false) || uid, folder: str(r, 'folder'), davUrl, requestToken: str(r, 'requestToken', false) };
  }
  const hosting = o['hosting'];
  return {
    version: str(o, 'version', false),
    server: urls.server,
    web: urls.web,
    user,
    share: parseShare(o['share'], urls.server),
    hosting: !!user && !!hosting && typeof hosting === 'object' && (hosting as Record<string, unknown>)['enabled'] === true,
  };
}

/** Basic-auth credentials (a phone's app password from Login Flow v2). */
export interface AppPassword {
  loginName: string;
  appPassword: string;
}

/** Base64 of a UTF-8 string (no btoa on Hermes; this module is shared). */
export function base64Utf8(s: string): string {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const b = new TextEncoder().encode(s);
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += A[(n >> 18) & 63]! + A[(n >> 12) & 63]! + (i + 1 < b.length ? A[(n >> 6) & 63]! : '=') + (i + 2 < b.length ? A[n & 63]! : '=');
  }
  return out;
}

/**
 * Headers of a request to the Nextcloud app or its WebDAV: `X-Requested-With` keeps Nextcloud from
 * answering a browser login dialog (or a redirect to the login page) when it refuses.
 */
export function nextcloudHeaders(auth?: AppPassword, requestToken?: string): Record<string, string> {
  const h: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  if (auth) h['Authorization'] = `Basic ${base64Utf8(`${auth.loginName}:${auth.appPassword}`)}`;
  if (requestToken) h['requesttoken'] = requestToken;
  return h;
}

/**
 * Asks the Nextcloud app for its config: with the browser's session (default), or with an app
 * password (then without cookies, so a Nextcloud session of the same browser does not interfere).
 */
export async function fetchNextcloudConfig(urls: NextcloudUrls, o: { fetch?: FetchLike; auth?: AppPassword } = {}): Promise<NextcloudConfig> {
  const f: FetchLike = o.fetch ?? ((i, init) => globalThis.fetch(i, init));
  const res = await f(`${urls.api}/config`, {
    method: 'GET',
    headers: nextcloudHeaders(o.auth),
    credentials: o.auth ? 'omit' : 'same-origin',
    cache: 'no-store',
  });
  if (res.status === 401 || res.status === 403) throw new Error(`nextcloud config: HTTP ${res.status}`);
  if (!res.ok) throw new Error(`nextcloud config: HTTP ${res.status}`);
  return parseNextcloudConfig(await res.json(), urls);
}

/**
 * Creates (or repairs) the read-only public link of the TrianguLair folder, the folder first if it
 * is missing (`POST <api>/share`, browser session and its CSRF token).
 */
export async function ensureNextcloudShare(urls: NextcloudUrls, requestToken: string, o: { fetch?: FetchLike } = {}): Promise<NextcloudShare> {
  const f: FetchLike = o.fetch ?? ((i, init) => globalThis.fetch(i, init));
  const res = await f(`${urls.api}/share`, { method: 'POST', headers: nextcloudHeaders(undefined, requestToken), credentials: 'same-origin' });
  if (!res.ok && res.status !== 409) throw new Error(`nextcloud share: HTTP ${res.status}`);
  const share = parseShare(((await res.json()) as Record<string, unknown>)['share'], urls.server);
  if (!share) throw new Error('nextcloud share: no answer');
  return share;
}
