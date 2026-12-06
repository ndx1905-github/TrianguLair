import { describe, expect, it } from 'vitest';
import * as osm from '../src/index.ts';
import { TEST_UA, fakeClock, fakeFetch, fixture, fixtureJson } from './support/fake.ts';

describe('createOsmClient', () => {
  it('runs without a DOM (React Native-like environment)', () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    expect(osm.detectPlatform()).toBe('native');
  });

  it('refuses to start without an identifying User-Agent', () => {
    expect(() => osm.createOsmClient({ userAgent: '' })).toThrow(osm.OsmError);
  });

  it('uses configured endpoints, never hardcoded ones', async () => {
    const ff = fakeFetch()
      .on('https://my-overpass.example/api/interpreter', fixture('overpass/nearby-marais.json'))
      .on('https://my-photon.example/api', fixture('search/photon-trattoria.json'));
    const c = osm.createOsmClient({
      userAgent: TEST_UA,
      fetch: ff.fetch,
      platform: 'native',
      endpoints: { overpass: ['https://my-overpass.example/api/interpreter/'], photon: 'https://my-photon.example/' },
      http: { clock: fakeClock() },
    });
    expect((await c.overpass.nearby({ lat: 48.859, lon: 2.362 })).length).toBeGreaterThan(0);
    expect((await c.search.search('trattoria')).length).toBe(3);
    expect(ff.calls.map((x) => new URL(x.url).host)).toEqual(['my-overpass.example', 'my-photon.example']);
    expect(ff.calls.every((x) => x.headers['user-agent'] === TEST_UA)).toBe(true);
  });

  it('placePhotos: only Commons files tied to the object, never street-level imagery', async () => {
    const ff = fakeFetch()
      .on('wikidata', fixture('photos/wikidata-Q99999901.json'))
      .on('commons', fixture('photos/commons-imageinfo-museum.json'));
    const c = osm.createOsmClient({ userAgent: TEST_UA, fetch: ff.fetch, platform: 'native', http: { clock: fakeClock() } });
    expect('panoramax' in c).toBe(false);
    const museum = osm.normalizeElement(
      fixtureJson<{ elements: osm.OsmElement[] }>('overpass/nearby-marais.json').elements.find((e) => e.id === 412345678)!,
    )!;
    const photos = await c.placePhotos(museum);
    expect(photos.map((p) => [p.source, p.origin])).toEqual([['wikimedia_commons', 'wikidata']]);

    // A café with street-level references: nothing is fetched.
    ff.calls.length = 0;
    const cafe = { tags: { amenity: 'cafe', image: 'https://images.mapillary.com/x.jpg', mapillary: '123' }, location: { lat: 48.8591, lon: 2.36215 } };
    expect(await c.placePhotos(cafe)).toEqual([]);
    expect(ff.calls).toHaveLength(0);
  });

  it('exposes OSM attribution text', () => {
    expect(osm.ATTRIBUTIONS.osm.text).toBe('© OpenStreetMap contributors');
  });
});
