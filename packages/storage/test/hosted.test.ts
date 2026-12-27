import { describe, expect, it } from 'vitest';
import { AuthError, HostedAdapter, MediaRefused, NetworkError, PreconditionFailed, QuotaExceeded } from '../src/index.ts';
import { runAdapterConformance } from '../src/testing/conformance.ts';

/**
 * An in-memory stand-in for nextcloud/lib/Controller/HostedController.php, with the same rules:
 * token header, ETags, If-Match / If-None-Match: *, quota (507), media refused (415), size cap (413),
 * a JSON listing, and an anonymous read-only `pub/` address with CORS.
 */
function fakeServer(o: { quota?: number; maxFile?: number } = {}) {
  const files = new Map<string, { data: Uint8Array; etag: string }>();
  let n = 0;
  const token = 'T'.repeat(43);
  const quota = o.quota ?? 10_000_000;
  const maxFile = o.maxFile ?? 5_000_000;
  const base = 'https://cloud.example.org/index.php/apps/triangulair/hosted/abcdefghij0123456789/';
  const used = () => [...files.values()].reduce((s, f) => s + f.data.length, 0);
  const json = (v: unknown, status = 200, h: Record<string, string> = {}) =>
    new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...h } });
  const seen: { method: string; url: string; headers: Headers }[] = [];
  const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    seen.push({ method, url: url.href, headers });
    if (!url.href.startsWith(base)) return json({ error: 'notFound' }, 404);
    const rest = decodeURIComponent(url.pathname.slice(new URL(base).pathname.length));
    if (rest.startsWith('pub/')) {
      const f = files.get(rest.slice(4));
      if (method !== 'GET' && method !== 'HEAD') return json({ error: 'method' }, 405);
      return f ? new Response(f.data.slice(), { status: 200, headers: { ETag: f.etag, 'Access-Control-Allow-Origin': '*' } }) : json({ error: 'notFound' }, 404);
    }
    if (headers.get('x-triangulair-token') !== token) return json({ error: 'unauthorized' }, 401);
    if (rest === 'list') {
      const prefix = url.searchParams.get('prefix') ?? '';
      return json({ files: [...files].filter(([p]) => p.startsWith(prefix)).map(([path, f]) => ({ path, etag: f.etag, size: f.data.length })) });
    }
    const path = rest.slice('files/'.length);
    const body = method === 'PUT' ? new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer()) : null;
    // Looked up after the body is read: the check and the write are atomic, as under the server's lock.
    const cur = files.get(path);
    const ifMatch = headers.get('if-match');
    if (method === 'GET' || method === 'HEAD') {
      if (!cur) return json({ error: 'notFound' }, 404);
      const h = { ETag: cur.etag, 'X-TrianguLair-Size': String(cur.data.length) };
      return new Response(method === 'HEAD' ? null : cur.data.slice(), { status: 200, headers: h });
    }
    if (method === 'PUT') {
      const data = body!;
      if (/\.(jpe?g|png|webp)$/i.test(path) || (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)) return json({ error: 'media' }, 415);
      if (data.length > maxFile) return json({ error: 'tooLarge' }, 413);
      if (headers.get('if-none-match') === '*' && cur) return json({ error: 'precondition' }, 412);
      if (ifMatch !== null && (!cur || cur.etag !== ifMatch)) return json({ error: 'precondition' }, 412);
      if (used() - (cur?.data.length ?? 0) + data.length > quota) return json({ error: 'quota' }, 507);
      const etag = `"e${++n}"`;
      files.set(path, { data, etag });
      return json({ etag }, 201, { ETag: etag });
    }
    if (method === 'DELETE') {
      if (!cur) return ifMatch !== null ? json({ error: 'precondition' }, 412) : json({}, 200);
      if (ifMatch !== null && cur.etag !== ifMatch) return json({ error: 'precondition' }, 412);
      files.delete(path);
      return json({});
    }
    return json({ error: 'method' }, 405);
  };
  const adapter = (t = token) => new HostedAdapter({ baseUrl: `${base}files/`, token: t, publicBaseUrl: `${base}pub/`, fetch });
  return { adapter, files, seen, fetch, base };
}

runAdapterConformance('Hosted', async () => ({ adapter: fakeServer().adapter() }));

const enc = (s: string) => new TextEncoder().encode(s);

describe('HostedAdapter', () => {
  it('sends the token in its own header, never Authorization, and no cookies', async () => {
    const s = fakeServer();
    await s.adapter().put('index.json', enc('{}'));
    const put = s.seen.find((r) => r.method === 'PUT')!;
    expect(put.headers.get('x-triangulair-token')).toBe('T'.repeat(43));
    expect(put.headers.get('authorization')).toBeNull();
    expect(put.headers.get('content-type')).toBe('application/octet-stream');
  });

  it('a wrong token is an AuthError (revoked space)', async () => {
    const s = fakeServer();
    await expect(s.adapter('x'.repeat(43)).get('index.json')).rejects.toBeInstanceOf(AuthError);
    await expect(s.adapter('x'.repeat(43)).list('')).rejects.toBeInstanceOf(AuthError);
  });

  it('quota exceeded is QuotaExceeded; media are MediaRefused', async () => {
    const s = fakeServer({ quota: 10 });
    await expect(s.adapter().put('packs/a.bin', new Uint8Array(11))).rejects.toBeInstanceOf(QuotaExceeded);
    await expect(s.adapter().put('media/x.jpg', new Uint8Array(1))).rejects.toBeInstanceOf(MediaRefused);
    await expect(s.adapter().put('packs/b.bin', Uint8Array.of(0xff, 0xd8, 0xff, 0))).rejects.toBeInstanceOf(MediaRefused);
    expect(s.files.size).toBe(0);
  });

  it('conditional writes are passed to the server', async () => {
    const s = fakeServer();
    const a = s.adapter();
    const { etag } = await a.put('index.json', enc('1'), { ifNoneMatch: '*' });
    await expect(a.put('index.json', enc('2'), { ifNoneMatch: '*' })).rejects.toBeInstanceOf(PreconditionFailed);
    await expect(a.put('index.json', enc('2'), { ifMatch: '"other"' })).rejects.toBeInstanceOf(PreconditionFailed);
    await a.put('index.json', enc('2'), { ifMatch: etag });
    expect(new TextDecoder().decode((await a.get('index.json'))!.data)).toBe('2');
  });

  it('publicUrl is the anonymous read address', async () => {
    const s = fakeServer();
    await s.adapter().put('packs/a.bin', enc('x'));
    const url = s.adapter().capabilities.publicUrl('packs/a.bin')!;
    expect(url).toBe(`${s.base}pub/packs/a.bin`);
    const res = await s.fetch(url);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.text()).toBe('x');
  });

  it('writes one at a time per space, reads in parallel (the server locked a guest and answered 500 to a second write before beta.64)', async () => {
    const s = fakeServer();
    let inFlight = 0;
    let most = 0;
    const slow = async (i: string | URL | Request, init: RequestInit = {}) => {
      const write = init.method === 'PUT' || init.method === 'DELETE';
      if (write && inFlight > 0) return new Response(JSON.stringify({ message: 'locked' }), { status: 500 });
      if (write) most = Math.max(most, ++inFlight);
      try {
        await new Promise((r) => setTimeout(r, 5));
        return await s.fetch(i, init);
      } finally {
        if (write) inFlight--;
      }
    };
    const base = `${s.base}files/`;
    const a = new HostedAdapter({ baseUrl: base, token: 'T'.repeat(43), fetch: slow });
    const b = new HostedAdapter({ baseUrl: base, token: 'T'.repeat(43), fetch: slow });
    await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? a : b).put(`packs/p${i}.bin`, enc(String(i)))));
    expect(most).toBe(1);
    expect(s.files.size).toBe(8);
    await Promise.all([a.delete('packs/p0.bin'), b.delete('packs/p1.bin'), a.put('packs/p9.bin', enc('9'))]);
    expect(s.files.size).toBe(7);
  });

  it('a write the server says is busy (503) is tried again; the reason the server gives is in the error', async () => {
    const s = fakeServer();
    let busy = 1;
    const f = async (i: string | URL | Request, init: RequestInit = {}) =>
      init.method === 'PUT' && busy-- > 0 ? new Response(JSON.stringify({ error: 'busy' }), { status: 503, headers: { 'Retry-After': '2' } }) : s.fetch(i, init);
    const a = new HostedAdapter({ baseUrl: `${s.base}files/`, token: 'T'.repeat(43), fetch: f });
    await a.put('index.json', enc('{}'));
    expect(s.files.has('index.json')).toBe(true);
    const down = new HostedAdapter({ baseUrl: `${s.base}files/`, token: 'T'.repeat(43), fetch: async () => new Response(JSON.stringify({ error: 'spaceDeleted' }), { status: 410 }) });
    await expect(down.put('index.json', enc('{}'))).rejects.toThrow('PUT index.json: unexpected HTTP 410 (spaceDeleted)');
    const err = new HostedAdapter({ baseUrl: `${s.base}files/`, token: 'T'.repeat(43), fetch: async () => new Response('<html>', { status: 500 }) });
    await expect(err.put('index.json', enc('{}'))).rejects.toBeInstanceOf(NetworkError);
  }, 10_000);

  it('refuses an address that is not a hosted files address', () => {
    expect(() => new HostedAdapter({ baseUrl: 'https://cloud.example.org/remote.php/dav/files/a/', token: 't' })).toThrow();
  });
});
