/**
 * A tiny in-memory WebDAV server for the end-to-end tests that need storages and must run
 * everywhere (CI included, no Apache): GET / HEAD / PUT / DELETE / MKCOL / PROPFIND (Depth 0 and
 * 1), `If-Match` / `If-None-Match` enforced, content-hash ETags, CORS for the page. `/dav/<folder>/…`
 * needs the test credentials (alice / s3cret); `/pub/<folder>/…` answers the same files anonymously,
 * read only, like a public share. Enough for the app's WebDAV adapter and its connection test; not
 * a conformance test of anything (packages/storage tests the adapters against real servers).
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const DAV_AUTH = 'Basic ' + Buffer.from('alice:s3cret').toString('base64');

interface Entry {
  data: Buffer;
  etag: string;
}

export interface MiniDav {
  url: string;
  close(): Promise<void>;
  files: Map<string, Entry>;
}

export async function startMiniDav(): Promise<MiniDav> {
  const files = new Map<string, Entry>();
  const dirs = new Set<string>(['/']);
  const parentOf = (p: string) => p.replace(/\/[^/]+\/?$/, '/') || '/';
  const server = http.createServer((req, res) => {
    const cors = {
      'access-control-allow-origin': req.headers.origin ?? '*',
      'access-control-allow-methods': 'GET, HEAD, PUT, DELETE, PROPFIND, MKCOL, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type, Depth, If-Match, If-None-Match',
      'access-control-expose-headers': 'ETag, Content-Length',
      vary: 'Origin',
    };
    const end = (status: number, headers: Record<string, string> = {}, body?: Buffer | string) => {
      res.writeHead(status, { ...cors, ...headers });
      res.end(body);
    };
    if (req.method === 'OPTIONS') return end(204);
    const url = new URL(req.url ?? '/', 'http://x');
    const m = /^\/(dav|pub)(\/.*)$/.exec(decodeURIComponent(url.pathname));
    if (!m) return end(404);
    const pub = m[1] === 'pub';
    const path = m[2]!;
    if (!pub && req.headers.authorization !== DAV_AUTH) return end(401, { 'www-authenticate': 'Basic realm="dav"' });
    if (pub && req.method !== 'GET' && req.method !== 'HEAD') return end(405);
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const f = files.get(path);
      const ifMatch = req.headers['if-match'];
      const ifNone = req.headers['if-none-match'];
      switch (req.method) {
        case 'GET':
        case 'HEAD': {
          if (!f) return end(404);
          const h = { etag: f.etag, 'content-length': String(f.data.length), 'content-type': 'application/octet-stream', 'cache-control': 'no-store' };
          return req.method === 'HEAD' ? end(200, h) : end(200, h, f.data);
        }
        case 'PUT': {
          if (ifNone === '*' && f) return end(412);
          if (ifMatch !== undefined && (!f || f.etag !== ifMatch)) return end(412);
          for (let d = parentOf(path); !dirs.has(d); d = parentOf(d)) dirs.add(d);
          files.set(path, { data: body, etag: `"${createHash('sha1').update(body).digest('hex')}"` });
          return end(f ? 204 : 201, { etag: files.get(path)!.etag });
        }
        case 'DELETE': {
          if (!f) return end(404);
          if (ifMatch !== undefined && f.etag !== ifMatch) return end(412);
          files.delete(path);
          return end(204);
        }
        case 'MKCOL': {
          const d = path.endsWith('/') ? path : `${path}/`;
          if (dirs.has(d)) return end(405);
          for (let p = d; !dirs.has(p); p = parentOf(p)) dirs.add(p);
          return end(201);
        }
        case 'PROPFIND': {
          const depth = req.headers['depth'] === '0' ? 0 : 1;
          const base = `/${m[1]}`;
          const item = (p: string, dir: boolean, e?: Entry) =>
            `<d:response><d:href>${encodeURI(base + p)}</d:href><d:propstat><d:prop>` +
            (dir ? '<d:resourcetype><d:collection/></d:resourcetype>' : `<d:resourcetype/><d:getetag>${e!.etag}</d:getetag><d:getcontentlength>${e!.data.length}</d:getcontentlength>`) +
            '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>';
          const out: string[] = [];
          if (f) out.push(item(path, false, f));
          else {
            const d = path.endsWith('/') ? path : `${path}/`;
            if (!dirs.has(d)) return end(404);
            out.push(item(d, true));
            if (depth === 1) {
              for (const sub of dirs) if (sub !== d && parentOf(sub) === d) out.push(item(sub, true));
              for (const [p, e] of files) if (parentOf(p) === d) out.push(item(p, false, e));
            }
          }
          return end(207, { 'content-type': 'application/xml; charset=utf-8' }, `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${out.join('')}</d:multistatus>`);
        }
        default:
          return end(405);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    files,
    close: () =>
      new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections();
      }),
  };
}
