// SPDX-License-Identifier: MPL-2.0
/**
 * How many requests, and how long, matching a large scattered import takes
 * (spec "Importing your places", network). Invented places and POIs only.
 */
import { describe, expect, it } from 'vitest';

import { FETCH_RULES, matchPlaces, osmLookupFromClient, type BBoxLike, type ImportedPlace, type OsmCandidate, type OsmClientLike, type OsmLookup } from '../src/index.ts';

/** Deterministic pseudo-random numbers (mulberry32). */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SYL = ['ba', 'ko', 'ri', 'mu', 'te', 'sa', 'lo', 'vi', 'ne', 'du', 'fa', 'gi', 'po', 'xe', 'zu', 'ha'];
/** An invented, distinct name per index (three words of syllables). */
function nameOf(i: number): string {
  const w = (n: number) => SYL[n % 16]! + SYL[(n >> 4) % 16]! + SYL[(n * 7 + 3) % 16]!;
  return `${w(i).replace(/^./, (c) => c.toUpperCase())} ${w(i * 31 + 5)} ${w(i * 131 + 11)}`;
}

/** `n` places spread over `cities` invented towns (within ±3 km of each center), and one OSM POI per place, 11 m away. */
function scattered(n: number, cities: number, seed = 7): { places: ImportedPlace[]; pois: OsmCandidate[] } {
  const r = rng(seed);
  const centers = Array.from({ length: cities }, () => ({ lat: 43 + r() * 7, lon: -1 + r() * 8 }));
  const places: ImportedPlace[] = [];
  const pois: OsmCandidate[] = [];
  for (let i = 0; i < n; i++) {
    const c = centers[i % cities]!;
    const lat = c.lat + (r() - 0.5) * 0.054;
    const lon = c.lon + (r() - 0.5) * 0.076;
    const name = nameOf(i);
    places.push({ key: `p${i}`, name, lat, lon, tags: [], ids: {} });
    pois.push({ ref: { type: 'node', id: 1000 + i }, name, lat: lat + 0.0001, lon, category: 'amenity=restaurant' });
  }
  return { places, pois };
}

const inside = (b: BBoxLike, c: { lat: number; lon: number }) => c.lat >= b.south && c.lat <= b.north && c.lon >= b.west && c.lon <= b.east;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface FakeOptions {
  latencyMs?: number;
  /** Fails a request (by its 1-based number) or every request of a lane. */
  fail?: (n: number, lane: number) => boolean;
  /** Element cap: more candidates than this → truncated answer. */
  cap?: number;
}

function fakeLookup(pois: OsmCandidate[], o: FakeOptions = {}) {
  const stats = { requests: 0, boxes: 0, inFlight: 0, maxInFlight: 0, lanes: new Set<number>(), largestKm2: 0 };
  const lookup: OsmLookup = {
    async inBBox() {
      throw new Error('the bulk query must be used');
    },
    async inBBoxes(boxes, { lane = 0 }) {
      const n = ++stats.requests;
      stats.boxes += boxes.length;
      stats.lanes.add(lane);
      stats.inFlight++;
      stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
      try {
        await sleep(o.latencyMs ?? 20);
        if (o.fail?.(n, lane)) throw new Error('502 Bad Gateway');
        const found = pois.filter((c) => boxes.some((b) => inside(b, c)));
        const cap = o.cap ?? Infinity;
        return { candidates: found.slice(0, cap), truncated: found.length >= cap };
      } finally {
        stats.inFlight--;
      }
    },
  };
  return { lookup, stats };
}

describe('matching speed: 1,000 places over 300 towns', () => {
  const { places, pois } = scattered(1000, 300);

  it('takes at most 80 requests, three at a time, and every place is matched', async () => {
    const { lookup, stats } = fakeLookup(pois, { latencyMs: 40 });
    const progress: number[] = [];
    const t0 = Date.now();
    const m = await matchPlaces(places, lookup, { onProgress: (d) => progress.push(d) });
    const elapsed = Date.now() - t0;
    expect(stats.requests).toBeLessThanOrEqual(80);
    expect(stats.maxInFlight).toBe(FETCH_RULES.concurrency);
    expect([...stats.lanes].sort()).toEqual([0, 1, 2]);
    // Three at a time: about a third of the sequential time (plus the classification work).
    expect(elapsed).toBeLessThan(stats.requests * 40 * 0.6 + 1500);
    expect([...m.values()].filter((x) => x.kind === 'matched')).toHaveLength(1000);
    expect(progress.at(-1)).toBe(1000);
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]!);
    // The old way: one request per ~1 km tile, one at a time.
    const tiles = new Set(places.map((p) => `${Math.floor(p.lat! / 0.01)}:${Math.floor(p.lon! / 0.01)}`));
    expect(tiles.size).toBeGreaterThan(stats.requests * 15);
  });

  it('a request that fails is tried again at the end (in halves); one that keeps failing leaves manual points to check', async () => {
    // Request 1 fails once; requests of the retry phase containing place p0 keep failing.
    let retryPhase = false;
    const failing = fakeLookup(pois);
    const base = failing.lookup.inBBoxes!;
    const firstBoxes: BBoxLike[][] = [];
    failing.lookup.inBBoxes = async (boxes, o) => {
      if (failing.stats.requests === 0) {
        firstBoxes.push(boxes);
        failing.stats.requests++;
        throw new Error('504 Gateway Timeout');
      }
      if (retryPhase && boxes.some((b) => inside(b, places[0]!as { lat: number; lon: number }))) {
        failing.stats.requests++;
        throw new Error('504 Gateway Timeout');
      }
      return base(boxes, o);
    };
    const m0 = await matchPlaces(places, failing.lookup);
    // Without the retry-phase failure, the retried halves succeed: everything matched.
    expect([...m0.values()].every((x) => x.kind === 'matched')).toBe(true);
    expect(failing.stats.requests).toBeLessThanOrEqual(62);

    failing.stats.requests = 0;
    retryPhase = true;
    const m = await matchPlaces(places, failing.lookup);
    const failed = [...m.entries()].filter(([, x]) => x.kind === 'manual' && x.lookupFailed);
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.length).toBeLessThanOrEqual(FETCH_RULES.maxBBoxesPerRequest / 2 + 1);
    expect(failed.map(([k]) => k)).toContain('p0');
    expect([...m.values()].filter((x) => x.kind === 'matched').length).toBe(1000 - failed.length);
  });

  it('a truncated answer is asked again in halves, so no candidate is lost', async () => {
    const { lookup, stats } = fakeLookup(pois, { cap: 12 });
    const m = await matchPlaces(places, lookup);
    expect([...m.values()].filter((x) => x.kind === 'matched')).toHaveLength(1000);
    expect(stats.requests).toBeGreaterThan(60);
  });
});

describe('matching through the osm client: an endpoint that fails is left aside', async () => {
  // The osm package's own client, loaded by path (this package does not depend on it).
  const osm = (await import(new URL('../../osm/src/index.ts', import.meta.url).href)) as {
    createOsmClient(c: Record<string, unknown>): OsmClientLike;
  };
  const A = 'https://overpass-a.test/api/interpreter';
  const B = 'https://overpass-b.test/api/interpreter';
  const C = 'https://overpass-c.test/api/interpreter';

  /** A fake Overpass: answers the union-of-bboxes query from the invented POIs. */
  function fakeOverpass(pois: OsmCandidate[], down: string[], latencyMs: number) {
    const calls: string[] = [];
    const fetch = async (url: string, init?: RequestInit) => {
      calls.push(url);
      await sleep(latencyMs);
      if (down.includes(url)) return new Response('<html>502 Bad Gateway</html>', { status: 502 });
      const ql = decodeURIComponent(String(init?.body ?? '').replace(/^data=/, ''));
      const boxes = [...ql.matchAll(/nwr\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/g)].map((x) => ({
        south: Number(x[1]),
        west: Number(x[2]),
        north: Number(x[3]),
        east: Number(x[4]),
      }));
      const elements = pois
        .filter((c) => boxes.some((b) => inside(b, c)))
        .map((c) => ({ type: 'node', id: c.ref.id, lat: c.lat, lon: c.lon, tags: { name: c.name, amenity: 'restaurant' } }));
      return new Response(JSON.stringify({ elements }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    return { fetch, calls };
  }

  it('500 scattered places: one server down costs one request, the rest is split between the other two', async () => {
    const { places, pois } = scattered(500, 200, 11);
    const net = fakeOverpass(pois, [A], 30);
    let t = Date.parse('2026-11-01T00:00:00Z');
    const client = osm.createOsmClient({
      userAgent: 'TrianguLair-tests/0.0.1 (+https://github.com/ndx1905-github/TrianguLair)',
      platform: 'native',
      fetch: net.fetch,
      endpoints: { overpass: [A, B, C] },
      // A fake clock: the 1 s spacing per server is kept but costs no real time in the test.
      http: { clock: { now: () => t, sleep: async (ms: number) => void (t += ms) } },
    });
    const m = await matchPlaces(places, osmLookupFromClient(client));
    expect([...m.values()].filter((x) => x.kind === 'matched')).toHaveLength(500);
    expect(net.calls.filter((u) => u === A)).toHaveLength(1);
    const ok = net.calls.filter((u) => u !== A);
    expect(ok.length).toBeLessThanOrEqual(30);
    expect(ok.filter((u) => u === B).length).toBeGreaterThan(0);
    expect(ok.filter((u) => u === C).length).toBeGreaterThan(0);
  });
});
