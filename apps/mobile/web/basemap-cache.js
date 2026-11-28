/*
 * TrianguLair service worker: the base map's runtime cache (web build only). scripts/pwa.mjs puts
 * this file in <export>/sw.js before service-worker.js; the unit tests load it with require().
 *
 * Only the base map: the style, TileJSON, sprites, glyphs and tiles of the configured map hosts
 * (OpenFreeMap, Jawg, and the hosts of the build's EXPO_PUBLIC_MAP_* addresses). Nothing else is
 * ever stored here.
 *
 * - stale-while-revalidate: a copy younger than FRESH is answered from the cache; an older one is
 *   answered too and refreshed in the background; one older than MAX_AGE (30 days) is not
 *   answered while the network works (it is when offline), and is deleted by the next trim;
 * - capped: MAX_ENTRIES entries and MAX_BYTES (80 MB); the least recently used go first (the use
 *   order is kept in memory, and starts from the write order when the worker starts);
 * - keyed without the access token: a Jawg address's `access-token` is removed from the key, so the
 *   token is never written to the cache's index (the network request keeps it);
 * - a versioned cache of its own per app (scope), so a future format just changes the version.
 */
'use strict';

const BASEMAP_DEFAULTS = {
  version: 'v1',
  maxEntries: 4000,
  maxBytes: 80 * 1024 * 1024,
  maxAgeMs: 30 * 24 * 3600 * 1000,
  freshMs: 24 * 3600 * 1000,
  /** A single response larger than this is never stored. */
  maxEntryBytes: 4 * 1024 * 1024,
  hosts: [
    { host: 'tiles.openfreemap.org' },
    { host: 'api.jawg.io', paths: ['/styles/', '/glyphs/', '/fonts/', '/sprites/', '/tiles/'] },
    { host: 'tile.jawg.io' },
  ],
};

/** Query parameters that carry a secret: never part of a cache key. */
const BASEMAP_SECRET_PARAMS = ['access-token', 'access_token'];
const AT_HEADER = 'x-tl-cached-at';
const SIZE_HEADER = 'x-tl-size';

function createBaseMapCache(options) {
  const o = Object.assign({}, BASEMAP_DEFAULTS, options || {});
  const cachesApi = o.caches;
  const fetchImpl = o.fetch;
  const now = o.now || (() => Date.now());
  const prefix = `triangulair-basemap ${o.scope || '/'} `;
  const name = prefix + o.version;
  const hosts = o.hosts || [];

  /** Is this a request for the base map (and nothing else)? */
  function matches(url) {
    let u;
    try {
      u = typeof url === 'string' ? new URL(url) : url;
    } catch (e) {
      return false;
    }
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    return hosts.some((h) => h.host === u.host && (!h.paths || h.paths.some((p) => u.pathname.startsWith(p))));
  }

  /** The cache key: the address without its access token. */
  function cacheKey(url) {
    const u = new URL(url);
    for (const p of BASEMAP_SECRET_PARAMS) u.searchParams.delete(p);
    u.hash = '';
    return u.href;
  }

  // In-memory ledger of the entries (key -> { size, at }), in use order (least recent first).
  let ledger = null;
  let loading = null;
  async function ensureLedger(cache) {
    if (ledger) return ledger;
    if (!loading) {
      loading = (async () => {
        const map = new Map();
        const rows = [];
        for (const req of await cache.keys()) {
          const res = await cache.match(req);
          if (!res) continue;
          rows.push([req.url, { size: Number(res.headers.get(SIZE_HEADER)) || 0, at: Number(res.headers.get(AT_HEADER)) || 0 }]);
        }
        rows.sort((a, b) => a[1].at - b[1].at);
        for (const [k, v] of rows) map.set(k, v);
        ledger = map;
        return map;
      })();
    }
    return loading;
  }

  function touch(key) {
    if (!ledger) return;
    const v = ledger.get(key);
    if (!v) return;
    ledger.delete(key);
    ledger.set(key, v);
  }

  function cacheable(res) {
    return !!res && res.status === 200 && (res.type === 'basic' || res.type === 'cors' || res.type === 'default');
  }

  async function store(key, res) {
    const body = await res.arrayBuffer();
    if (body.byteLength > o.maxEntryBytes) return;
    const headers = new Headers(res.headers);
    const at = now();
    headers.set(AT_HEADER, String(at));
    headers.set(SIZE_HEADER, String(body.byteLength));
    const cache = await cachesApi.open(name);
    const map = await ensureLedger(cache);
    await cache.put(key, new Response(body, { status: res.status, statusText: res.statusText, headers }));
    map.delete(key);
    map.set(key, { size: body.byteLength, at });
    await trim(cache);
  }

  let trimming = Promise.resolve();
  /** Drops the expired entries, then the least recently used beyond the caps. */
  function trim(cacheArg) {
    trimming = trimming.then(async () => {
      const cache = cacheArg || (await cachesApi.open(name));
      const map = await ensureLedger(cache);
      const t = now();
      let bytes = 0;
      for (const v of map.values()) bytes += v.size;
      for (const [k, v] of [...map]) {
        const expired = t - v.at > o.maxAgeMs;
        if (!expired && map.size <= o.maxEntries && bytes <= o.maxBytes) continue;
        await cache.delete(k);
        map.delete(k);
        bytes -= v.size;
      }
    });
    return trimming.catch(() => {});
  }

  async function fetchAndStore(request, key, waitUntil) {
    const res = await fetchImpl(request);
    if (cacheable(res)) waitUntil(store(key, res.clone()).catch(() => {}));
    return res;
  }

  /** Answers a base map request (respondWith); `waitUntil` keeps the worker alive for the writes. */
  async function handle(request, waitUntil) {
    const wait = waitUntil || (() => {});
    if (request.headers && request.headers.get('range')) return fetchImpl(request);
    const key = cacheKey(request.url);
    let hit = null;
    try {
      const cache = await cachesApi.open(name);
      hit = await cache.match(key);
    } catch (e) {
      hit = null; // storage unavailable: network only
    }
    if (!hit) return fetchAndStore(request, key, wait);
    const age = now() - (Number(hit.headers.get(AT_HEADER)) || 0);
    if (age <= o.maxAgeMs) {
      touch(key);
      if (age > o.freshMs) wait(fetchAndStore(request, key, wait).catch(() => {}));
      return hit;
    }
    try {
      return await fetchAndStore(request, key, wait);
    } catch (e) {
      return hit; // offline: an expired copy is better than no map
    }
  }

  /** The other versions of this cache (same app), to delete on activate. */
  function isOldCache(cacheName) {
    return cacheName.startsWith(prefix) && cacheName !== name;
  }

  return { name, matches, cacheKey, handle, trim, isOldCache, options: o };
}

if (typeof module === 'object' && module && module.exports) {
  module.exports = { createBaseMapCache, BASEMAP_DEFAULTS };
}
