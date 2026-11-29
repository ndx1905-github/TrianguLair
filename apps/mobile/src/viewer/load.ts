/**
 * Reading the public file for the public page: one plain anonymous GET (no password, no cookie,
 * no referrer, no HTTP cache), as any stranger's browser would. What went wrong is told apart so
 * that the page can explain it:
 *
 * - 401 / 403: the address asks for a password or a login;
 * - 404 / 410: no file there (not published yet, or the list is no longer public);
 * - 200 but not GeoJSON: a login or error page (a YunoHost portal, a share without a public link);
 * - no answer: no network, or (in a browser, by far the most common) the storage does not let
 *   this web app's address read the file (CORS): the owner must allow it, or `*`, on the public
 *   path (docs/self-host-web.md, "Public lists").
 *
 * Pure (fetch injected), unit-tested.
 */
import { MAX_FILE_CHARS, parseViewerFile, ViewerFileError, type ViewerFile } from './publicFile';

export type ViewerLoad =
  | { kind: 'ok'; file: ViewerFile }
  | { kind: 'auth'; status: number }
  | { kind: 'missing' }
  | { kind: 'notGeojson' }
  | { kind: 'tooLarge' }
  | { kind: 'http'; status: number }
  | { kind: 'unreachable' };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export async function loadPublicFile(fileUrl: string, opts: { fetch?: FetchLike; timeoutMs?: number } = {}): Promise<ViewerLoad> {
  const doFetch: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20_000) : null;
  try {
    let res: Response;
    try {
      res = await doFetch(fileUrl, {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/geo+json, application/json' },
        ...(ctl && { signal: ctl.signal }),
      });
    } catch {
      return { kind: 'unreachable' };
    }
    if (res.status === 401 || res.status === 403) return { kind: 'auth', status: res.status };
    if (res.status === 404 || res.status === 410) return { kind: 'missing' };
    if (res.status !== 200) return { kind: 'http', status: res.status };
    const length = Number(res.headers.get('content-length') ?? '0');
    if (Number.isFinite(length) && length > MAX_FILE_CHARS * 2) return { kind: 'tooLarge' };
    let body: string;
    try {
      body = await res.text();
    } catch {
      return { kind: 'unreachable' };
    }
    try {
      return { kind: 'ok', file: parseViewerFile(body) };
    } catch (e) {
      if (e instanceof ViewerFileError && e.problem === 'tooLarge') return { kind: 'tooLarge' };
      return { kind: 'notGeojson' };
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}
