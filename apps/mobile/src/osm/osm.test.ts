import { describe, expect, it } from 'vitest';
import { createOsmClient, HttpError, NetworkError, OsmError, RateLimitedError, TimeoutError } from '@triangulair/osm';

import { classifyOsmError } from './errors';
import { createFixtureFetch } from './fixtureFetch';
import { loadFixtures } from './fixtures';

const FIXTURES = loadFixtures();
const client = () =>
  createOsmClient({
    userAgent: 'TrianguLair-tests/0.0.1 (+https://github.com/ndx1905-github/TrianguLair)',
    fetch: createFixtureFetch(FIXTURES, { delayMs: 0 }),
    platform: 'web',
    rateLimits: { overpass: { minIntervalMs: 0, maxConcurrent: 4 }, nominatim: { minIntervalMs: 0, maxConcurrent: 4 } },
  });
const MARAIS = { lat: 48.8592, lon: 2.3625 };

describe('fixture mode', () => {
  it('serves nearby places, nearest first', async () => {
    const list = await client().overpass.nearby(MARAIS, { radius: 300 });
    expect(list.length).toBeGreaterThan(3);
    expect(list.map((p) => p.distance)).toEqual([...list.map((p) => p.distance)].sort((a, b) => a - b));
    expect(list.some((p) => p.name === 'Trattoria Da Lucia')).toBe(true);
  });

  it('search as you type finds fixture places by name, accent-insensitive', async () => {
    const osm = client();
    const r = await osm.photon.search('trattoria', { near: MARAIS });
    expect(r.map((x) => x.name)).toContain('Trattoria Da Lucia');
    const cafe = await osm.photon.search('cafe pendule', { near: MARAIS });
    expect(cafe.map((x) => x.name)).toEqual(['Café Pendule']);
  });

  it('element lookups return the requested elements only', async () => {
    const place = await client().overpass.getPlace({ type: 'way', id: 412345678 });
    expect(place?.name).toBe('Musée des Cartes Anciennes');
    expect(await client().overpass.getPlace({ type: 'node', id: 1 })).toBeNull();
  });

  it('photos: only Commons files tied to the place, with their credit lines; never street-level imagery', async () => {
    const osm = client();
    const museum = await osm.overpass.getPlace({ type: 'way', id: 412345678 });
    const photos = await osm.placePhotos(museum!);
    expect(photos.length).toBeGreaterThan(0);
    for (const p of photos) {
      expect(p.source).toBe('wikimedia_commons');
      expect(p.attribution).toMatch(/via Wikimedia Commons$/);
    }
    // A café without wikimedia_commons or wikidata: no photo (no street view in its place).
    const cafe = await osm.overpass.getPlace({ type: 'node', id: 9123456701 });
    expect(await osm.placePhotos(cafe ?? { tags: { amenity: 'cafe' } })).toEqual([]);
  });
});

describe('error messages', () => {
  it('maps failures to what the user is told', () => {
    const offline = { online: () => false, lastAnswerAt: () => 0, now: () => 1e9 };
    const native = { online: () => null, lastAnswerAt: () => 0, now: () => 1e9 };
    expect(classifyOsmError(new NetworkError('https://overpass-api.de', new Error('down')), offline)).toBe('offline');
    expect(classifyOsmError(new TypeError('Failed to fetch'), native)).toBe('offline');
    expect(classifyOsmError(new DOMException('aborted', 'AbortError'))).toBe('aborted');
    expect(classifyOsmError(new OsmError('bad_response', 'x'))).toBe('unavailable');
    expect(classifyOsmError(new RateLimitedError(429, 'https://overpass-api.de', '', 1000))).toBe('busy');
  });

  it('a busy or unreachable server is never "offline" while the network works', () => {
    const online = { online: () => true, lastAnswerAt: () => 0, now: () => 1e9 };
    const answered = { online: () => null, lastAnswerAt: () => 1e9 - 60_000, now: () => 1e9 };
    const longAgo = { online: () => null, lastAnswerAt: () => 1e9 - 3600_000, now: () => 1e9 };
    // 429, 504, a timeout, a race given up: busy.
    expect(classifyOsmError(new RateLimitedError(429, 'https://overpass-api.de', '', undefined), online)).toBe('busy');
    expect(classifyOsmError(new HttpError(504, 'https://overpass-api.de', 'Gateway Timeout'), online)).toBe('busy');
    expect(classifyOsmError(new TimeoutError('race', 9000), online)).toBe('busy');
    // A CORS refusal (the browser's TypeError) while online, or soon after another answer: unavailable.
    expect(classifyOsmError(new TypeError('Failed to fetch'), online)).toBe('unavailable');
    expect(classifyOsmError(new NetworkError('https://overpass.private.coffee', new TypeError('Load failed')), answered)).toBe('unavailable');
    // Native, nothing answered for an hour: offline.
    expect(classifyOsmError(new NetworkError('https://overpass-api.de', new Error('down')), longAgo)).toBe('offline');
    expect(classifyOsmError(new HttpError(400, 'https://overpass-api.de', 'bad query'), online)).toBe('unavailable');
  });
});
