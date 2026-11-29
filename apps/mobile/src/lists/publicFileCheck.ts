/**
 * "Check" on the share screen of a public list: can anyone read the public lists file, as uMap and
 * other people see it? The app asks for it like a stranger would: a plain GET, without the storage
 * password, cookies or cache.
 *
 * - "View on uMap" makes **uMap's server** download the file (its proxy): the file must answer
 *   `200` without a password or a login page, at an address on the Internet (`umapCanReach`).
 *   No CORS rule is needed for that link.
 * - A web page that reads the file **from the browser** (uMap's "Import data › Copy into the
 *   layer", geojson.io, the web version of TrianguLair for friends) also needs CORS:
 *   `Access-Control-Allow-Origin: *` on the file. The phone apps see that header (`anyOrigin`);
 *   a browser hides it (`null`), and it refuses the answer outright when this web app's address is
 *   not allowed (`unreachable`, which on the web is usually CORS).
 */
import { umapCanReach } from '@triangulair/sync';

export type PublicFileStatus =
  /** 200 and a GeoJSON FeatureCollection; `places`: features of this list in it. */
  | { kind: 'ok'; places: number }
  /** 401 / 403: the address needs a password or a login (a password on the share link, a login portal). */
  | { kind: 'auth'; status: number }
  /** 404: not published yet, or the read address does not point to the storage folder. */
  | { kind: 'missing' }
  /** An answer that is not the GeoJSON file (a login or error page, another format). */
  | { kind: 'notGeojson'; status: number }
  /** Another HTTP error. */
  | { kind: 'http'; status: number }
  /** No answer: no network, the server is down, or (web) the browser refused it (CORS). */
  | { kind: 'unreachable' };

export interface PublicFileCheck {
  file: PublicFileStatus;
  /**
   * `Access-Control-Allow-Origin` lets other web pages read the file (`*`, or the foreign origin the
   * phone apps present echoed back): true / false; null: unknown (a browser hides the header, or no answer).
   */
  anyOrigin: boolean | null;
  /** Whether uMap's server can reach the address at all (not localhost, a private IP or a local name). */
  umap: boolean;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** The origin the phone apps present, to see what the server allows a foreign web page. */
export const CHECK_ORIGIN = 'https://umap.openstreetmap.fr';

export async function checkPublicFile(fileUrl: string, listId: string, opts: { fetch?: FetchLike; web: boolean; timeoutMs?: number }): Promise<PublicFileCheck> {
  const doFetch: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  const umap = umapCanReach(fileUrl);
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20_000) : null;
  let res: Response;
  try {
    res = await doFetch(fileUrl, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
      // A browser sets Origin itself (and forbids setting it); the phone apps send one so that
      // servers that answer CORS only to a cross-origin request (S3) show their rule.
      headers: opts.web ? { Accept: 'application/geo+json, application/json' } : { Accept: 'application/geo+json, application/json', Origin: CHECK_ORIGIN },
      ...(ctl && { signal: ctl.signal }),
    });
  } catch {
    return { file: { kind: 'unreachable' }, anyOrigin: null, umap };
  } finally {
    if (timer) clearTimeout(timer);
  }
  const acao = res.headers.get('access-control-allow-origin');
  // A browser hides this header unless the server exposes it; an answer it let through means at
  // least this web app's address is allowed.
  const anyOrigin = acao !== null ? acao.trim() === '*' || acao.trim() === CHECK_ORIGIN : opts.web ? null : false;
  return { file: await statusOf(res, listId), anyOrigin, umap };
}

async function statusOf(res: Response, listId: string): Promise<PublicFileStatus> {
  if (res.status === 401 || res.status === 403) return { kind: 'auth', status: res.status };
  if (res.status === 404 || res.status === 410) return { kind: 'missing' };
  if (res.status !== 200) return { kind: 'http', status: res.status };
  let doc: unknown;
  try {
    doc = JSON.parse(await res.text());
  } catch {
    return { kind: 'notGeojson', status: res.status };
  }
  if (!doc || typeof doc !== 'object' || (doc as { type?: unknown }).type !== 'FeatureCollection' || !Array.isArray((doc as { features?: unknown }).features)) {
    return { kind: 'notGeojson', status: res.status };
  }
  const features = (doc as { features: unknown[] }).features;
  const places = features.filter((f) => !!f && typeof f === 'object' && (f as { properties?: { list?: unknown } }).properties?.list === listId).length;
  return { kind: 'ok', places };
}
