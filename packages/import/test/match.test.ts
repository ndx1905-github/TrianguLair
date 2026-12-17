// SPDX-License-Identifier: MPL-2.0
import { newLocalPlaceId } from '@triangulair/data';
import { describe, expect, it } from 'vitest';

import {
  bboxAreaKm2,
  buildPlan,
  CELL_DEG,
  cellsOf,
  type CellCache,
  type OsmCandidate,
  FETCH_RULES,
  placesBBox,
  type BBoxLike,
  type OsmLookup,
  checkLink,
  classify,
  matchPlaces,
  osmLookupFromClient,
  readImportFile,
  resolveItem,
  summarizePlan,
  tileBBox,
  tileKey,
  type ImportedPlace,
  type OsmClientLike,
  type ParseResult,
} from '../src/index.ts';
import { fixtureBytes, fixtureLookup, maraisCandidates, openStore } from './helpers.ts';

const place = (name: string, lat?: number, lon?: number, extra: Partial<ImportedPlace> = {}): ImportedPlace => ({
  key: name,
  name,
  ...(lat !== undefined && { lat, lon: lon! }),
  tags: [],
  ids: {},
  ...extra,
});

function parse(rel: string): ParseResult {
  const o = readImportFile({ name: rel.split('/').pop()!, bytes: fixtureBytes(rel) });
  if (o.kind !== 'parsed') throw new Error(o.kind);
  return o.result;
}

describe('classify (pure)', () => {
  const pois = maraisCandidates();

  it('same name at the same spot: matched automatically', () => {
    const m = classify(place('Trattoria Da Lucia', 48.8591, 2.36215), pois);
    expect(m.kind).toBe('matched');
    if (m.kind === 'matched') expect(m.best.ref).toEqual({ type: 'node', id: 9123456702 });
  });

  it('a slightly different name nearby is still automatic', () => {
    const m = classify(place('Trattoria Lucia', 48.85912, 2.36218), pois);
    expect(m.kind).toBe('matched');
  });

  it('a way 130 m away by its center (my pin at its entrance), with the right name: matched', () => {
    const m = classify(place('Musée des Cartes', 48.8573, 2.3639), pois);
    expect(m.kind).toBe('matched');
    expect(m.candidates[0]!.ref).toEqual({ type: 'way', id: 412345678 });
  });

  it('the same name as a node 130 m away: matched only when the name is strong; a fair one is to check', () => {
    const museum = pois.find((p) => p.ref.id === 412345678)!;
    const node = { ...museum, ref: { type: 'node' as const, id: 77 } };
    expect(classify(place('Musée des Cartes Anciennes', 48.8573, 2.3639), [node]).kind).toBe('matched');
    expect(classify(place('Musée Cartes Anciens', 48.8573, 2.3639), [node]).kind).toBe('ambiguous');
  });

  it('a short name 400 m away is offered to check, never automatic', () => {
    const lucia = pois.find((p) => p.name === 'Trattoria Da Lucia')!;
    const m = classify(place('Lucia', lucia.lat + 0.0036, lucia.lon), [lucia]);
    expect(m.kind).toBe('ambiguous');
  });

  it('two similar candidates: to check, both offered', () => {
    const twins = [...pois, { ...pois.find((p) => p.name === 'Café Pendule')!, ref: { type: 'node' as const, id: 1 }, name: 'Café Pendule Bis', lat: 48.85906 }];
    const m = classify(place('Cafe Pendule', 48.85904, 2.36199), twins);
    expect(m.kind).toBe('ambiguous');
    expect(m.candidates.map((c) => c.name)).toEqual(expect.arrayContaining(['Café Pendule', 'Café Pendule Bis']));
  });

  it('no similar name around: manual point (nearby POIs still listed)', () => {
    const m = classify(place('Chez Mamie Rose', 48.8591, 2.3622), pois);
    expect(m.kind).toBe('manual');
  });

  it('a similar name too far away is not considered', () => {
    expect(classify(place('Trattoria Da Lucia', 48.87, 2.38), pois).kind).toBe('manual');
  });

  it('the address helps when the name is generic', () => {
    const withAddress = classify(place('Trattoria', 48.8592, 2.3622, { address: '12 Rue de Bretagne, 75003 Paris' }), pois);
    expect(withAddress.candidates[0]?.name).toBe('Trattoria Da Lucia');
  });
});

describe('place names of the area are no evidence (invented names)', () => {
  // About 100 m east of my pin, in an invented corner of Lisbon.
  const at = { lat: 38.7101, lon: -9.1402 };
  const east = (m: number) => at.lon + m / (111_320 * Math.cos((at.lat * Math.PI) / 180));
  const poi = (id: number, name: string, m: number, category: string, tags: Record<string, string> = {}): OsmCandidate => ({
    ref: { type: 'node', id },
    name,
    lat: at.lat,
    lon: east(m),
    category,
    tags: { name, ...tags },
  });

  it('"<Distinctive> <City>" next to "<City> <Generic>" (100 m): not found, the neighbour only as a place nearby', () => {
    for (const tags of [{ 'addr:city': 'Lisbon' }, {}]) {
      const m = classify(place('Red Heron Lisbon', at.lat, at.lon, tags['addr:city'] ? {} : { address: '12 Rua Nova, 1100-001 Lisbon' }), [
        poi(1, 'Lisbon Burger', 100, 'amenity=fast_food', tags),
      ]);
      expect(m.kind).toBe('manual');
      expect(m.candidates.map((c) => [c.name, c.nearby, c.shared])).toEqual([['Lisbon Burger', true, []]]);
      expect(m.candidates[0]!.similarity).toBeLessThanOrEqual(0.3);
    }
    // Generic words in common are no evidence either ("Kebab", "Pizza").
    const k = classify(place('Black Gull Kebab Lisbon', at.lat, at.lon), [poi(2, 'Lisbon Kebab', 40, 'amenity=fast_food', { 'addr:city': 'Lisbon' })]);
    expect(k.kind).toBe('manual');
  });

  it('"<Distinctive> <City>" and OSM "<Distinctive>": matched, the shared words told; the city neighbour comes after', () => {
    const m = classify(place('Red Heron Lisbon', at.lat, at.lon), [
      poi(1, 'Lisbon Burger', 30, 'amenity=fast_food', { 'addr:city': 'Lisbon' }),
      poi(3, 'Red Heron', 60, 'amenity=bar', { 'addr:city': 'Lisbon' }),
    ]);
    expect(m.kind).toBe('matched');
    if (m.kind !== 'matched') return;
    expect(m.best.ref.id).toBe(3);
    expect(m.best.shared).toEqual(['red', 'heron']);
    expect(m.candidates.map((c) => c.ref.id)).toEqual([3]);
  });

  it('the city name in the middle, or a district name, is set aside too', () => {
    const m = classify(place('Red Lisbon Heron', at.lat, at.lon), [poi(1, 'Lisbon Grill', 20, 'amenity=restaurant'), poi(3, 'Red Heron', 50, 'amenity=bar', { 'addr:city': 'Lisbon' })]);
    expect(m.kind).toBe('matched');
    if (m.kind === 'matched') expect(m.best.ref.id).toBe(3);
    const d = classify(place('Blue Tern Alverdia', at.lat, at.lon), [poi(4, 'Alverdia Pizza', 70, 'amenity=restaurant', { 'addr:suburb': 'Alverdia', 'addr:city': 'Lisbon' })]);
    expect(d.kind).toBe('manual');
    // From the text search's localities as well (a district Photon found).
    const e = classify(place('Blue Tern Alverdia', at.lat, at.lon), [poi(4, 'Alverdia Pizza', 70, 'amenity=restaurant')], undefined, undefined, ['Alverdia', 'Lisbon, Portugal']);
    expect(e.kind).toBe('manual');
  });

  it('a name made only of the city and a generic word matches only the very same words', () => {
    const near = [poi(1, 'Lisbon Burger', 20, 'amenity=fast_food', { 'addr:city': 'Lisbon' }), poi(2, 'Lisbon Bistro', 30, 'amenity=restaurant', { 'addr:city': 'Lisbon' })];
    const m = classify(place('Burger Lisbon', at.lat, at.lon), near);
    expect(m.kind).toBe('matched');
    if (m.kind === 'matched') expect(m.best.ref.id).toBe(1);
    expect(classify(place('Lisbon Kebab', at.lat, at.lon), near).kind).toBe('manual');
  });

  it('confident only when the shared words cover most of the shorter name, within the category’s plausible distance', () => {
    // One word of three in common: to check, never automatic.
    const partial = classify(place('Red Heron Tavern Sintrana', at.lat, at.lon), [poi(5, 'Red Heron', 20, 'amenity=bar')]);
    expect(partial.kind).not.toBe('manual');
    // A café 450 m away with the very name: to check; a park as far: matched.
    expect(classify(place('Velmora Quinteiro', at.lat, at.lon), [poi(6, 'Velmora Quinteiro', 450, 'amenity=cafe')]).kind).toBe('ambiguous');
    expect(classify(place('Velmora Quinteiro', at.lat, at.lon), [poi(7, 'Velmora Quinteiro', 450, 'leisure=park')]).kind).toBe('matched');
  });
});

describe('tiles', () => {
  it('a tile bbox contains the tile and its margin, and stays under the Overpass area limit', () => {
    const k = tileKey(48.8591, 2.3621, 0.01);
    const b = tileBBox(k, 0.01, 250);
    expect(b.south).toBeLessThan(48.85);
    expect(b.north).toBeGreaterThan(48.86);
    expect((b.north - b.south) * (b.east - b.west)).toBeLessThan(0.0006);
  });
});

describe('bulk requests', () => {
  const recorder = () => {
    const requests: BBoxLike[][] = [];
    const lookup: OsmLookup = {
      async inBBox() {
        return [];
      },
      async inBBoxes(b) {
        requests.push(b);
        return { candidates: [], truncated: false };
      },
    };
    return { lookup, requests };
  };

  it('a place alone gets a small bbox (the search radius), places close together share one', async () => {
    const { lookup, requests } = recorder();
    await matchPlaces([place('A', 48.8501, 2.3501), place('B', 48.8503, 2.3504), place('C', 45.7601, 4.8301)], lookup);
    expect(requests).toHaveLength(1);
    const boxes = requests[0]!;
    expect(boxes).toHaveLength(2);
    for (const b of boxes) expect(bboxAreaKm2(b)).toBeLessThan(0.35);
  });

  it('two places at opposite corners of a tile get one bbox each, not the whole tile', async () => {
    const { lookup, requests } = recorder();
    await matchPlaces([place('A', 48.8501, 2.3501), place('B', 48.8599, 2.3599)], lookup);
    expect(requests[0]).toHaveLength(2);
  });

  it('requests stay under the osm client caps, even far north', async () => {
    const { lookup, requests } = recorder();
    const ps = Array.from({ length: 300 }, (_, i) => place(`P${i}`, 78 + (i % 20) * 0.05, 15 + Math.floor(i / 20) * 0.05));
    await matchPlaces(ps, lookup);
    for (const r of requests) {
      expect(r.length).toBeLessThanOrEqual(FETCH_RULES.maxBBoxesPerRequest);
      expect(r.reduce((s, b) => s + (b.north - b.south) * (b.east - b.west), 0)).toBeLessThanOrEqual(0.006);
    }
  });

  it('a place near a bbox edge still sees a POI just inside its radius', () => {
    const b = placesBBox([{ lat: 60, lon: 10 }], 250);
    // 240 m east at 60° N.
    expect(10 + 240 / (111_320 * Math.cos((60 * Math.PI) / 180))).toBeLessThan(b.east);
  });
});

describe('matchPlaces (fixture lookup, offline)', () => {
  it('one bbox query for the tile, searches only for places without coordinates; progress counts places', async () => {
    const lookup = fixtureLookup();
    const ps = [
      place('Trattoria Da Lucia', 48.8591, 2.36215),
      place('Café Pendule', 48.85904, 2.36199),
      place('Le Comptoir des Archives', 48.85961, 2.36319),
      place('Fromagerie Martin'),
      place('Nowhere at all'),
    ];
    const progress: [number, number][] = [];
    const m = await matchPlaces(ps, lookup, { onProgress: (d, t) => progress.push([d, t]) });
    expect(lookup.bboxCalls).toBe(1);
    expect(lookup.searchCalls).toEqual(['Fromagerie Martin', 'Nowhere at all']);
    expect(m.get('Trattoria Da Lucia')!.kind).toBe('matched');
    // Found by name only: never automatic.
    expect(m.get('Fromagerie Martin')!.kind).toBe('ambiguous');
    expect(m.get('Nowhere at all')!.kind).toBe('unlocated');
    expect(progress[0]).toEqual([0, 5]);
    expect(progress.at(-1)).toEqual([5, 5]);
  });

  it('source ids and zones are not looked up', async () => {
    const lookup = fixtureLookup();
    const m = await matchPlaces(
      [
        place('A', 48.8, 2.3, { ids: { osm: { type: 'node', id: 5 } } }),
        place('Zone', 48.8, 2.3, { shape: { geometry: { type: 'LineString', coordinates: [[2.3, 48.8], [2.31, 48.81]] } } }),
      ],
      lookup,
    );
    expect(lookup.bboxCalls).toBe(0);
    expect(m.get('A')!.kind).toBe('source');
    expect(m.get('Zone')!.kind).toBe('manual');
  });

  it('Overpass down: the text search (Photon) still finds the place; both down: manual points, flagged', async () => {
    const m = await matchPlaces([place('Trattoria Da Lucia', 48.8591, 2.36215)], fixtureLookup({ failBBox: true }));
    expect(m.get('Trattoria Da Lucia')!.kind).toBe('matched');
    const down = fixtureLookup({ failBBox: true });
    down.search = async () => {
      throw new Error('offline');
    };
    const m2 = await matchPlaces([place('Trattoria Da Lucia', 48.8591, 2.36215)], down);
    expect(m2.get('Trattoria Da Lucia')).toEqual({ kind: 'manual', candidates: [], lookupFailed: true });
    const m3 = await matchPlaces([place('Trattoria Da Lucia', 48.8591, 2.36215)], fixtureLookup({ failBBox: true }), { secondPass: false });
    expect(m3.get('Trattoria Da Lucia')).toEqual({ kind: 'manual', candidates: [], lookupFailed: true });
    // Overpass down and the search answers but finds nothing: not checked (to try again), never
    // "nothing on OpenStreetMap".
    const empty = fixtureLookup({ failBBox: true });
    empty.search = async () => [];
    const m4 = await matchPlaces([place('Trattoria Da Lucia', 48.8591, 2.36215)], empty);
    expect(m4.get('Trattoria Da Lucia')).toEqual({ kind: 'manual', candidates: [], lookupFailed: true });
  });

  it('cancel stops the matching', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(matchPlaces([place('X', 48.8, 2.3)], fixtureLookup(), { signal: ac.signal })).rejects.toThrow();
  });
});

describe('osmLookupFromClient', () => {
  it('adapts the osm client (bbox limit, Photon-only search)', async () => {
    const calls: unknown[] = [];
    const client: OsmClientLike = {
      overpass: {
        async inBBox(b, o) {
          calls.push(['bbox', b, o?.limit]);
          return [
            { ref: { type: 'node', id: 1 }, name: 'A', location: { lat: 1, lon: 2 }, primaryTag: { key: 'amenity', value: 'bar' }, address: { formatted: '1 Rue X' }, tags: { name: 'A' } },
            { ref: { type: 'node', id: 2 }, location: { lat: 1, lon: 2 }, address: {}, tags: {} },
          ];
        },
      },
      search: {
        async search(q, o) {
          calls.push(['search', q, o?.mode]);
          return [{ ref: { type: 'way', id: 3 }, name: 'B', label: 'Paris', location: { lat: 3, lon: 4 }, kind: 'poi', osmKey: 'shop', osmValue: 'books' }];
        },
      },
    };
    const l = osmLookupFromClient(client);
    expect(await l.inBBox({ south: 0, west: 0, north: 1, east: 1 })).toEqual([
      { ref: { type: 'node', id: 1 }, name: 'A', lat: 1, lon: 2, category: 'amenity=bar', address: '1 Rue X', tags: { name: 'A' } },
    ]);
    expect(await l.search!('B', {})).toEqual([{ ref: { type: 'way', id: 3 }, name: 'B', lat: 3, lon: 4, category: 'shop=books', address: 'Paris', kind: 'poi' }]);
    expect(calls).toEqual([
      ['bbox', { south: 0, west: 0, north: 1, east: 1 }, 500],
      ['search', 'B', 'autocomplete'],
    ]);
  });
});

describe('plan: preview groups, choices, duplicates, existing saves, tags', () => {
  it('My Maps file against the Marais fixture: matched / to check / manual', async () => {
    const r = parse('kml/my-maps.kml');
    const plan = buildPlan(r, await matchPlaces(r.places, fixtureLookup()), null);
    const s = summarizePlan(plan);
    // The museum is a way whose center is 130 m from the pin: matched (its edge is close).
    expect(s).toMatchObject({ total: 5, matched: 2, ambiguous: 0, manual: 3, toCreate: 5, linkedToOsm: 2 });
    const musee = plan.items.find((i) => i.place.name === 'Musée des Cartes')!;
    expect(musee.resolution.kind).toBe('osm');
    // Tags: folders → new tags with the My Maps colors.
    expect(plan.tags.map((t) => [t.source.name, t.count, t.action])).toEqual([
      ['Restaurants', 2, { kind: 'create', name: 'Restaurants', color: '#E65100' }],
      ['Culture', 3, { kind: 'create', name: 'Culture', color: '#0288D1' }],
    ]);
  });

  it('two entries for the same OSM place are folded; choosing a candidate refreshes it', async () => {
    const ps = [place('Trattoria Da Lucia', 48.8591, 2.36215), place('Trattoria Lucia', 48.85912, 2.36218), place('Café Horloge!', 48.8572, 2.3655)];
    const r: ParseResult = { format: 'csv', places: ps, tags: [], warnings: [] };
    let plan = buildPlan(r, await matchPlaces(ps, fixtureLookup()), null);
    expect(plan.items[1]!.duplicateOf).toBe(plan.items[0]!.key);
    const third = plan.items[2]!;
    expect(third.resolution.kind).toBe('manual');
    plan = resolveItem(plan, third.key, { kind: 'osm', candidate: maraisCandidates().find((c) => c.name === 'Trattoria Da Lucia')! }, null);
    expect(plan.items[2]!.duplicateOf).toBe(plan.items[0]!.key);
    plan = resolveItem(plan, plan.items[0]!.key, { kind: 'skip' }, null);
    expect(plan.items[1]!.duplicateOf).toBeNull();
    expect(plan.items[2]!.duplicateOf).toBe(plan.items[1]!.key);
  });

  it('two manual points within 30 m with similar names are folded', () => {
    const ps = [place('Chez Mamie Rose', 48.8648, 2.3555), place('Chez Mamie-Rose', 48.86482, 2.35552), place('Chez Mamie Rose', 48.87, 2.36)];
    const plan = buildPlan({ format: 'csv', places: ps, tags: [], warnings: [] }, new Map(), null);
    expect(plan.items.map((i) => i.duplicateOf)).toEqual([null, ps[0]!.key, null]);
  });

  it('existing saves are recognized: same OSM place, or a manual point nearby with a similar name; tags map by name', async () => {
    const store = openStore();
    const pizza = store.createTag({ name: 'Restaurants', color: '#111111' });
    store.putSave({ place: { osm: { type: 'node', id: 9123456702 }, name: 'Trattoria Da Lucia', geometry: { type: 'Point', coordinates: [2.3621507, 48.8591004] } }, tagIds: [pizza] });
    const mamie = newLocalPlaceId();
    store.putSave({ place: { id: mamie, name: 'Chez Mamie Rose', geometry: { type: 'Point', coordinates: [2.35551, 48.86481] } } });
    const r = parse('kml/my-maps.kml');
    const plan = buildPlan(r, await matchPlaces(r.places, fixtureLookup()), store.repo);
    const by = (n: string) => plan.items.find((i) => i.place.name === n)!;
    expect(by('Trattoria Da Lucia').existing).toMatchObject({ placeId: 'osm:node/9123456702', reason: 'same-place' });
    expect(by('Chez Mamie Rose').existing).toMatchObject({ placeId: mamie, reason: 'nearby-similar' });
    expect(plan.tags.find((t) => t.source.name === 'Restaurants')!.action).toEqual({ kind: 'map', tagId: pizza });
    expect(summarizePlan(plan)).toMatchObject({ toMerge: 2, toCreate: 3 });
  });
});

describe('progressive results, second pass, cell cache', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('each batch’s outcomes come as soon as it answers, before the run ends; the second pass follows', async () => {
    const pois = maraisCandidates();
    const lucia = pois.find((p) => p.name === 'Trattoria Da Lucia')!;
    // Two regions far apart: two requests, the second one slow.
    const far = { ...lucia, ref: { type: 'node' as const, id: 5 }, name: 'Volubel Tisaro', lat: 45.76, lon: 4.83 };
    const all = [...pois, far];
    const searches: string[] = [];
    const lookup: OsmLookup = {
      async inBBox() {
        return [];
      },
      async inBBoxes(boxes) {
        const lyon = boxes.some((b) => b.south < 46);
        await sleep(lyon ? 150 : 5);
        return { candidates: all.filter((c) => boxes.some((b) => c.lat >= b.south && c.lat <= b.north && c.lon >= b.west && c.lon <= b.east)), truncated: false };
      },
      async search(q) {
        searches.push(q);
        return [];
      },
    };
    const events: [string, string, boolean, number][] = [];
    const t0 = Date.now();
    await matchPlaces([place('Trattoria Da Lucia', 48.8591, 2.36215), place('Volubel Tisaro', 45.7601, 4.8301), place('Nothing Here', 48.8592, 2.3622)], lookup, {
      maxBBoxesPerRequest: 1,
      onOutcome: (k, o, final) => events.push([k, o.kind, final, Date.now() - t0]),
    });
    const first = events.find((e) => e[0] === 'Trattoria Da Lucia')!;
    const last = events.find((e) => e[0] === 'Volubel Tisaro')!;
    expect(first[1]).toBe('matched');
    expect(first[2]).toBe(true);
    expect(first[3]).toBeLessThan(last[3]);
    // Not found by the bbox query: told once (not final), then again after its search.
    expect(events.filter((e) => e[0] === 'Nothing Here').map((e) => e[2])).toEqual([false, true]);
    expect(searches).toEqual(['Nothing Here']);
  });

  it('cells answered once are kept: a second run asks the server nothing and gives the same outcomes', async () => {
    const store = new Map<string, OsmCandidate[]>();
    const cache: CellCache = {
      get: (k) => store.get(k),
      set: (cells) => cells.forEach((v, k) => store.set(k, v)),
    };
    const lookup = fixtureLookup();
    const ps = [place('Trattoria Da Lucia', 48.8591, 2.36215), place('Café Pendule', 48.85904, 2.36199)];
    const m1 = await matchPlaces(ps, lookup, { cache, secondPass: false });
    expect(lookup.bboxCalls).toBe(1);
    expect(store.size).toBeGreaterThan(0);
    // Every cell is on the grid, and the request covered whole cells.
    for (const k of store.keys()) expect(k).toMatch(/^-?\d+:-?\d+$/);
    const m2 = await matchPlaces(ps, lookup, { cache, secondPass: false });
    expect(lookup.bboxCalls).toBe(1);
    expect([...m2.values()].map((o) => o.kind)).toEqual([...m1.values()].map((o) => o.kind));
    expect(m2.get('Trattoria Da Lucia')!.kind).toBe('matched');
    // A cell missing: asked again.
    store.delete([...store.keys()][0]!);
    await matchPlaces(ps, lookup, { cache, secondPass: false });
    expect(lookup.bboxCalls).toBe(2);
  });

  it('cellsOf: the grid cells of a bbox and their extent', () => {
    const c = cellsOf({ south: 48.8501, west: 2.3501, north: 48.8539, east: 2.3519 });
    expect(c.keys).toHaveLength(2 * 1);
    expect(c.bbox.south).toBeLessThanOrEqual(48.8501);
    expect(c.bbox.north).toBeGreaterThanOrEqual(48.8539);
    expect(c.bbox.north - c.bbox.south).toBeCloseTo(2 * CELL_DEG, 6);
  });
});

describe('checkLink (a link already made, today’s rules)', () => {
  const at = { lat: 38.7101, lon: -9.1402 };
  const c = (name: string, dLon = 0, category = 'amenity=fast_food', tags: Record<string, string> = {}): OsmCandidate => ({
    ref: { type: 'node', id: 1 },
    name,
    lat: at.lat,
    lon: at.lon + dLon,
    category,
    tags: { name, ...tags },
  });

  it('only the city in common: suspicious; the distinctive words in common: ok; far for its category: suspicious', () => {
    const wrong = checkLink(place('Red Heron Lisbon', at.lat, at.lon), c('Lisbon Burger', 0.001, 'amenity=fast_food', { 'addr:city': 'Lisbon' }));
    expect(wrong).toMatchObject({ verdict: 'suspicious', concerns: ['no-shared-words'], shared: [] });
    const right = checkLink(place('Red Heron Lisbon', at.lat, at.lon), c('Red Heron', 0.0005, 'amenity=bar', { 'addr:city': 'Lisbon' }));
    expect(right).toMatchObject({ verdict: 'ok', concerns: [], shared: ['red', 'heron'] });
    const far = checkLink(place('Red Heron', at.lat, at.lon), c('Red Heron', 0.008, 'amenity=bar'));
    expect(far.concerns).toEqual(['far']);
    // Position unknown: the name only.
    expect(checkLink(place('Red Heron'), c('Red Heron', 0.008, 'amenity=bar')).verdict).toBe('ok');
    expect(checkLink(place('Red Heron Sintrana'), c('Heron Marvila', 0, 'amenity=bar')).concerns).toEqual(['partial-name']);
  });
});

describe('multilingual names and the base map', () => {
  const at = { lat: 43.2961, lon: 5.3699 };
  const poi = (name: string, dLat: number, extra: Partial<OsmCandidate> = {}): OsmCandidate => ({
    ref: { type: 'node', id: Math.round(dLat * 1e6) + 7 },
    name,
    lat: at.lat + dLat,
    lon: at.lon,
    category: 'tourism=museum',
    ...extra,
  });

  it('matches my name against name:fr, alt_name, official_name, old_name, short_name', () => {
    const mine = place('Salles du Musée de la Mer', at.lat, at.lon);
    const m = classify(mine, [poi('Sea Museum Rooms', 0.0002, { tags: { name: 'Sea Museum Rooms', 'name:fr': 'Salles du Musée de la Mer', tourism: 'museum' } })]);
    expect(m.kind).toBe('matched');
    expect(m.candidates[0]!.similarity).toBeGreaterThanOrEqual(0.95);
    for (const key of ['alt_name', 'official_name', 'old_name', 'short_name', 'name:it']) {
      const r = classify(mine, [poi('Sea Museum Rooms', 0.0002, { tags: { name: 'Sea Museum Rooms', [key]: 'Salles du Musée de la Mer' } })]);
      expect(r.candidates[0]?.similarity ?? 0, key).toBeGreaterThan(0.85);
    }
    // Without the names: only a place nearby.
    expect(classify(mine, [poi('Sea Museum Rooms', 0.0002)]).kind).toBe('manual');
  });

  it('boosts a place of the base map within 50 m whose name matches', () => {
    const mine = place('Galerie Brindille', at.lat, at.lon);
    const plain = classify(mine, [poi('Atelier Galerie Brindille Nord', 0.0003)]);
    const tile = classify(mine, [poi('Atelier Galerie Brindille Nord', 0.0003, { fromBaseMap: true })]);
    expect(tile.candidates[0]!.similarity).toBeCloseTo(Math.min(1, plain.candidates[0]!.similarity + 0.08), 5);
    // Farther than 50 m, or no name in common: no boost.
    const far = classify(mine, [poi('Atelier Galerie Brindille Nord', 0.001, { fromBaseMap: true })]);
    const farPlain = classify(mine, [poi('Atelier Galerie Brindille Nord', 0.001)]);
    expect(far.candidates[0]!.similarity).toBeCloseTo(farPlain.candidates[0]!.similarity, 5);
    const other = classify(mine, [poi('Boulangerie Zéphyr', 0.0002, { fromBaseMap: true })]);
    expect(other.candidates.every((c) => c.nearby)).toBe(true);
  });
});
