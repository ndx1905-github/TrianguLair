/**
 * The hosted side of the TrianguLair Nextcloud app for the end-to-end tests (lib/Service/
 * HostingService.php, answered by Playwright, registered after e2e/ncmock.ts so it answers first):
 * the owner's friend invitations (`api/v1/hosting/friend`, and `…/status`: taken, with the space's read
 * address), the join routes (`join/info`,
 * `join/accept`, `join/release`, single use: `usedInvite` once taken) and the guests' storage
 * (`hosted/<id>/files|list|pub|invite`, `invite/status`, token in `X-TrianguLair-Token`, ETags,
 * If-Match / If-None-Match). One state shared by
 * every context passed (the host's and the friend's browsers). Not the server: its own tests are
 * nextcloud/tests/smoke.sh.
 */
import { createHash, randomBytes } from 'node:crypto';

import type { BrowserContext, Route } from '@playwright/test';

import { NC } from './ncmock';

const APP = '/index.php/apps/triangulair';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Authorization, Content-Type, X-Requested-With, X-TrianguLair-Token, If-Match, If-None-Match, requesttoken',
  'access-control-allow-methods': 'GET, HEAD, POST, PUT, DELETE, OPTIONS',
  'access-control-expose-headers': 'ETag, Content-Length, X-TrianguLair-Size',
};

interface Guest {
  token: string;
  files: Map<string, { data: Buffer; etag: string }>;
}

export interface HostedMock {
  /** Open invitations (tokens). */
  open: Set<string>;
  redeemed: string[];
  /** Redeemed invitations' guests, by token (`hosting/friend/status`). */
  redeemedBy: Map<string, string>;
  released: string[];
  guests: Map<string, Guest>;
  seen: string[];
  /** Invitations carried into an iPhone's installed app (`api/v1/handoff`): id → sealed bytes, given once. */
  handoffs: Map<string, string>;
}

const alnum = (n: number) => randomBytes(n * 2).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, n);
const guestId = () => randomBytes(20).toString('hex').replace(/[^a-z0-9]/g, '').slice(0, 20);

export async function mockHosting(contexts: BrowserContext[], o: { owner?: string } = {}): Promise<HostedMock> {
  const st: HostedMock = { open: new Set(), redeemed: [], redeemedBy: new Map(), released: [], guests: new Map(), seen: [], handoffs: new Map() };
  const json = (route: Route, status: number, body?: unknown) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: body === undefined ? '' : JSON.stringify(body) });
  const tokenOf = (route: Route) => {
    try {
      return String((JSON.parse(route.request().postData() ?? '{}') as { token?: unknown }).token ?? '');
    } catch {
      return '';
    }
  };
  const handler = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const m = req.method();
    const api = `${APP}/api/v1`;
    const hosted = /^\/index\.php\/apps\/triangulair\/hosted\/([a-z0-9]{20})\/(files|pub|list|invite)(?:\/(.*))?$/.exec(p);
    const mine = p === `${api}/hosting/friend` || p === `${api}/hosting/friend/status` || p.startsWith(`${api}/join/`) || p.startsWith(`${api}/handoff`) || !!hosted;
    if (!mine) return route.fallback();
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    st.seen.push(`${m} ${p}`);
    if (p === `${api}/handoff`) {
      const blob = String((JSON.parse(req.postData() ?? '{}') as { blob?: unknown }).blob ?? '');
      if (!/^[A-Za-z0-9_-]{40,2732}$/.test(blob)) return json(route, 400, { error: 'invalid' });
      const id = alnum(40);
      st.handoffs.set(id, blob);
      return json(route, 201, { id, expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    }
    if (p === `${api}/handoff/take`) {
      const id = String((JSON.parse(req.postData() ?? '{}') as { id?: unknown }).id ?? '');
      const blob = st.handoffs.get(id);
      st.handoffs.delete(id);
      return blob ? json(route, 200, { blob }) : json(route, 404, { error: 'notFound' });
    }
    if (p === `${api}/hosting/friend/status`) {
      const t = tokenOf(route);
      const id = st.redeemedBy.get(t);
      if (id) return json(route, 200, { state: 'redeemed', readUrl: `${NC}${APP}/hosted/${id}/pub/` });
      return json(route, 200, { state: st.open.has(t) ? 'open' : 'unknown' });
    }
    if (p === `${api}/hosting/friend`) {
      if (m === 'GET') return json(route, 200, { canHost: true, credits: null });
      const token = alnum(43);
      st.open.add(token);
      return json(route, 201, { invite: { token, expiresAt: Math.floor(Date.now() / 1000) + 7 * 86400 } });
    }
    if (p === `${api}/join/info`) {
      const t = tokenOf(route);
      if (st.open.has(t)) return json(route, 200, { invite: { owner: o.owner ?? 'Dominique', expiresAt: 0, quota: 100 * 1024 * 1024 } });
      return json(route, 404, { error: st.redeemedBy.has(t) ? 'usedInvite' : 'invalidInvite' });
    }
    if (p === `${api}/join/release`) {
      const t = tokenOf(route);
      if (!st.open.delete(t)) return json(route, 404, { error: 'invalidInvite' });
      st.released.push(t);
      return json(route, 200, {});
    }
    if (p === `${api}/join/accept`) {
      const t = tokenOf(route);
      if (!st.open.delete(t)) return json(route, 404, { error: st.redeemedBy.has(t) ? 'usedInvite' : 'invalidInvite' });
      st.redeemed.push(t);
      const id = guestId();
      const g: Guest = { token: alnum(43), files: new Map() };
      st.guests.set(id, g);
      st.redeemedBy.set(t, id);
      return json(route, 201, { guest: { guestId: id, token: g.token, owner: o.owner ?? 'Dominique', quota: 100 * 1024 * 1024 } });
    }
    if (!hosted) return json(route, 404);
    const g = st.guests.get(hosted[1]!);
    if (!g) return json(route, 404, { error: 'notFound' });
    const kind = hosted[2]!;
    const path = decodeURIComponent(hosted[3] ?? '');
    if (kind !== 'pub' && req.headers()['x-triangulair-token'] !== g.token) return json(route, 401, { error: 'unauthorized' });
    if (kind === 'invite' && path === 'status') {
      const t = tokenOf(route);
      const id = st.redeemedBy.get(t);
      if (id) return json(route, 200, { state: 'redeemed', readUrl: `${NC}${APP}/hosted/${id}/pub/` });
      return json(route, 200, { state: st.open.has(t) ? 'open' : 'unknown' });
    }
    if (kind === 'invite') return json(route, 200, { canHost: true, credits: 3 });
    if (kind === 'list') {
      const prefix = url.searchParams.get('prefix') ?? '';
      const files = [...g.files].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => ({ path: k, etag: v.etag, size: v.data.length }));
      return json(route, 200, { files });
    }
    const f = g.files.get(path);
    if (m === 'GET' || m === 'HEAD') {
      if (!f) return json(route, 404, { error: 'notFound' });
      return route.fulfill({ status: 200, headers: { ...CORS, etag: f.etag, 'content-type': 'application/octet-stream', 'x-triangulair-size': String(f.data.length) }, body: m === 'HEAD' ? '' : f.data });
    }
    if (kind === 'pub') return json(route, 405);
    const ifMatch = req.headers()['if-match'];
    const ifNone = req.headers()['if-none-match'];
    if (ifNone === '*' && f) return json(route, 412);
    if (ifMatch !== undefined && ifMatch !== '*' && ifMatch !== f?.etag) return json(route, 412);
    if (m === 'PUT') {
      const data = req.postDataBuffer() ?? Buffer.alloc(0);
      const etag = `"${createHash('sha1').update(data).digest('hex')}"`;
      g.files.set(path, { data, etag });
      return route.fulfill({ status: 201, headers: { ...CORS, etag } });
    }
    if (m === 'DELETE') {
      if (!f) return json(route, 404);
      g.files.delete(path);
      return route.fulfill({ status: 204, headers: CORS });
    }
    return json(route, 405);
  };
  for (const c of contexts) await c.route(`${NC}/**`, handler);
  return st;
}
