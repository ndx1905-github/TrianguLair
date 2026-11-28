import { describe, expect, it } from 'vitest';

import { CHECK_ORIGIN, checkPublicFile } from './publicFileCheck';

const FILE = 'https://cloud.example.org/public.php/dav/files/AbC123/public/lists.geojson';
const geo = (lists: string[]) =>
  JSON.stringify({ type: 'FeatureCollection', features: lists.map((list, i) => ({ type: 'Feature', id: `${list}/${i}`, geometry: { type: 'Point', coordinates: [2, 48] }, properties: { list } })) });

/** A fetch that records what it was asked and answers `res`. */
function fake(res: Response | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (res instanceof Error) throw res;
    return res;
  };
  return { f, calls };
}

describe('checking the public file like a stranger', () => {
  it('asks without credentials, cookies or cache; the phone apps present a foreign origin', async () => {
    const { f, calls } = fake(new Response(geo(['L1', 'L1', 'L2']), { status: 200, headers: { 'Access-Control-Allow-Origin': '*' } }));
    const r = await checkPublicFile(FILE, 'L1', { fetch: f, web: false });
    expect(r).toEqual({ file: { kind: 'ok', places: 2 }, anyOrigin: true, umap: true });
    const init = calls[0]!.init;
    expect(calls[0]!.url).toBe(FILE);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('omit');
    expect(init.cache).toBe('no-store');
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBeUndefined();
    expect(h.Origin).toBe(CHECK_ORIGIN);
  });

  it('phone apps: readable, but no CORS for other web pages', async () => {
    const { f } = fake(new Response(geo(['L1']), { status: 200 }));
    expect(await checkPublicFile(FILE, 'L1', { fetch: f, web: false })).toEqual({ file: { kind: 'ok', places: 1 }, anyOrigin: false, umap: true });
    // Only the app's own origin allowed (the guide's owner rule, not the public one).
    const { f: f2 } = fake(new Response(geo(['L1']), { status: 200, headers: { 'Access-Control-Allow-Origin': 'https://triangulair.example.org' } }));
    expect((await checkPublicFile(FILE, 'L1', { fetch: f2, web: false })).anyOrigin).toBe(false);
    // A server that echoes any origin back counts.
    const { f: f3 } = fake(new Response(geo(['L1']), { status: 200, headers: { 'Access-Control-Allow-Origin': CHECK_ORIGIN } }));
    expect((await checkPublicFile(FILE, 'L1', { fetch: f3, web: false })).anyOrigin).toBe(true);
  });

  it('web: the browser sets the Origin itself and hides the CORS header', async () => {
    const { f, calls } = fake(new Response(geo([]), { status: 200 }));
    const r = await checkPublicFile(FILE, 'L1', { fetch: f, web: true });
    expect(r).toEqual({ file: { kind: 'ok', places: 0 }, anyOrigin: null, umap: true });
    expect((calls[0]!.init.headers as Record<string, string>).Origin).toBeUndefined();
  });

  it('a password, a missing file, a login page, an error, no answer', async () => {
    const run = async (res: Response | Error, web = false) => (await checkPublicFile(FILE, 'L1', { fetch: fake(res).f, web })).file;
    expect(await run(new Response('', { status: 401 }))).toEqual({ kind: 'auth', status: 401 });
    expect(await run(new Response('', { status: 403 }))).toEqual({ kind: 'auth', status: 403 });
    expect(await run(new Response('', { status: 404 }))).toEqual({ kind: 'missing' });
    expect(await run(new Response('<html>Log in</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))).toEqual({ kind: 'notGeojson', status: 200 });
    expect(await run(new Response('{"type":"Feature"}', { status: 200 }))).toEqual({ kind: 'notGeojson', status: 200 });
    expect(await run(new Response('', { status: 502 }))).toEqual({ kind: 'http', status: 502 });
    const down = await checkPublicFile(FILE, 'L1', { fetch: fake(new TypeError('Failed to fetch')).f, web: true });
    expect(down).toEqual({ file: { kind: 'unreachable' }, anyOrigin: null, umap: true });
  });

  it('flags addresses that uMap’s server cannot reach', async () => {
    const { f } = fake(new Response(geo(['L1']), { status: 200 }));
    expect((await checkPublicFile('http://192.168.1.20/dav/public/lists.geojson', 'L1', { fetch: f, web: false })).umap).toBe(false);
  });
});
