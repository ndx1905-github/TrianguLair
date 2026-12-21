/**
 * How the web app talks to its own Nextcloud's WebDAV.
 *
 * - **Inside Nextcloud** (the page opened from the Nextcloud menu, or the public route while logged
 *   in): the browser's Nextcloud session. Cookies go with the request (same origin) and Nextcloud
 *   wants the session's CSRF token in a `requesttoken` header; it can change (a new session after a
 *   login), so a refused request (401) asks for a fresh one and is sent once more.
 * - **On a phone** (the public route, added with "Add my phone"): Basic auth with the phone's own
 *   app password from Login Flow v2, without cookies (`credentials: 'omit'`), so that a Nextcloud
 *   session of the same browser does not take over.
 * Both add `X-Requested-With`, which keeps Nextcloud from answering a login dialog.
 */
import type { FetchLike } from '@triangulair/storage';

type Init = NonNullable<Parameters<FetchLike>[1]>;

function withHeaders(init: Init | undefined, extra: Record<string, string>): Init {
  const h: Record<string, string> = {};
  const given = init?.headers;
  if (given instanceof Headers) given.forEach((v, k) => (h[k] = v));
  else if (Array.isArray(given)) for (const [k, v] of given) h[k] = v;
  else if (given) Object.assign(h, given);
  return { ...init, headers: { ...h, ...extra } };
}

const replayable = (init?: Init) => {
  const b = init?.body;
  return b === undefined || b === null || typeof b === 'string' || b instanceof Uint8Array || b instanceof ArrayBuffer || (typeof Blob !== 'undefined' && b instanceof Blob);
};

/**
 * WebDAV with the browser's Nextcloud session. `token()` gives the current CSRF token,
 * `refresh()` a new one (after a 401).
 */
export function sessionFetch(token: () => Promise<string>, refresh: () => Promise<string>, base?: FetchLike): FetchLike {
  const f: FetchLike = base ?? ((i, init) => globalThis.fetch(i, init));
  return async (input, init) => {
    const send = (t: string) => f(input, withHeaders({ ...init, credentials: 'same-origin' }, { requesttoken: t, 'X-Requested-With': 'XMLHttpRequest' }));
    const res = await send(await token());
    if (res.status !== 401 || !replayable(init)) return res;
    let fresh: string;
    try {
      fresh = await refresh();
    } catch {
      return res;
    }
    return send(fresh);
  };
}

/**
 * WebDAV with an app password (the adapter adds the Authorization header): no cookies, whatever
 * the storage type chosen (Nextcloud or plain WebDAV), as soon as the server is this page's origin.
 * Nextcloud authenticates a request that carries its session cookie by the session and ignores
 * `Authorization`; its WebDAV then wants the session's CSRF token on every method but GET, HEAD
 * and OPTIONS, and answers 401 ("CSRF check not passed") without it, however right the password.
 */
export function appPasswordFetch(base?: FetchLike): FetchLike {
  const f: FetchLike = base ?? ((i, init) => globalThis.fetch(i, init));
  return (input, init) => f(input, withHeaders({ ...init, credentials: 'omit' }, { 'X-Requested-With': 'XMLHttpRequest' }));
}

/** The CSRF token of this browser's session, kept by the Nextcloud provider (src/nextcloud/state.ts). */
let current = '';
let refresher: (() => Promise<string>) | null = null;

export function setSessionToken(token: string, refresh: () => Promise<string>): void {
  current = token;
  refresher = refresh;
}

export const sessionToken = async (): Promise<string> => current;

export async function refreshSessionToken(): Promise<string> {
  if (!refresher) return current;
  current = await refresher();
  return current;
}

/** Same origin as this page (web): a Nextcloud on the server that serves the app. */
export function isSameOrigin(url: string): boolean {
  const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
  if (!origin) return false;
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}
