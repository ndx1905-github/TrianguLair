/** Account requests: the visitor's page and the administrator's screen against a fake server (the routes of AccountRequestService.php). */
import { ready } from '@triangulair/crypto';
import { listsReady } from '@triangulair/sync';
import { beforeAll, describe, expect, it } from 'vitest';

import { acceptAccountRequest, keptRequest, listAccountRequests, pollAccountRequest, refuseAccountRequest, registerRequestsKey, requestsOpen, sendAccountRequest, withdrawAccountRequest } from './requests';

beforeAll(async () => {
  await ready();
  await listsReady();
});

const API = 'https://cloud.example.org/index.php/apps/triangulair/api/v1';
const INVITE = 'B'.repeat(43);

/** What the server keeps: only sealed bytes and hashes would be stored (here, plain for the test). */
function server() {
  const s = { key: null as string | null, rows: new Map<string, { poll: string; key: string; sealed: string; status: string; answer?: string }>(), n: 0, publicCalls: [] as RequestInit[] };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const f = async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url).slice(API.length);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
    const method = init?.method ?? 'GET';
    if (path.startsWith('/request')) s.publicCalls.push(init ?? {});
    if (path === '/request/open') return json(200, { open: !!s.key, key: s.key });
    if (path === '/request' && method === 'POST') {
      if (!s.key) return json(403, { error: 'closed' });
      const id = `r${String(++s.n).padStart(23, '0')}`;
      s.rows.set(id, { poll: `p${'x'.repeat(42)}${s.n}`.slice(0, 43), key: s.key, sealed: body['sealed']!, status: 'pending' });
      return json(201, { request: { id, poll: s.rows.get(id)!.poll } });
    }
    if (path === '/request/status' || path === '/request/forget') {
      const r = s.rows.get(body['id']!);
      if (!r || r.poll !== body['poll']) return json(404, { error: 'notFound' });
      if (path === '/request/forget') {
        s.rows.delete(body['id']!);
        return json(200, {});
      }
      return json(200, { status: r.status, answer: r.status === 'answered' ? r.answer : null });
    }
    if (path === '/hosting/requests/key') {
      s.key = body['key']!;
      return json(200, { key: s.key });
    }
    if (path === '/hosting/requests') return json(200, { key: s.key, requests: [...s.rows].filter(([, r]) => r.status === 'pending').map(([id, r]) => ({ id, key: r.key, sealed: r.sealed, createdAt: 1_798_000_000 })) });
    if (path === '/hosting/invites') return json(201, { invite: { id: 1, url: `https://cloud.example.org/index.php/apps/triangulair/web/join#${INVITE}`, label: body['label'], expiresAt: 1_799_000_000 } });
    const m = /^\/hosting\/requests\/([a-z0-9]+)(\/answer)?$/.exec(path);
    if (m) {
      const r = s.rows.get(m[1]!)!;
      if (m[2]) Object.assign(r, { status: 'answered', answer: body['answer'], sealed: '' });
      else Object.assign(r, { status: 'refused', sealed: '' });
      return json(200, {});
    }
    return json(404, {});
  };
  return { s, f };
}

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe('account requests', () => {
  it('closed until an administrator registers a key; sealed to it; accepted, the page opens the invitation', async () => {
    const { s, f } = server();
    expect(await requestsOpen(API, f)).toBeNull();
    const secret = await registerRequestsKey(API, 'csrf', f);
    const key = await requestsOpen(API, f);
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const kv = memory();
    const sent = await sendAccountRequest(API, key!, 'Zoé', 'From the bakery map', { fetch: f, kv });
    expect(sent.ok).toBe(true);
    // The server only gets sealed bytes: no pseudonym, no message.
    const row = [...s.rows.values()][0]!;
    expect(row.sealed).not.toContain('bakery map');
    expect(row.sealed).not.toContain(btoa('From the bakery map').slice(0, 16));
    // Public calls never carry the browser's Nextcloud session.
    expect(s.publicCalls.every((c) => c.credentials === 'omit' || c.credentials === undefined)).toBe(true);
    const kept = keptRequest(kv)!;
    expect(await pollAccountRequest(API, kept, f)).toEqual({ kind: 'pending' });

    const v = (await listAccountRequests(API, 'csrf', secret, f))!;
    expect(v.mine).toBe(true);
    expect(v.requests[0]!.request).toMatchObject({ pseudo: 'Zoé', message: 'From the bakery map' });
    // Another device's secret cannot open it.
    const other = (await listAccountRequests(API, 'csrf', null, f))!;
    expect(other.requests[0]!.request).toBeNull();

    await acceptAccountRequest(API, 'csrf', v.requests[0] as never, f);
    expect(await pollAccountRequest(API, kept, f)).toEqual({ kind: 'invited', token: INVITE });
    await withdrawAccountRequest(API, kept, { fetch: f, kv });
    expect(keptRequest(kv)).toBeNull();
    expect(s.rows.size).toBe(0);
  });

  it('refused: the page says so; a pseudonym is required', async () => {
    const { f } = server();
    const secret = await registerRequestsKey(API, 'csrf', f);
    const key = (await requestsOpen(API, f))!;
    expect(await sendAccountRequest(API, key, '  ', '', { fetch: f, kv: memory() })).toEqual({ ok: false, problem: 'invalid' });
    const kv = memory();
    await sendAccountRequest(API, key, 'Marc', '', { fetch: f, kv });
    const v = (await listAccountRequests(API, 'csrf', secret, f))!;
    await refuseAccountRequest(API, 'csrf', v.requests[0]!.id, f);
    expect(await pollAccountRequest(API, keptRequest(kv)!, f)).toEqual({ kind: 'refused' });
  });

  it('from a community map: the map is named inside the sealed request; accepted with it, the answer carries the admission ticket, kept for the new account', async () => {
    const { s, f } = server();
    const secret = await registerRequestsKey(API, 'csrf', f);
    const key = (await requestsOpen(API, f))!;
    const map = `community:${'M'.repeat(22)}`;
    const kv = memory();
    await sendAccountRequest(API, key, 'Zoé', '', { fetch: f, kv, map });
    expect([...s.rows.values()][0]!.sealed).not.toContain('community');
    const v = (await listAccountRequests(API, 'csrf', secret, f))!;
    expect(v.requests[0]!.request?.map).toBe(map);
    const ticket = 'T'.repeat(43);
    await acceptAccountRequest(API, 'csrf', v.requests[0] as never, f, ticket);
    const r = await pollAccountRequest(API, keptRequest(kv)!, f);
    expect(r).toEqual({ kind: 'invited', token: INVITE, map, adm: ticket });
  });
});
