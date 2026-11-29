import { describe, expect, it } from 'vitest';

import { manualCandidate, type Candidate } from './add';
import {
  SessionCache,
  bboxAround,
  candidateOfPhoton,
  candidateOfPoi,
  cellKey,
  linkTarget,
  mergeCandidates,
  nameMatches,
  searchAroundByName,
  searchNearby,
  tilePoisMatching,
  tilePoisNear,
  type NearbyState,
} from './localSearch';
import { registerBaseFeatures, loadedBaseFeatures } from '../components/map/baseFeatures';

const at = { lat: 48.858, lon: 2.356 };
/** A tile feature (OpenFreeMap ids: osm id × 10 + 1 node). */
const feature = (name: string, lat: number, lon: number, osmId?: number, cls = 'cafe', subclass = 'cafe') => ({
  ...(osmId ? { id: osmId * 10 + 1 } : {}),
  properties: { name, class: cls, subclass },
  geometry: { type: 'Point', coordinates: [lon, lat] },
});
const FEATURES = [
  feature('Café de l’Essai', 48.858, 2.356, 900),
  // The same place, drawn in the next tile too.
  feature('Café de l’Essai', 48.858, 2.356, 900),
  feature('Librairie Exemple', 48.8581, 2.3566, undefined, 'shop', 'books'),
  feature('Far Away Bar', 48.87, 2.356, 901, 'bar', 'bar'),
  { properties: { class: 'drinking_water' }, geometry: { type: 'Point', coordinates: [2.356, 48.858] } },
];

const cand = (over: Partial<Candidate>): Candidate => ({
  ...manualCandidate({ lat: at.lat, lon: at.lon }),
  key: 'k',
  source: 'nearby',
  name: 'X',
  ...over,
});

describe('the base map’s places already loaded: instant results', () => {
  it('around a point: within the radius, each once, nearest first, named only', () => {
    const list = tilePoisNear(FEATURES, at, 150);
    expect(list.map((p) => p.name)).toEqual(['Café de l’Essai', 'Librairie Exemple']);
    expect(list[0]!.ref).toEqual({ type: 'node', id: 900 });
    expect(list[1]!.distance).toBeGreaterThan(20);
    expect(list[1]!.distance).toBeLessThan(60);
  });

  it('as candidates: category told from the tile class, distance, OSM reference', () => {
    const [c] = tilePoisNear(FEATURES, at, 150).map((p) => candidateOfPoi(p, p.distance));
    expect(c).toMatchObject({ source: 'basemap', key: 'osm:node/900', placeId: 'osm:node/900', category: 'cafe', osmCategory: 'amenity=cafe', distance: 0 });
  });

  it('by name: every word, accents and case aside, inside the visible area', () => {
    expect(nameMatches('Café de l’Essai', 'cafe essai')).toBe(true);
    expect(nameMatches('Café de l’Essai', 'bar')).toBe(false);
    expect(tilePoisMatching(FEATURES, 'BAR', at).map((p) => p.name)).toEqual(['Far Away Bar']);
    const view = [2.35, 48.85, 2.36, 48.86] as const;
    expect(tilePoisMatching(FEATURES, 'bar', at, { bbox: view })).toEqual([]);
  });

  it('the maps’ queries: every mounted map, errors and slow ones left out', async () => {
    const off1 = registerBaseFeatures(() => [FEATURES[0]!]);
    const off2 = registerBaseFeatures(() => Promise.reject(new Error('gone')));
    const off3 = registerBaseFeatures(() => new Promise(() => {}));
    expect(await loadedBaseFeatures(30)).toHaveLength(1);
    off1();
    off2();
    off3();
    expect(await loadedBaseFeatures(30)).toEqual([]);
  });
});

describe('merging the sources', () => {
  it('the same OSM object once, the richer source kept (Overpass over Photon over the tiles)', () => {
    const tile = cand({ key: 'osm:node/1', source: 'basemap', ref: { type: 'node', id: 1 }, placeId: 'osm:node/1', name: 'A', distance: 10 });
    const photon = cand({ key: 'osm:node/1', source: 'search', ref: { type: 'node', id: 1 }, placeId: 'osm:node/1', name: 'A', address: '1 rue X', distance: 11 });
    const overpass = cand({ key: 'osm:node/1', source: 'nearby', ref: { type: 'node', id: 1 }, placeId: 'osm:node/1', name: 'A', tags: { amenity: 'cafe' }, distance: 12 });
    const merged = mergeCandidates(mergeCandidates([tile], [overpass]), [photon]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ source: 'nearby', tags: { amenity: 'cafe' }, address: '1 rue X' });
  });

  it('a tile place without id and a referenced one with a similar name close by are one', () => {
    const tile = cand({ key: 'basemap:1', source: 'basemap', name: 'Librairie Exemple', distance: 30 });
    const ov = cand({ key: 'osm:way/5', source: 'nearby', ref: { type: 'way', id: 5 }, placeId: 'osm:way/5', name: 'Librairie Exemple', lat: at.lat + 0.0002, distance: 25 });
    const other = cand({ key: 'osm:node/6', source: 'nearby', ref: { type: 'node', id: 6 }, placeId: 'osm:node/6', name: 'Librairie Exemple', distance: 40 });
    const merged = mergeCandidates([tile], [ov, other]);
    // Two different OSM objects stay two; the tile one merged into the nearest match.
    expect(merged.map((x) => x.key)).toEqual(['osm:way/5', 'osm:node/6']);
  });

  it('places on this device are only merged with themselves', () => {
    const mine = cand({ key: 'local:abc', source: 'local', placeId: 'local:abc', name: 'Café', alreadyMine: true });
    const tile = cand({ key: 'basemap:x', source: 'basemap', name: 'Café' });
    expect(mergeCandidates([mine], [tile])).toHaveLength(2);
    const osmMine = cand({ key: 'osm:node/1', source: 'local', placeId: 'osm:node/1', ref: { type: 'node', id: 1 }, name: 'Café', alreadyMine: true });
    const ov = cand({ key: 'osm:node/1', source: 'nearby', placeId: 'osm:node/1', ref: { type: 'node', id: 1 }, name: 'Café', tags: { amenity: 'cafe' } });
    expect(mergeCandidates([osmMine], [ov])).toEqual([expect.objectContaining({ source: 'nearby', alreadyMine: true, tags: { amenity: 'cafe' } })]);
  });

  it('Photon: only places (OSM objects with a category) become candidates', () => {
    const base = { source: 'photon' as const, label: '', location: at, category: null, address: {} };
    expect(candidateOfPhoton({ ...base, name: 'Rue X', kind: 'street', ref: { type: 'way', id: 1 } })).toBeNull();
    expect(candidateOfPhoton({ ...base, name: 'Café', kind: 'poi', category: 'cafe', ref: { type: 'node', id: 2 } })).toMatchObject({ placeId: 'osm:node/2' });
  });
});

describe('session cache per ~100 m cell', () => {
  it('nearby points share a cell; farther ones and other radii do not', () => {
    expect(cellKey(at, 150)).toBe(cellKey({ lat: at.lat + 0.0001, lon: at.lon + 0.0001 }, 150));
    expect(cellKey(at, 150)).not.toBe(cellKey({ lat: at.lat + 0.002, lon: at.lon }, 150));
    expect(cellKey(at, 150)).not.toBe(cellKey(at, 40));
  });

  it('expires entries and keeps the most recently used', () => {
    let now = 0;
    const c = new SessionCache<number>(2, 1000, () => now);
    c.set('a', 1);
    c.set('b', 2);
    expect(c.get('a')).toBe(1);
    c.set('c', 3);
    expect(c.get('b')).toBeUndefined();
    expect(c.get('a')).toBe(1);
    now = 2000;
    expect(c.get('a')).toBeUndefined();
  });

  it('bbox around a point', () => {
    const b = bboxAround(at, 1000);
    expect(b.north - b.south).toBeCloseTo(0.018, 3);
    expect(b.east - b.west).toBeGreaterThan(b.north - b.south);
  });
});

/** A network source answering after `ms` (or failing). */
function source(ms: number, list: Candidate[] | Error) {
  return (signal: AbortSignal) =>
    new Promise<Candidate[]>((resolve, reject) => {
      const t = setTimeout(() => (list instanceof Error ? reject(list) : resolve(list)), ms);
      signal.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new Error('aborted'));
      });
    });
}

describe('searchNearby: instant, then completed, never blocked', () => {
  const ov = cand({ key: 'osm:node/77', source: 'nearby', ref: { type: 'node', id: 77 }, placeId: 'osm:node/77', name: 'Bistro', distance: 50 });

  it('the tiles’ places first, then each network answer as it comes, the slow one not awaited by the fast', async () => {
    const updates: NearbyState[] = [];
    await searchNearby(at, 150, { tiles: async () => FEATURES, network: [source(40, [ov]), source(5, new Error('down'))] }, (s) => updates.push(s));
    expect(updates[0]).toMatchObject({ pending: 2, failed: 0 });
    expect(updates[0]!.list.map((x) => x.name)).toEqual(['Café de l’Essai', 'Librairie Exemple']);
    expect(updates[1]).toMatchObject({ pending: 1, failed: 1 });
    const last = updates[updates.length - 1]!;
    expect(last.pending).toBe(0);
    expect(last.list.map((x) => x.name)).toEqual(['Café de l’Essai', 'Librairie Exemple', 'Bistro']);
  });

  it('served from the session cache next time (no network), with the tiles', async () => {
    const cache = new SessionCache<Candidate[]>();
    let calls = 0;
    const net = (signal: AbortSignal) => {
      calls++;
      return source(1, [ov])(signal);
    };
    await searchNearby(at, 150, { network: [net] }, () => {}, { cache });
    const updates: NearbyState[] = [];
    await searchNearby({ lat: at.lat + 0.0001, lon: at.lon }, 150, { tiles: async () => FEATURES, network: [net] }, (s) => updates.push(s), { cache });
    expect(calls).toBe(1);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ pending: 0, cached: true });
    expect(updates[0]!.list.map((x) => x.name)).toContain('Bistro');
  });

  it('nothing cached when every source failed; aborting stops the updates', async () => {
    const cache = new SessionCache<Candidate[]>();
    const updates: NearbyState[] = [];
    await searchNearby(at, 150, { network: [source(1, new Error('x'))] }, (s) => updates.push(s), { cache });
    expect(updates[updates.length - 1]).toMatchObject({ pending: 0, failed: 1, list: [] });
    expect(cache.get(cellKey(at, 150))).toBeUndefined();

    const ctrl = new AbortController();
    const late: NearbyState[] = [];
    const p = searchNearby(at, 150, { network: [source(30, [ov])] }, (s) => late.push(s), { signal: ctrl.signal });
    await new Promise((r) => setTimeout(r, 5));
    ctrl.abort();
    await p;
    expect(late.every((s) => s.list.length === 0)).toBe(true);
  });

  it('by name around the visible area: tiles first, then the network', async () => {
    const updates: NearbyState[] = [];
    await searchAroundByName('bistro', at, null, { tiles: async () => FEATURES, network: [source(5, [ov])] }, (s) => updates.push(s));
    expect(updates[0]!.list).toEqual([]);
    expect(updates[updates.length - 1]!.list.map((x) => x.name)).toEqual(['Bistro']);
  });
});

describe('link to this OpenStreetMap place', () => {
  const place = { id: 'local:m1', name: 'Marché des Enfants Rouges', lat: 48.86295, lon: 2.362 };
  it('the nearest similar name with an OSM reference within 40 m, not one already mine', () => {
    const near = cand({ key: 'osm:node/4', ref: { type: 'node', id: 4 }, placeId: 'osm:node/4', name: 'Marché des Enfants-Rouges', lat: 48.8631, lon: 2.362 });
    const far = cand({ key: 'osm:node/5', ref: { type: 'node', id: 5 }, placeId: 'osm:node/5', name: 'Marché des Enfants Rouges', lat: 48.8640, lon: 2.362 });
    const other = cand({ key: 'osm:node/6', ref: { type: 'node', id: 6 }, placeId: 'osm:node/6', name: 'Boutique', lat: 48.86295, lon: 2.362 });
    const noRef = cand({ key: 'basemap:x', name: 'Marché des Enfants Rouges', lat: 48.86295, lon: 2.362 });
    expect(linkTarget(place, [far, other, noRef, near])?.key).toBe('osm:node/4');
    expect(linkTarget(place, [{ ...near, alreadyMine: true }])).toBeNull();
    expect(linkTarget(place, [far])).toBeNull();
  });
});
