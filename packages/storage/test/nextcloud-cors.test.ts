import { describe, expect, it } from 'vitest';
import { HttpsReadOnlyAdapter, NetworkError, type FetchLike } from '../src/index.ts';

/**
 * A friend's app reading a TrianguLair folder's public link on another origin
 * (`https://cloud.example.org/public.php/dav/files/<token>/`), with the CORS headers the
 * Nextcloud app adds for that link only (nextcloud/lib/Dav/FriendsCorsPlugin.php). The fetch
 * below plays a browser's CORS rules: a preflight for anything but a simple request, the answer
 * refused without `Access-Control-Allow-Origin`, and only the safelisted or exposed response
 * headers readable.
 */
const SERVER = 'https://cloud.example.org';
const TL_TOKEN = 'Tl0ken4Friends';
const OTHER_TOKEN = 'OtherLink123';
const ALLOW_METHODS = ['GET', 'HEAD', 'PROPFIND', 'OPTIONS'];
const ALLOW_HEADERS = ['depth', 'range', 'if-none-match', 'if-modified-since', 'content-type', 'x-requested-with'];
const EXPOSE = 'ETag, OC-ETag, Content-Length, Content-Range, Content-Type, Last-Modified, Accept-Ranges, DAV';
const SAFELISTED_RESPONSE = ['cache-control', 'content-language', 'content-length', 'content-type', 'expires', 'last-modified', 'pragma'];
const FILES: Record<string, string> = { 'index.json': '{"v":1}', 'packs/a.bin': 'ciphertext' };

/** The Nextcloud side: public WebDAV of two links, CORS on the TrianguLair one, for reads only. */
function nextcloud(method: string, url: URL, reqHeaders: Headers): Response {
  const m = /^\/public\.php\/dav\/files\/([^/]+)\/(.*)$/.exec(url.pathname);
  if (!m) return new Response(null, { status: 404 });
  const tl = m[1] === TL_TOKEN;
  const cors: Record<string, string> = {};
  if (tl && method === 'OPTIONS') {
    const wanted = (reqHeaders.get('access-control-request-method') ?? '').toUpperCase();
    if (reqHeaders.get('origin') && ['GET', 'HEAD', 'PROPFIND'].includes(wanted)) {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-expose-headers': EXPOSE,
          'access-control-allow-methods': ALLOW_METHODS.join(', '),
          'access-control-allow-headers': 'Depth, Range, If-None-Match, If-Modified-Since, Content-Type, X-Requested-With',
          'access-control-max-age': '3600',
        },
      });
    }
  }
  if (tl && ['GET', 'HEAD', 'PROPFIND'].includes(method)) {
    cors['access-control-allow-origin'] = '*';
    cors['access-control-expose-headers'] = EXPOSE;
  }
  const body = FILES[decodeURIComponent(m[2]!)];
  if (body === undefined) return new Response(null, { status: 404, headers: cors });
  const headers = { ...cors, etag: `"e-${body.length}"`, 'content-length': String(body.length), 'content-type': 'application/octet-stream', 'last-modified': 'Fri, 23 Oct 2026 16:30:00 GMT' };
  return new Response(method === 'HEAD' ? null : body, { status: 200, headers });
}

/** A browser on https://friend.example.org: preflight, then the response filtered by CORS. */
function browser(log: string[]): FetchLike {
  return async (input, init = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const custom = [...headers.keys()].filter((k) => !['accept', 'accept-language', 'content-language'].includes(k));
    if (!['GET', 'HEAD', 'POST'].includes(method) || custom.length > 0) {
      log.push(`OPTIONS ${url.pathname}`);
      const pre = nextcloud('OPTIONS', url, new Headers({ origin: 'https://friend.example.org', 'access-control-request-method': method, 'access-control-request-headers': custom.join(',') }));
      const allowed = (pre.headers.get('access-control-allow-methods') ?? '').split(/,\s*/);
      const allowedHeaders = (pre.headers.get('access-control-allow-headers') ?? '').toLowerCase().split(/,\s*/);
      if (!pre.ok || pre.headers.get('access-control-allow-origin') !== '*' || !allowed.includes(method) || custom.some((h) => !allowedHeaders.includes(h))) {
        throw new TypeError('Failed to fetch (preflight refused)');
      }
    }
    log.push(`${method} ${url.pathname}`);
    const res = nextcloud(method, url, headers);
    if (res.headers.get('access-control-allow-origin') !== '*') throw new TypeError('Failed to fetch (no Access-Control-Allow-Origin)');
    const exposed = (res.headers.get('access-control-expose-headers') ?? '').toLowerCase().split(/,\s*/);
    const visible = new Headers();
    res.headers.forEach((v, k) => {
      if (SAFELISTED_RESPONSE.includes(k) || exposed.includes(k)) visible.set(k, v);
    });
    return new Response(res.body, { status: res.status, headers: visible });
  };
}

describe('friend reading a TrianguLair public link on another origin (Nextcloud CORS)', () => {
  it('reads files with simple requests (no preflight) and sees their ETag', async () => {
    const log: string[] = [];
    const a = new HttpsReadOnlyAdapter({ baseUrl: `${SERVER}/public.php/dav/files/${TL_TOKEN}/`, fetch: browser(log) });
    const got = await a.get('index.json');
    expect(new TextDecoder().decode(got!.data)).toBe('{"v":1}');
    expect(got!.etag).toBe('"e-7"');
    expect(await a.head('packs/a.bin')).toEqual({ etag: '"e-10"', size: 10 });
    expect(await a.get('missing.json')).toBeNull(); // the 404 is readable: it has ACAO too
    expect(log.some((l) => l.startsWith('OPTIONS'))).toBe(false);
    expect(log).toEqual(['GET /public.php/dav/files/Tl0ken4Friends/index.json', 'HEAD /public.php/dav/files/Tl0ken4Friends/packs/a.bin', 'GET /public.php/dav/files/Tl0ken4Friends/missing.json']);
  });

  it('a preflighted read (a header that needs one) is allowed too', async () => {
    const log: string[] = [];
    const a = new HttpsReadOnlyAdapter({ baseUrl: `${SERVER}/public.php/dav/files/${TL_TOKEN}/`, fetch: browser(log), headers: { 'X-Requested-With': 'XMLHttpRequest' } });
    expect(await a.get('index.json')).not.toBeNull();
    expect(log).toEqual(['OPTIONS /public.php/dav/files/Tl0ken4Friends/index.json', 'GET /public.php/dav/files/Tl0ken4Friends/index.json']);
  });

  it('another link of the same server is refused by the browser (no CORS there)', async () => {
    const a = new HttpsReadOnlyAdapter({ baseUrl: `${SERVER}/public.php/dav/files/${OTHER_TOKEN}/`, fetch: browser([]) });
    await expect(a.get('index.json')).rejects.toBeInstanceOf(NetworkError);
  });

  it('writes stay impossible: the preflight of a PUT gets no CORS answer', async () => {
    const f = browser([]);
    await expect(f(`${SERVER}/public.php/dav/files/${TL_TOKEN}/x.bin`, { method: 'PUT', body: 'x' })).rejects.toThrow(/preflight refused/);
    await expect(f(`${SERVER}/public.php/dav/files/${TL_TOKEN}/index.json`, { method: 'DELETE' })).rejects.toThrow(/preflight refused/);
  });
});
