import { describe, expect, it } from 'vitest';
import { AbortError, HttpError, InvalidArgumentError, NetworkError, RateLimitedError } from '../src/errors.ts';
import { MemoryCache } from '../src/http/cache.ts';
import { OverpassClient, OverpassRuntimeError, buildAroundQuery, buildBBoxesQuery, buildElementsQuery, parseOverpassStatus } from '../src/overpass.ts';
import { fakeClock, fakeFetch, fixture, json, testHttp } from './support/fake.ts';

const A = 'https://overpass-a.test/api/interpreter';
const B = 'https://overpass-b.test/api/interpreter';
const C = 'https://overpass-c.test/api/interpreter';
const center = { lat: 48.859, lon: 2.362 };

const decode = (body: string | undefined) => decodeURIComponent((body ?? '').replace(/^data=/, ''));

describe('query builders', () => {
  it('around query: named POIs, center for ways, capped output', () => {
    expect(buildAroundQuery(center, 150)).toBe(
      [
        '[out:json][timeout:25];',
        'nwr(around:150,48.859,2.362)[name][~"^(amenity|shop|tourism|leisure|historic|craft|office|natural)$"~"."];',
        'out tags center qt 500;',
      ].join('\n'),
    );
  });

  it('elements query groups and sorts ids by type', () => {
    expect(
      buildElementsQuery([
        { type: 'way', id: 5 },
        { type: 'node', id: 3 },
        { type: 'node', id: 1 },
        { type: 'relation', id: 9 },
        { type: 'node', id: 3 },
      ]),
    ).toBe('[out:json][timeout:25];\n(node(id:1,3);way(id:5);rel(id:9););\nout meta center;');
  });

  it('refuses invalid input instead of injecting it into QL', () => {
    expect(() => buildAroundQuery({ lat: Number.NaN, lon: 0 }, 10)).toThrow(InvalidArgumentError);
    expect(() => buildElementsQuery([{ type: 'node', id: -1 }])).toThrow(InvalidArgumentError);
    expect(() => buildElementsQuery([{ type: 'node);out;' as 'node', id: 1 }])).toThrow(InvalidArgumentError);
  });
});

describe('OverpassClient against recorded responses', () => {
  it('nearby: POSTs the query, drops non-places, sorts by distance', async () => {
    const ff = fakeFetch().on('around', fixture('overpass/nearby-marais.json'));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A] });
    const places = await client.nearby(center, { radius: 150 });

    expect(ff.calls[0]).toMatchObject({ url: A, method: 'POST' });
    expect(ff.calls[0]!.headers['content-type']).toContain('application/x-www-form-urlencoded');
    expect(decode(ff.calls[0]!.body)).toContain('nwr(around:150,48.859,2.362)');

    const names = places.map((p) => p.name);
    expect(names).not.toContain('Parking Saint-Gilles');
    expect(names[0]).toBe('Café Pendule');
    for (let i = 1; i < places.length; i++) expect(places[i]!.distance).toBeGreaterThanOrEqual(places[i - 1]!.distance);
    expect(places.find((p) => p.ref.type === 'way')?.category).toBe('museum');
  });

  it('nearby honors limit and caches the answer', async () => {
    const ff = fakeFetch().on('around', fixture('overpass/nearby-marais.json'));
    const clock = fakeClock();
    const client = new OverpassClient({ http: testHttp(ff, { clock, cache: new MemoryCache({ now: clock.now }) }), endpoints: [A] });
    expect(await client.nearby(center, { limit: 3 })).toHaveLength(3);
    await client.nearby(center, { limit: 3 });
    expect(ff.calls).toHaveLength(1);
  });

  it('getPlace returns a normalized card with meta', async () => {
    const ff = fakeFetch().on('node(id:9123456702)', fixture('overpass/element-restaurant.json'));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A] });
    const p = await client.getPlace({ type: 'node', id: 9123456702 });
    expect(p).toMatchObject({ name: 'Trattoria Da Lucia', version: 5, address: { country: 'FR' } });
  });

  it('getElements reports missing elements and batches the ids', async () => {
    const ff = fakeFetch()
      .on('node(id:9123456702,9123456720)', fixture('overpass/elements-refresh.json'))
      .on('node(id:9123456730)', fixture('overpass/empty.json'));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A] });
    const r = await client.getElements(
      [
        { type: 'node', id: 9123456702 },
        { type: 'node', id: 9123456720 },
        { type: 'node', id: 9123456730 },
      ],
      { batchSize: 2 },
    );
    expect(ff.calls).toHaveLength(2);
    expect(r.found.has('node/9123456702')).toBe(true);
    expect(r.missing).toEqual([{ type: 'node', id: 9123456730 }]);
    expect(r.dataTimestamp).toBe('2026-10-25T06:41:12Z');
  });

  it('fails over to the next endpoint on 429 and on runtime errors, without caching errors', async () => {
    const ff = fakeFetch()
      .on((c) => c.url === A, new Response('Too Many Requests', { status: 429 }), 1)
      .on((c) => c.url === A, fixture('overpass/runtime-error.json'), 1)
      .on((c) => c.url === B, fixture('overpass/nearby-marais.json'));
    const clock = fakeClock();
    const cache = new MemoryCache({ now: clock.now });
    const client = new OverpassClient({ http: testHttp(ff, { clock, cache }), endpoints: [A, B] });
    const interpreter = () => ff.calls.map((c) => c.url).filter((u) => u.endsWith('/interpreter'));
    expect((await client.nearby(center)).length).toBeGreaterThan(0);
    expect(interpreter()).toEqual([A, B]);
    // The 429 had no Retry-After: A's /api/status is asked when its next slot frees.
    expect(ff.calls.map((c) => c.url)).toContain('https://overpass-a.test/api/status');
    // Cached under an endpoint-independent key: served from cache next time.
    await client.nearby(center);
    expect(interpreter()).toHaveLength(2);

    // A failed lately: B is asked first, A only when B fails.
    await client.nearby({ lat: 48.86, lon: 2.36 });
    expect(interpreter()).toEqual([A, B, B]);
    // After its cooldown, A first again.
    clock.advance(120_000);
    await client.nearby({ lat: 48.861, lon: 2.361 });
    expect(interpreter()).toEqual([A, B, B, A, B]);
  });

  it('throws OverpassRuntimeError on a timed-out query when no endpoint is left', async () => {
    const ff = fakeFetch().on('around', fixture('overpass/runtime-error.json'));
    const client = new OverpassClient({ http: testHttp(ff, { maxRetries: 0 }), endpoints: [A] });
    await expect(client.nearby(center)).rejects.toBeInstanceOf(OverpassRuntimeError);
  });

  it('surfaces RateLimitedError after the last endpoint', async () => {
    const ff = fakeFetch().on('around', new Response('', { status: 429 }));
    const client = new OverpassClient({ http: testHttp(ff, { maxRetries: 0 }), endpoints: [A, B] });
    await expect(client.nearby(center)).rejects.toBeInstanceOf(RateLimitedError);
  });

  it('does not fail over when the caller aborts', async () => {
    const ff = fakeFetch().on('around', () => new Promise<Response>(() => {}));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A, B] });
    const ac = new AbortController();
    const p = client.nearby(center, { signal: ac.signal });
    await new Promise((r) => setTimeout(r, 0));
    ac.abort();
    await expect(p).rejects.toBeInstanceOf(AbortError);
    expect(ff.calls.map((c) => c.url)).toEqual([A]);
  });

  it('refuses too large areas', async () => {
    const client = new OverpassClient({ http: testHttp(fakeFetch()), endpoints: [A] });
    await expect(client.inBBox({ south: 48, west: 2, north: 49, east: 3 })).rejects.toBeInstanceOf(InvalidArgumentError);
  });

  it('inBBox sorts by distance from the given center', async () => {
    const ff = fakeFetch().on('nwr(48.858', fixture('overpass/nearby-marais.json'));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A] });
    const places = await client.inBBox(
      { south: 48.858, west: 2.36, north: 48.861, east: 2.365 },
      { center: { lat: 48.8601, lon: 2.3633 } },
    );
    expect(places[0]!.name).toBe('Fromagerie Martin');
  });
});

describe('inBBoxes (bulk, fail fast)', () => {
  const box1 = { south: 48.858, west: 2.36, north: 48.861, east: 2.365 };
  const box2 = { south: 45.76, west: 4.83, north: 45.765, east: 4.836 };

  it('one query for several bboxes: their named elements, then one clause per kind of place (no natural=*), capped output', () => {
    expect(buildBBoxesQuery([box1, box2], 25, 3000)).toBe(
      [
        '[out:json][timeout:25];',
        '(',
        'nwr(48.858,2.36,48.861,2.365)[name];',
        'nwr(45.76,4.83,45.765,4.836)[name];',
        ')->.n;',
        '(nwr.n[amenity];nwr.n[shop];nwr.n[tourism];nwr.n[leisure];nwr.n[historic];nwr.n[craft];nwr.n[office];);',
        'out center tags qt 3000;',
      ].join('\n'),
    );
  });

  it('returns the places of every bbox and whether the answer hit the cap', async () => {
    const ff = fakeFetch().on('nwr(45.76', fixture('overpass/nearby-marais.json'));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A] });
    const r = await client.inBBoxes([box1, box2]);
    expect(ff.calls).toHaveLength(1);
    expect(r.places.map((p) => p.name)).toContain('Fromagerie Martin');
    expect(r.places.map((p) => p.name)).not.toContain('Parking Saint-Gilles');
    expect(r.truncated).toBe(false);
    const capped = await client.inBBoxes([box1, box2], { limit: 2, cache: 'no-store' });
    expect(capped.truncated).toBe(true);
  });

  it('refuses too many or too large bboxes', async () => {
    const client = new OverpassClient({ http: testHttp(fakeFetch()), endpoints: [A] });
    await expect(client.inBBoxes([{ south: 48, west: 2, north: 49, east: 3 }])).rejects.toBeInstanceOf(InvalidArgumentError);
    await expect(client.inBBoxes(Array.from({ length: 51 }, () => box1))).rejects.toBeInstanceOf(InvalidArgumentError);
  });

  it('lanes start on different endpoints', async () => {
    const ff = fakeFetch().on('interpreter', fixture('overpass/empty.json'));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A, B, C] });
    await Promise.all([client.inBBoxes([box1], { lane: 0 }), client.inBBoxes([box2], { lane: 1 })]);
    expect(ff.calls.map((c) => c.url).sort()).toEqual([A, B]);
  });

  it('a 502, 429, timeout or HTML page moves to the next endpoint at once, without retrying the same one', async () => {
    const clock = fakeClock();
    const ff = fakeFetch()
      .on((c) => c.url === A, new Response('<html>Bad Gateway</html>', { status: 502 }))
      .on((c) => c.url === B, () => json('<html>busy</html>'))
      .on((c) => c.url === C, fixture('overpass/nearby-marais.json'));
    const client = new OverpassClient({ http: testHttp(ff, { clock }), endpoints: [A, B, C] });
    const r = await client.inBBoxes([box1]);
    expect(r.places.length).toBeGreaterThan(0);
    expect(ff.calls.map((c) => c.url)).toEqual([A, B, C]);
    // No backoff sleep between endpoints.
    expect(clock.sleeps.filter((ms) => ms > 1000)).toEqual([]);
    // A and B failed: the next bulk query starts on C, even on lane 0.
    await client.inBBoxes([box2]);
    expect(ff.calls.map((c) => c.url)).toEqual([A, B, C, C]);
    // After the cooldown, A is tried first again.
    clock.advance(60_000);
    await client.inBBoxes([box1], { cache: 'no-store', limit: 7 });
    expect(ff.calls.slice(4).map((c) => c.url)).toEqual([A, B, C]);
  });

  it('a request that hangs times out after the bulk timeout and fails over', async () => {
    const ff = fakeFetch()
      .on((c) => c.url === A, () => new Promise<Response>(() => {}))
      .on((c) => c.url === B, fixture('overpass/empty.json'));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A, B] });
    const r = await client.inBBoxes([box1], { timeoutMs: 20 });
    expect(r.places).toEqual([]);
    expect(ff.calls.map((c) => c.url)).toEqual([A, B]);
  });

  it('throws when every endpoint failed; a bad query (400) does not fail over', async () => {
    const ff = fakeFetch().on('interpreter', new Response('', { status: 504 }));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A, B] });
    await expect(client.inBBoxes([box1])).rejects.toMatchObject({ status: 504 });
    expect(ff.calls).toHaveLength(2);
    const bad = fakeFetch().on('interpreter', new Response('syntax', { status: 400 }));
    const c2 = new OverpassClient({ http: testHttp(bad), endpoints: [A, B] });
    await expect(c2.inBBoxes([box1])).rejects.toMatchObject({ status: 400 });
    expect(bad.calls).toHaveLength(1);
  });
});

describe('busy servers, CORS, /api/status', () => {
  const box = { south: 48.858, west: 2.36, north: 48.861, east: 2.365 };

  it('reads /api/status: slots now, or seconds until the next one', () => {
    expect(parseOverpassStatus('Connected as: 1\nRate limit: 2\n2 slots available now.\nCurrently running queries')).toEqual({ slotsNow: 2, waitMs: 0 });
    expect(
      parseOverpassStatus('Rate limit: 2\nSlot available after: 2026-12-06T10:00:12Z, in 12 seconds.\nSlot available after: 2026-12-06T10:00:40Z, in 40 seconds.\n'),
    ).toEqual({ slotsNow: 0, waitMs: 12_000 });
    expect(parseOverpassStatus('<html>oops</html>')).toBeNull();
  });

  it('a 429 without Retry-After: the endpoint is paused until /api/status says a slot frees', async () => {
    const clock = fakeClock();
    const ff = fakeFetch()
      .on((c) => c.url === A, new Response('Too Many Requests', { status: 429 }), 1)
      .on((c) => c.url.endsWith('/api/status'), () => new Response('Rate limit: 2\nSlot available after: 2026-12-06T10:00:12Z, in 12 seconds.\n', { status: 200 }))
      .on('interpreter', fixture('overpass/empty.json'));
    const client = new OverpassClient({ http: testHttp(ff, { clock }), endpoints: [A, B] });
    await client.inBBoxes([box]);
    await client.waitForSlot(A);
    expect(client['http'].limiter('overpass', A).pausedUntilMs).toBeGreaterThanOrEqual(clock.now() + 11_000);
  });

  it('a 429 with Retry-After pauses that endpoint for that long', async () => {
    const clock = fakeClock();
    const ff = fakeFetch()
      .on((c) => c.url === A, new Response('busy', { status: 429, headers: { 'Retry-After': '20' } }), 1)
      .on('interpreter', fixture('overpass/empty.json'));
    const client = new OverpassClient({ http: testHttp(ff, { clock }), endpoints: [A, B] });
    await client.inBBoxes([box]);
    expect(client['http'].limiter('overpass', A).pausedUntilMs).toBeGreaterThanOrEqual(clock.now() + 14_000);
    expect(ff.calls.map((c) => c.url)).toEqual([A, B]);
  });

  it('an endpoint paused by a 429 is skipped, never waited for, while another can answer', async () => {
    const clock = fakeClock();
    const ff = fakeFetch()
      .on((c) => c.url === A, new Response('busy', { status: 429, headers: { 'Retry-After': '30' } }), 1)
      .on('interpreter', fixture('overpass/empty.json'));
    const client = new OverpassClient({ http: testHttp(ff, { clock }), endpoints: [A, B] });
    await client.inBBoxes([box]);
    clock.advance(5_000);
    await client.inBBoxes([box], { cache: 'no-store', limit: 9 });
    await client.nearbyFast(center, { cache: 'no-store' });
    expect(ff.calls.map((c) => c.url)).toEqual([A, B, B, B]);
    expect(clock.sleeps.filter((ms) => ms > 2000)).toEqual([]);
  });

  it('an endpoint the browser cannot reach (CORS refused) while another answers is set aside for long', async () => {
    const clock = fakeClock();
    const ff = fakeFetch()
      .on((c) => c.url === A, () => Promise.reject(new TypeError('Failed to fetch')))
      .on('interpreter', fixture('overpass/empty.json'));
    const client = new OverpassClient({ http: testHttp(ff, { clock }), endpoints: [A, B] });
    // B answers first (the network works), then A fails with a network error.
    await client.inBBoxes([box], { lane: 1 });
    await client.inBBoxes([box], { lane: 0, cache: 'no-store', limit: 9 });
    expect(ff.calls.map((c) => c.url)).toEqual([B, A, B]);
    // Ten minutes later A is still set aside (a busy server would be tried again after minutes).
    clock.advance(10 * 60_000);
    await client.inBBoxes([box], { lane: 0, cache: 'no-store', limit: 8 });
    expect(ff.calls.map((c) => c.url)).toEqual([B, A, B, B]);
  });

  it('a 504 from every endpoint is a server failure (HttpError), not a network one', async () => {
    const ff = fakeFetch().on('interpreter', new Response('Gateway Timeout', { status: 504 }));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A, B] });
    const e = await client.inBBoxes([box]).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect(e).not.toBeInstanceOf(NetworkError);
  });
});
