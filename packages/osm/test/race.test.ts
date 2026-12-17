import { describe, expect, it } from 'vitest';
import { AbortError, HttpError, InvalidArgumentError, TimeoutError } from '../src/errors.ts';
import { MemoryCache } from '../src/http/cache.ts';
import { raceFirst } from '../src/http/race.ts';
import { OverpassClient, buildAtSpotQuery, buildNameInBBoxQuery, buildNearbyFastQuery, foldedNameRegex, nameRegex } from '../src/overpass.ts';
import { NominatimClient, PhotonClient, PlaceSearch, SearchSession } from '../src/search.ts';
import { fakeClock, fakeFetch, fixture, json, testHttp } from './support/fake.ts';

const A = 'https://overpass-a.test/api/interpreter';
const B = 'https://overpass-b.test/api/interpreter';
const C = 'https://overpass-c.test/api/interpreter';
const PHOTON = 'https://photon.test';
const center = { lat: 48.859, lon: 2.362 };
const decode = (body: string | undefined) => decodeURIComponent((body ?? '').replace(/^data=/, ''));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A task that resolves (or rejects) after `ms`, and records whether it was aborted. */
function task<T>(ms: number, value: T | Error, log: string[], name: string) {
  return (signal: AbortSignal) =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => (value instanceof Error ? reject(value) : resolve(value)), ms);
      signal.addEventListener('abort', () => {
        clearTimeout(t);
        log.push(`${name} aborted`);
        reject(new AbortError());
      });
    });
}

describe('raceFirst', () => {
  it('the first success wins and the others are aborted', async () => {
    const log: string[] = [];
    const r = await raceFirst([task(50, 'slow', log, 'a'), task(5, 'fast', log, 'b')]);
    expect(r).toBe('fast');
    expect(log).toEqual(['a aborted']);
  });

  it('a failure does not end the race while another attempt may succeed', async () => {
    const log: string[] = [];
    const r = await raceFirst<string>([task<string>(1, new HttpError(504, 'x', ''), log, 'a'), task(20, 'b', log, 'b')]);
    expect(r).toBe('b');
  });

  it('rejects with the first real error when all fail', async () => {
    const log: string[] = [];
    const e1 = new HttpError(502, 'x', '');
    await expect(raceFirst<number>([task<number>(1, e1, log, 'a'), task<number>(5, new HttpError(503, 'y', ''), log, 'b')])).rejects.toBe(e1);
  });

  it('times out, aborting every attempt', async () => {
    const log: string[] = [];
    await expect(raceFirst([task(500, 1, log, 'a'), task(500, 2, log, 'b')], { timeoutMs: 20 })).rejects.toBeInstanceOf(TimeoutError);
    expect(log.sort()).toEqual(['a aborted', 'b aborted']);
  });

  it('the caller’s signal aborts the race', async () => {
    const log: string[] = [];
    const ac = new AbortController();
    const p = raceFirst([task(500, 1, log, 'a')], { signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toBeInstanceOf(AbortError);
    expect(log).toEqual(['a aborted']);
  });
});

describe('Overpass: fast queries raced on two endpoints', () => {
  it('builds a minimal query: one clause per key, centers, a cap', () => {
    const q = buildNearbyFastQuery(center, 150, 50, 8);
    expect(q.split('\n')[0]).toBe('[out:json][timeout:8];');
    expect(q).toContain('nwr(around:150,48.859,2.362)[name][amenity];');
    expect(q).toContain('nwr(around:150,48.859,2.362)[name][shop];');
    expect(q.split('\n')[2]).toBe('out tags center 50;');
  });

  it('a spot, named or not: its key=value (no name required), or any place key; no injection', () => {
    const q = buildAtSpotQuery(center, 25, { key: 'amenity', value: 'cafe' }, 10, 8);
    expect(q).toContain('(nwr(around:25,48.859,2.362)["amenity"="cafe"];);');
    expect(q).not.toContain('[name]');
    expect(q.split('\n')[2]).toBe('out tags center 10;');
    const any = buildAtSpotQuery(center, 25, { key: 'amenity', value: 'x"];out;' });
    expect(any).toContain('nwr(around:25,48.859,2.362)[amenity];');
    expect(any).toContain('nwr(around:25,48.859,2.362)[shop];');
    expect(any).not.toContain('out;"');
  });

  it('name search: the text cannot inject QL or regular expressions', () => {
    expect(nameRegex('Café "x"];out;')).toBe('Café .x...out.');
    const q = buildNameInBBoxQuery('Le "Bar"', { south: 48.85, west: 2.35, north: 48.86, east: 2.36 });
    expect(q).toContain('nwr(48.85,2.35,48.86,2.36)[~"^(name|int_name|name:en|name:latin|name:[a-z]{2,3}-Latn.*)$"~"Le .Bar.",i][amenity];');
    expect(() => buildNameInBBoxQuery('  ', { south: 48.85, west: 2.35, north: 48.86, east: 2.36 })).toThrow(InvalidArgumentError);
  });

  it('folded name search: accents, case and punctuation do not matter, nothing injected', () => {
    const re = foldedNameRegex('Odéon');
    expect(re).toBe('[oOòóôõöøōŏőÒÓÔÕÖØŌŎŐ][dDďđĎĐ][eEèéêëēĕėęěÈÉÊËĒĔĖĘĚ][oOòóôõöøōŏőÒÓÔÕÖØŌŎŐ][nNñńņňÑŃŅŇ]');
    const js = new RegExp(re, 'i');
    for (const s of ['Odeon', 'ODÉON', 'Le Bar de l’Odéon', 'odèon']) expect(js.test(s), s).toBe(true);
    expect(js.test('Oden')).toBe(false);
    // Words joined by up to three characters of anything (spaces, apostrophes, hyphens).
    expect(new RegExp(foldedNameRegex("L'Écume des jours"), 'i').test('L’Ecume des Jours')).toBe(true);
    expect(foldedNameRegex('x"];out;')).toBe('[xX]...[oOòóôõöøōŏőÒÓÔÕÖØŌŎŐ][uUùúûüũūŭůűųÙÚÛÜŨŪŬŮŰŲ][tTţťŧțŢŤŦȚ].');
    const q = buildNameInBBoxQuery('Le 10', { south: 48.85, west: 2.35, north: 48.86, east: 2.36 }, 30, 8, true);
    expect(q).toContain('[~"^(name|int_name|alt_name|official_name|short_name|old_name|loc_name|name:.*)$"~"[lLĺļľŀłĹĻĽĿŁ][eEèéêëēĕėęěÈÉÊËĒĔĖĘĚ].{0,3}10",i][amenity];');
  });

  it('asks two endpoints at once; the first answer wins, the slow request is aborted', async () => {
    let aborted = false;
    const ff = fakeFetch()
      .on(
        (c) => c.url === A,
        (c) =>
          new Promise<Response>(() => {
            c.signal?.addEventListener('abort', () => (aborted = true));
          }),
      )
      .on((c) => c.url === B, fixture('overpass/nearby-marais.json'));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A, B, C] });
    const places = await client.nearbyFast(center, { radius: 150 });
    expect(places.length).toBeGreaterThan(0);
    expect(places[0]!.name).toBe('Café Pendule');
    expect(ff.calls.map((c) => c.url).sort()).toEqual([A, B]);
    expect(decode(ff.calls[0]!.body)).toContain('[name][amenity]');
    await wait(0);
    expect(aborted).toBe(true);
  });

  it('a failing endpoint does not count while the other answers; it goes last next time', async () => {
    const ff = fakeFetch()
      .on((c) => c.url === A, new Response('busy', { status: 504 }))
      .on((c) => c.url === B, fixture('overpass/nearby-marais.json'))
      .on((c) => c.url === C, fixture('overpass/nearby-marais.json'));
    const client = new OverpassClient({ http: testHttp(ff, { maxRetries: 0 }), endpoints: [A, B, C] });
    expect((await client.nearbyFast(center)).length).toBeGreaterThan(0);
    await client.nearbyFast({ lat: 48.86, lon: 2.36 });
    expect(ff.calls.slice(2).map((c) => c.url).sort()).toEqual([B, C]);
  });

  it('times out when no endpoint answers in time', async () => {
    const ff = fakeFetch().on('interpreter', () => new Promise<Response>(() => {}));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A, B] });
    await expect(client.nearbyFast(center, { timeoutMs: 30 })).rejects.toBeInstanceOf(TimeoutError);
  });

  it('caches the answer for the session', async () => {
    const ff = fakeFetch().on('interpreter', fixture('overpass/nearby-marais.json'));
    const clock = fakeClock();
    const client = new OverpassClient({ http: testHttp(ff, { clock, cache: new MemoryCache({ now: clock.now }) }), endpoints: [A, B] });
    await client.nearbyFast(center);
    const n = ff.calls.length;
    await client.nearbyFast(center);
    expect(ff.calls.length).toBe(n);
  });

  it('name search in the visible area', async () => {
    const ff = fakeFetch().on('interpreter', fixture('overpass/nearby-marais.json'));
    const client = new OverpassClient({ http: testHttp(ff), endpoints: [A, B] });
    const bbox = { south: 48.855, west: 2.355, north: 48.863, east: 2.369 };
    const r = await client.searchNameInBBox('café', bbox, { center });
    expect(r.length).toBeGreaterThan(0);
    expect(decode(ff.calls[0]!.body)).toContain('~"café",i]');
    await expect(client.searchNameInBBox('café', { south: 48, west: 2, north: 49, east: 3 })).rejects.toBeInstanceOf(InvalidArgumentError);
  });
});

describe('Photon: places around a point, local first', () => {
  const feature = (name: string, lat: number, lon: number, id: number, key = 'amenity', value = 'cafe') => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, lat] },
    properties: { osm_type: 'N', osm_id: id, osm_key: key, osm_value: value, name },
  });
  const fc = (...features: unknown[]) => json({ type: 'FeatureCollection', features });

  it('reverse with a radius in kilometres and a limit, nearest first, far ones dropped', async () => {
    const ff = fakeFetch().on(
      `${PHOTON}/reverse`,
      fc(feature('Far', 48.87, 2.362, 3), feature('Second', 48.8597, 2.362, 2), feature('First', 48.85905, 2.362, 1)),
    );
    const photon = new PhotonClient({ http: testHttp(ff), baseUrl: PHOTON });
    const r = await photon.reverseNearby(center, { radiusM: 150, limit: 20, lang: 'fr' });
    expect(Object.fromEntries(new URL(ff.calls[0]!.url).searchParams)).toEqual({ lat: '48.859', lon: '2.362', radius: '0.15', limit: '20', lang: 'fr' });
    expect(r.map((x) => x.name)).toEqual(['First', 'Second']);
  });

  it('search: location bias with zoom and scale, bbox', async () => {
    const ff = fakeFetch().on(`${PHOTON}/api`, fc());
    const photon = new PhotonClient({ http: testHttp(ff), baseUrl: PHOTON });
    await photon.search('pain', { near: center, zoom: 16, locationBiasScale: 0.2, bbox: { south: 48.85, west: 2.35, north: 48.87, east: 2.37 } });
    expect(Object.fromEntries(new URL(ff.calls[0]!.url).searchParams)).toMatchObject({
      q: 'pain',
      lat: '48.859',
      lon: '2.362',
      zoom: '16',
      location_bias_scale: '0.2',
      bbox: '2.35,48.85,2.37,48.87',
    });
  });

  it('local first, then broader, without duplicates', async () => {
    const ff = fakeFetch()
      .on((c) => c.url.includes('bbox='), fc(feature('Boulangerie A', 48.8591, 2.3621, 1)))
      .on((c) => c.url.includes('/api') && !c.url.includes('bbox='), fc(feature('Boulangerie A', 48.8591, 2.3621, 1), feature('Boulangerie B', 48.9, 2.4, 2)));
    const http = testHttp(ff);
    const search = new PlaceSearch(new PhotonClient({ http, baseUrl: PHOTON }), new NominatimClient({ http, baseUrl: 'https://n.test' }));
    const bbox = { south: 48.85, west: 2.35, north: 48.87, east: 2.37 };
    const r = await search.searchLocalFirst('boulangerie', { near: center, localBBox: bbox, minLocal: 3 });
    expect(r.map((x) => x.name)).toEqual(['Boulangerie A', 'Boulangerie B']);
    expect(ff.calls).toHaveLength(2);
    // Enough local results: no broader search.
    const r2 = await search.searchLocalFirst('boulangerie', { near: center, localBBox: bbox, minLocal: 1 });
    expect(r2).toHaveLength(1);
  });

  it('the session searches locally first when it has an area', async () => {
    const ff = fakeFetch().on(`${PHOTON}/api`, fc(feature('X', 48.8591, 2.3621, 1)));
    const http = testHttp(ff);
    const search = new PlaceSearch(new PhotonClient({ http, baseUrl: PHOTON }), new NominatimClient({ http, baseUrl: 'https://n.test' }));
    const s = new SearchSession(search, { near: center, localBBox: { south: 48.85, west: 2.35, north: 48.87, east: 2.37 }, minLocal: 1, debounceMs: 0 });
    const r = await s.update('xyz');
    expect(r).toHaveLength(1);
    expect(new URL(ff.calls[0]!.url).searchParams.get('bbox')).toBe('2.35,48.85,2.37,48.87');
  });
});
