/**
 * A Nextcloud for the end-to-end tests, answered by Playwright on the context (no real server):
 * Login Flow v2, the OCS user and Share APIs, WebDAV (the account's TrianguLair folder and its
 * public link, both kept by the in-memory server of minidav.ts), and the TrianguLair app itself
 * (its `config` and `keys` API, the web app built for it served under its public route, and the
 * Nextcloud page that shows it in a frame). Enough for the app's flows; not Nextcloud.
 */
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

import type { BrowserContext, Route } from '@playwright/test';

import { DAV_AUTH, type MiniDav } from './minidav';

export const NC = 'https://cloud.triangulair.test';
export const NC_WEB = `${NC}/index.php/apps/triangulair/web`;
const API = `${NC}/index.php/apps/triangulair/api/v1`;
const TOKEN = 'Ab12Cd34Ef';
const AUTH = 'Basic ' + Buffer.from('alice@example.org:App-Password-12345').toString('base64');
/** The web app built for Nextcloud (`npm run build:nextcloud`), and its base path placeholder (WebAssets::PLACEHOLDER). */
export const NC_BUILD = resolve(__dirname, '../../../build/nextcloud/triangulair/web');
const PLACEHOLDER = '/triangulair-nextcloud-base';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Authorization, Content-Type, OCS-APIRequest, Accept, User-Agent, Depth, If-Match, If-None-Match, requesttoken, X-Requested-With',
  'access-control-allow-methods': 'GET, HEAD, POST, PUT, DELETE, MKCOL, PROPFIND, OPTIONS',
  'access-control-expose-headers': 'ETag, Content-Length',
};

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

export interface NcKeys {
  admin: boolean;
  mode: boolean | null;
  enabled: boolean;
  noticeSeen: boolean;
  stored: boolean;
  owner: string | null;
  /** The wrapped copy as the app stored it (PUT), served back at GET keys/blob (a new browser restores from it). */
  blob?: { blob: string; key: string; owner: string; format: number; rotation: number } | null;
}

export interface NcMock {
  /** "METHOD /path" of every request, in order. */
  seen: string[];
  polls(): number;
  keys: NcKeys;
}

export async function mockNextcloud(
  context: BrowserContext,
  dav: MiniDav,
  o: { approveAfter?: number; displayName?: string; keys?: Partial<NcKeys>; lang?: string; anonymous?: boolean } = {},
): Promise<NcMock> {
  const seen: string[] = [];
  let polls = 0;
  let share: Record<string, unknown> | null = null;
  const keys: NcKeys = { admin: true, mode: null, enabled: true, noticeSeen: false, stored: false, owner: null, ...o.keys };
  const json = (route: Route, status: number, body?: unknown) =>
    route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: body === undefined ? '' : JSON.stringify(body) });
  const ocs = (data: unknown) => ({ ocs: { meta: { status: 'ok', statuscode: 200, message: 'OK' }, data } });
  const keysBody = () => ({ keys: { ...keys, blob: undefined, format: keys.stored ? 1 : null, rotation: keys.stored ? 0 : null, updatedAt: keys.stored ? 1_800_000_000 : null } });

  /** WebDAV: forwarded to the in-memory server, the hrefs of its answers put back in Nextcloud's form. */
  const dav$ = async (route: Route, from: string, to: string) => {
    const req = route.request();
    const url = new URL(req.url());
    // The in-memory server is closed after each test: late requests of the page get a 503.
    const res = await route.fetch({ url: dav.url + to + url.pathname.slice(from.length), headers: { ...req.headers(), authorization: DAV_AUTH } }).catch(() => null);
    if (!res) return route.fulfill({ status: 503, headers: CORS }).catch(() => undefined);
    let body = await res.body();
    if (req.method() === 'PROPFIND') body = Buffer.from(body.toString('utf8').split(`<d:href>${to}`).join(`<d:href>${from}`));
    const h = res.headers();
    return route.fulfill({
      status: res.status(),
      headers: { ...CORS, ...(h['etag'] ? { etag: h['etag'] } : {}), ...(h['content-type'] ? { 'content-type': h['content-type'] } : {}) },
      body,
    });
  };

  const web = (route: Route, path: string) => {
    const rel = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
    let file = join(NC_BUILD, rel);
    if (!rel || !existsSync(file) || !extname(file)) file = join(NC_BUILD, 'index.html');
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    const data = readFileSync(file);
    const text = /^(text|application\/(json|manifest))/.test(type);
    return route.fulfill({ status: 200, contentType: type, body: text ? Buffer.from(data.toString('utf8').split(PLACEHOLDER).join(NC_WEB.slice(NC.length))) : data });
  };

  await context.route(`${NC}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const m = req.method();
    const p = url.pathname;
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    seen.push(`${m} ${p}`);

    // The TrianguLair app: its page (the web app in a frame), the web app, its API.
    if (p === '/index.php/apps/triangulair/' || p === '/index.php/apps/triangulair') {
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: `<!doctype html><html lang="${o.lang ?? 'en'}"><body style="margin:0"><header style="height:50px;background:#0082c9">Nextcloud</header><iframe id="tl" src="${NC_WEB}/" style="border:0;width:100%;height:calc(100vh - 50px)"></iframe></body></html>`,
      });
    }
    if (p.startsWith('/index.php/apps/triangulair/web')) return web(route, p.slice('/index.php/apps/triangulair/web'.length));
    if (p === `${new URL(API).pathname}/config`) {
      // A visitor without an account (a friend opening a link served by this Nextcloud).
      if (o.anonymous) return json(route, 200, { app: 'triangulair', version: 'test', user: null, share: null, hosting: null });
      return json(route, 200, {
        app: 'triangulair',
        version: 'test',
        user: { uid: 'alice', displayName: o.displayName ?? 'Camille Martin', folder: 'TrianguLair', davUrl: `${NC}/remote.php/dav/files/alice/TrianguLair/`, requestToken: 'csrf-token' },
        share: { readUrl: `${NC}/public.php/dav/files/${TOKEN}/`, shareUrl: `${NC}/s/${TOKEN}`, expiration: null, problem: null },
        hosting: { enabled: false },
      });
    }
    if (p === `${new URL(API).pathname}/keys`) {
      if (m === 'PUT') {
        const b = JSON.parse(req.postData() ?? '{}') as { owner?: string; blob?: string; key?: string; blobFormat?: number; rotation?: number };
        const blob = b.blob && b.key && b.owner ? { blob: b.blob, key: b.key, owner: b.owner, format: b.blobFormat ?? 1, rotation: b.rotation ?? 0 } : null;
        Object.assign(keys, { stored: true, owner: b.owner ?? null, blob });
      }
      if (m === 'DELETE') Object.assign(keys, { stored: false, owner: null, blob: null });
      return json(route, 200, keysBody());
    }
    if (p === `${new URL(API).pathname}/keys/blob` && m === 'GET') {
      return keys.blob ? json(route, 200, { blob: keys.blob }) : json(route, 404, { error: 'not-found' });
    }
    if (p === `${new URL(API).pathname}/keys/settings` && m === 'PUT') {
      const b = JSON.parse(req.postData() ?? '{}') as { enabled?: boolean; noticeSeen?: boolean };
      if (typeof b.enabled === 'boolean') Object.assign(keys, { enabled: b.enabled, mode: b.enabled });
      if (b.noticeSeen) keys.noticeSeen = true;
      return json(route, 200, keysBody());
    }
    if (p.startsWith(new URL(API).pathname)) return json(route, 404, { error: 'not mocked' });

    // Login Flow v2.
    if (p === '/login/v2/flow/flowtoken') return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Nextcloud: allow access (mock)</p>' });
    if (m === 'POST' && p === '/index.php/login/v2') return json(route, 200, { poll: { token: 'tok', endpoint: `${NC}/login/v2/poll` }, login: `${NC}/login/v2/flow/flowtoken` });
    if (m === 'POST' && p === '/login/v2/poll') {
      if (req.postData() !== 'token=tok' || ++polls <= (o.approveAfter ?? 1)) return json(route, 404);
      return json(route, 200, { server: NC, loginName: 'alice@example.org', appPassword: 'App-Password-12345' });
    }

    // Public link: read only, anonymous.
    if (p.startsWith(`/public.php/dav/files/${TOKEN}/`)) return dav$(route, `/public.php/dav/files/${TOKEN}/`, '/pub/TrianguLair/');

    // The account: the app password (Basic) or the browser's session (CSRF token).
    const auth = req.headers()['authorization'];
    if (auth !== AUTH && !req.headers()['requesttoken']) return json(route, 401);
    if (p.startsWith('/remote.php/dav/files/alice/TrianguLair')) {
      const sub = p.slice('/remote.php/dav/files/alice/TrianguLair'.length) || '/';
      if (m === 'MKCOL' && sub === '/') {
        const r = await route.fetch({ url: `${dav.url}/dav/TrianguLair/`, method: 'MKCOL', headers: { authorization: DAV_AUTH } }).catch(() => null);
        return route.fulfill({ status: r ? r.status() : 503, headers: CORS });
      }
      return dav$(route, '/remote.php/dav/files/alice/TrianguLair/', '/dav/TrianguLair/');
    }
    if (p === '/ocs/v2.php/cloud/user') return json(route, 200, ocs({ id: 'alice', 'display-name': o.displayName ?? 'Camille Martin' }));
    if (p === '/ocs/v2.php/apps/files_sharing/api/v1/shares') {
      if (m === 'GET') return json(route, 200, ocs(share ? [share] : []));
      const q = new URLSearchParams(req.postData() ?? '');
      if (q.get('path') !== '/TrianguLair' || q.get('shareType') !== '3' || q.get('permissions') !== '1') return json(route, 400, ocs([]));
      share = { id: 7, share_type: 3, permissions: 1, url: `${NC}/s/${TOKEN}`, token: TOKEN, expiration: null };
      return json(route, 200, ocs(share));
    }
    return json(route, 404);
  });
  return { seen, polls: () => polls, keys };
}
