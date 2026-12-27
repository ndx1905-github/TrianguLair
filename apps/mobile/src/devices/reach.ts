/**
 * Why a new device could not read my storage's read address, said precisely (user reports of
 * 0.9.0-beta.64: « … (no answer) » when pasting the other device's code, « Rien ne répond à cette
 * adresse » with the 12 words, on the web app of another origin than the guest's Nextcloud).
 *
 * - `detail`: which address (its kind, its host and the file) and what came back: an HTTP status, or
 *   the browser's own error ("TypeError: Failed to fetch", "Load failed", a timeout).
 * - `reach`, for a failure without any HTTP status: `cors` when the server does answer but the
 *   browser does not let this site read the answer (a request without CORS, `mode: 'no-cors'`,
 *   gets through), `unreachable` when nothing gets through from this site (offline, a name that
 *   does not resolve, a certificate, a proxy, or the browser's local network protection: a site on
 *   the Internet asking for a server of the local network), `timeout` when it did not answer in time.
 * - `openAt`: for a storage hosted by a Nextcloud (src/hosted) read from another origin, that
 *   Nextcloud's own web app, where the same step works without crossing origins.
 */
import { StorageError, TimeoutError, type FetchLike } from '@triangulair/storage';

export type Reach = 'cors' | 'unreachable' | 'timeout';
export type AddressKind = 'hosted' | 'nextcloud-link' | 'https';

export interface ReadFailure {
  detail: string;
  reach?: Reach;
  openAt?: string;
}

const HOSTED_PUB = /^(https:\/\/[^/]+(?:\/[^?#]*?)?)\/index\.php\/apps\/triangulair\/hosted\/[a-z0-9]{20}\/pub\//;

export function addressKind(location: string): AddressKind {
  if (HOSTED_PUB.test(location)) return 'hosted';
  if (/\/public\.php\/(?:dav\/files|webdav)\//.test(location)) return 'nextcloud-link';
  return 'https';
}

/** "host.example …/pub/transfer/x.qr": the host, and the end of the address (no secret in it: read addresses are public). */
export function shortAddress(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return `${u.host} …/${parts.slice(-3).join('/')}`;
  } catch {
    return url.slice(0, 80);
  }
}

/** The web app of the Nextcloud that hosts this read address, when this page is on another origin. */
export function hostedWebApp(location: string, here: string | null = typeof window !== 'undefined' ? window.location?.origin ?? null : null): string | null {
  const m = HOSTED_PUB.exec(location);
  if (!m || !here) return null;
  const base = m[1]!;
  return new URL(base).origin === here ? null : `${base}/index.php/apps/triangulair/web/`;
}

function errorText(e: unknown): string {
  const cause = e instanceof Error && e.cause instanceof Error ? e.cause : null;
  if (cause) return `${cause.name}: ${cause.message}`.slice(0, 120);
  return e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 120) : String(e).slice(0, 120);
}

/**
 * Asks once more without CORS: an opaque answer means the server is there (the browser refused to
 * let this site read it), a failure that nothing gets through.
 */
export async function probe(url: string, f: FetchLike = (i, init) => globalThis.fetch(i, init)): Promise<'cors' | 'unreachable'> {
  try {
    await f(url, { method: 'GET', mode: 'no-cors', credentials: 'omit', cache: 'no-store' });
    return 'cors';
  } catch {
    return 'unreachable';
  }
}

/** What to say about a failed read of `path` at `location`. */
export async function readFailure(e: unknown, location: string, opts: { probe?: (url: string) => Promise<'cors' | 'unreachable'> } = {}): Promise<ReadFailure> {
  const path = e instanceof StorageError && e.path ? e.path : '';
  const url = location + path;
  const kind = addressKind(location);
  const where = `${kind === 'hosted' ? 'hosted' : kind === 'nextcloud-link' ? 'Nextcloud link' : 'https'} ${shortAddress(url)}`;
  const openAt = hostedWebApp(location) ?? undefined;
  if (e instanceof StorageError && e.status !== undefined) return { detail: `${where}: HTTP ${e.status}`, ...(openAt && { openAt }) };
  if (e instanceof TimeoutError) return { detail: `${where}: ${e.message.replace(/^.*: /, '')}`, reach: 'timeout', ...(openAt && { openAt }) };
  let reach: Reach | undefined;
  if (e instanceof StorageError && e.code === 'NETWORK') reach = await (opts.probe ?? probe)(url).catch(() => 'unreachable' as const);
  return { detail: `${where}: ${errorText(e)}`, ...(reach && { reach }), ...(openAt && { openAt }) };
}
