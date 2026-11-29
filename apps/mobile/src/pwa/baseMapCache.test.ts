/**
 * The service worker's base map cache (web/basemap-cache.js), with an in-memory Cache API.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

interface BaseMapCache {
  name: string;
  matches(url: string): boolean;
  cacheKey(url: string): string;
  handle(request: Request, waitUntil?: (p: Promise<unknown>) => void): Promise<Response>;
  trim(): Promise<void>;
  isOldCache(name: string): boolean;
}
const { createBaseMapCache } = createRequire(import.meta.url)('../../web/basemap-cache.js') as {
  createBaseMapCache(o: Record<string, unknown>): BaseMapCache;
};

class MemoryCache {
  readonly entries = new Map<string, Response>();
  async match(key: string | Request) {
    const r = this.entries.get(typeof key === 'string' ? key : key.url);
    return r ? r.clone() : undefined;
  }
  async put(key: string | Request, res: Response) {
    const k = typeof key === 'string' ? key : key.url;
    this.entries.delete(k);
    this.entries.set(k, res);
  }
  async delete(key: string | Request) {
    return this.entries.delete(typeof key === 'string' ? key : key.url);
  }
  async keys() {
    return [...this.entries.keys()].map((k) => new Request(k));
  }
}

function setup(o: Record<string, unknown> = {}) {
  const store = new Map<string, MemoryCache>();
  const caches = { open: async (n: string) => store.get(n) ?? (store.set(n, new MemoryCache()), store.get(n)!) };
  let clock = 1_000_000;
  const fetched: string[] = [];
  let online = true;
  const fetchImpl = async (r: Request) => {
    fetched.push(r.url);
    if (!online) throw new TypeError('offline');
    return new Response(`tile ${fetched.length}`, { status: 200 });
  };
  const bm = createBaseMapCache({ caches, fetch: fetchImpl, now: () => clock, scope: '/triangulair/', ...o });
  const waits: Promise<unknown>[] = [];
  const get = async (url: string) => {
    const res = await bm.handle(new Request(url), (p) => waits.push(p));
    const text = await res.text();
    await Promise.all(waits.splice(0));
    return text;
  };
  return { bm, cache: () => store.get(bm.name)!, fetched, get, tick: (ms: number) => (clock += ms), offline: () => (online = false) };
}

const DAY = 24 * 3600 * 1000;
const TOKEN = 'abcdefABCDEF0123456789abcdefABCDEF0123456789';

describe('service worker: base map cache', () => {
  it('only the base map hosts (OpenFreeMap, and the build’s own); never storage, OSM services, photos, Jawg', () => {
    const { bm } = setup();
    expect(bm.matches('https://tiles.openfreemap.org/planet/20260101/14/8300/5638.pbf')).toBe(true);
    expect(bm.matches('https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf')).toBe(true);
    // Jawg is gone.
    expect(bm.matches(`https://api.jawg.io/styles/jawg-streets.json?access-token=${TOKEN}`)).toBe(false);
    expect(bm.matches(`https://tile.jawg.io/streets-v2/14/8300/5638.pbf?access-token=${TOKEN}`)).toBe(false);
    expect(bm.matches('http://tiles.openfreemap.org/styles/positron')).toBe(false);
    for (const u of ['https://overpass-api.de/api/interpreter', 'https://dav.example.org/triangulair/doc', 'https://upload.wikimedia.org/x.jpg', 'https://nominatim.openstreetmap.org/search']) {
      expect(bm.matches(u)).toBe(false);
    }
    expect(bm.name).toBe('triangulair-basemap /triangulair/ v1');
    expect(bm.isOldCache('triangulair-basemap /triangulair/ v0')).toBe(true);
    expect(bm.isOldCache(bm.name)).toBe(false);
    expect(bm.isOldCache('triangulair-shell /triangulair/ 1.0')).toBe(false);
  });

  it('keys without the access token (a self-hoster’s map host that needs one)', async () => {
    const { bm, cache, get } = setup({ hosts: [{ host: 'tiles.example.org' }] });
    expect(bm.cacheKey(`https://tiles.example.org/styles/streets.json?access-token=${TOKEN}&lang=fr`)).toBe('https://tiles.example.org/styles/streets.json?lang=fr');
    await get(`https://tiles.example.org/streets/1/0/0.pbf?access_token=${TOKEN}`);
    const keys = [...cache().entries.keys()];
    expect(keys).toEqual(['https://tiles.example.org/streets/1/0/0.pbf']);
    expect(keys.join()).not.toContain(TOKEN);
  });

  it('stale-while-revalidate: fresh from the cache, older refreshed in the background, expired from the network', async () => {
    const { get, fetched, tick, offline } = setup();
    const url = 'https://tiles.openfreemap.org/planet/1/0/0.pbf';
    expect(await get(url)).toBe('tile 1');
    expect(await get(url)).toBe('tile 1');
    expect(fetched).toHaveLength(1);
    tick(2 * DAY);
    expect(await get(url)).toBe('tile 1'); // stale answer, refreshed behind
    expect(fetched).toHaveLength(2);
    expect(await get(url)).toBe('tile 2');
    tick(31 * DAY);
    expect(await get(url)).toBe('tile 3'); // expired: network
    tick(31 * DAY);
    offline();
    expect(await get(url)).toBe('tile 3'); // offline: the expired copy rather than nothing
  });

  it('capped in entries and bytes, least recently used first; expired entries dropped', async () => {
    const { get, cache, tick, bm } = setup({ maxEntries: 3 });
    for (const i of [1, 2, 3]) await get(`https://tiles.openfreemap.org/planet/1/0/${i}.pbf`);
    await get('https://tiles.openfreemap.org/planet/1/0/1.pbf'); // used again: now the most recent
    await get('https://tiles.openfreemap.org/planet/1/0/4.pbf');
    expect([...cache().entries.keys()].map((k) => k.split('/').pop())).toEqual(['1.pbf', '3.pbf', '4.pbf']);
    tick(40 * DAY);
    await bm.trim();
    expect(cache().entries.size).toBe(0);

    const small = setup({ maxBytes: 15 });
    for (const i of [1, 2, 3]) await small.get(`https://tiles.openfreemap.org/planet/1/0/${i}.pbf`);
    expect(small.cache().entries.size).toBe(2); // "tile n" is 6 bytes
  });

  it('never stores errors', async () => {
    const store = new MemoryCache();
    const bm = createBaseMapCache({ caches: { open: async () => store }, fetch: async () => new Response('no', { status: 404 }), scope: '/' });
    await bm.handle(new Request('https://tiles.openfreemap.org/styles/x'));
    expect(store.entries.size).toBe(0);
  });
});
