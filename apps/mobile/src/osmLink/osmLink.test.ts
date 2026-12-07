/**
 * Linking my places to OpenStreetMap in bulk (match.ts), the review state (review.ts) and the
 * cuisine sub-tags (tags/cuisine.ts).
 */
import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { DataStore, type PlaceRecord } from '@triangulair/data';
import type { MatchOutcome, OsmCandidate, OsmLookup, ScoredCandidate } from '@triangulair/import';

import { SqlJsDriver } from '../data/sqljsDriver';
import { applyCuisineCleanup, applyCuisinePlans, cuisineCleanup, cuisinePlan, cuisinePlansFor, cuisineTagName, NEW_PARENT_ID, parseCuisine, prettifyCuisine, restaurantTag, undoCuisineCleanup, type TagLike } from '../tags/cuisine';
import { auditLinks, linkedPlaces } from './audit';
import {
  applyLinks,
  confidentChoices,
  findMatches,
  linkRecordsOf,
  matchOf,
  placesInScope,
  summarize,
  undoLinks,
  undoUnlinks,
  unlinkPlaces,
  withoutCandidate,
  withTiles,
  type PlaceMatch,
} from './match';
import {
  currentOf,
  emptyReview,
  forget,
  forgetLinks,
  keep,
  keepLinks,
  nextOf,
  parseReview,
  progressOf,
  reconsider,
  recordLinks,
  refuse,
  refusedOf,
  reviewQueue,
  skip,
  withMatches,
} from './review';

async function store(): Promise<DataStore> {
  const SQL = await initSqlJs();
  let n = 0;
  return DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:me', actor: 'cc'.repeat(16), newId: () => `id${++n}` });
}

const pt = (lat: number, lon: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });
const cand = (id: number, name: string, lat: number, lon: number, extra: Partial<OsmCandidate> = {}): OsmCandidate => ({
  ref: { type: 'node', id },
  name,
  lat,
  lon,
  category: 'amenity=restaurant',
  ...extra,
});
const scored = (c: OsmCandidate, similarity: number, distanceM: number): ScoredCandidate => ({ ...c, similarity, distanceM, score: similarity });

/** A lookup answering from a fixed list of POIs (in the asked bboxes). */
function lookupOf(pois: OsmCandidate[], fail = false): OsmLookup & { calls: number } {
  const inside = (b: { south: number; north: number; west: number; east: number }) => pois.filter((p) => p.lat >= b.south && p.lat <= b.north && p.lon >= b.west && p.lon <= b.east);
  const l = {
    calls: 0,
    async inBBox(b: { south: number; north: number; west: number; east: number }) {
      l.calls++;
      if (fail) throw new Error('offline');
      return inside(b);
    },
    async inBBoxes(bs: { south: number; north: number; west: number; east: number }[]) {
      l.calls++;
      if (fail) throw new Error('offline');
      return { candidates: bs.flatMap(inside), truncated: false };
    },
  };
  return l;
}

describe('bulk matching summary', () => {
  const me = { id: 'local:a', name: 'Chez Lucia', lat: 48.85, lon: 2.35 };

  it('sorts the engine outcomes into confident, doubtful, none and failed', () => {
    const lucia = scored(cand(1, 'Chez Lucia', 48.85, 2.3501), 1, 7);
    const other = scored(cand(2, 'Lucia Bis', 48.8502, 2.35), 0.6, 22);
    const matched: MatchOutcome = { kind: 'matched', best: lucia, candidates: [lucia, other] };
    expect(matchOf(me, matched)).toMatchObject({ kind: 'confident', candidates: [{ name: 'Chez Lucia', distanceM: 7 }, { name: 'Lucia Bis' }] });
    // An OSM place already in my places is never linked automatically (it would merge two saves).
    expect(matchOf(me, matched, (id) => id === 'osm:node/1')).toMatchObject({ kind: 'doubtful', candidates: [{ alreadyMine: true }, {}] });
    expect(matchOf(me, { kind: 'ambiguous', candidates: [lucia, other] }).kind).toBe('doubtful');
    expect(matchOf(me, { kind: 'manual', candidates: [] }).kind).toBe('none');
    expect(matchOf(me, { kind: 'manual', candidates: [], lookupFailed: true }).kind).toBe('failed');
    expect(matchOf(me, undefined).kind).toBe('failed');
    const all = [matchOf(me, matched), matchOf(me, { kind: 'ambiguous', candidates: [lucia] }), matchOf(me, { kind: 'manual', candidates: [] })];
    expect(summarize(all)).toEqual({ total: 3, confident: 1, doubtful: 1, none: 1, failed: 0 });
  });

  it('runs the import engine: batched bbox lookups, the base map’s places completing or replacing the network', async () => {
    const places = [
      { id: 'local:a', name: 'Chez Lucia', lat: 48.85, lon: 2.35 },
      { id: 'local:b', name: 'Boulangerie du Coin', lat: 48.86, lon: 2.36 },
      { id: 'local:c', name: 'Nowhere', lat: 48.87, lon: 2.37 },
    ].map((p) => ({ ...p, osmType: null, osmId: null, kind: 'place', category: null, address: null, geometry: pt(p.lat, p.lon) }) as unknown as PlaceRecord);
    const net = lookupOf([cand(1, 'Chez Lucia', 48.85003, 2.35002)]);
    const tiles = [{ name: 'Boulangerie du Coin', lat: 48.86002, lon: 2.36001, osmCategory: 'shop=bakery', ref: { type: 'node' as const, id: 2 } }];
    const r = await findMatches(places, net, { tiles });
    expect(r.map((m) => m.kind)).toEqual(['confident', 'confident', 'none']);
    expect(r[1]!.candidates[0]).toMatchObject({ ref: { type: 'node', id: 2 }, category: 'shop=bakery' });
    expect(net.calls).toBe(1);
    // Offline: the tiles answer where they have places; elsewhere the lookup failed.
    const off = await findMatches(places, lookupOf([], true), { tiles });
    expect(off.map((m) => m.kind)).toEqual(['failed', 'confident', 'failed']);
    // No tiles: the lookup as it is.
    expect(withTiles(net, [])).toBe(net);
  });

  it('links the confident matches in one change, keeping my tags, comment, status, rating and lists; undone in one change', async () => {
    const s = await store();
    const tag = s.createTag({ name: 'Food' });
    const list = s.createList({ name: 'Tour', kind: 'manual' });
    s.putSave({ place: { id: 'local:aaaa0001', name: 'chez lucia', geometry: pt(48.85, 2.35) }, tagIds: [tag], comment: 'Great', status: 'tried', rating: 4 });
    s.putSave({ place: { id: 'local:aaaa0002', name: 'Spot', geometry: pt(48.86, 2.36) } });
    s.addToList(list, 'local:aaaa0001');
    const places = placesInScope(s.repo, null);
    expect(places.map((p) => p.id).sort()).toEqual(['local:aaaa0001', 'local:aaaa0002']);
    expect(placesInScope(s.repo, null, new Set(['local:aaaa0002'])).map((p) => p.id)).toEqual(['local:aaaa0001']);
    const matches: PlaceMatch[] = [
      { placeId: 'local:aaaa0001', name: 'chez lucia', lat: 48.85, lon: 2.35, kind: 'confident', candidates: [{ ref: { type: 'node', id: 7 }, name: 'Chez Lucia', lat: 48.8501, lon: 2.3501, category: 'amenity=restaurant', tags: { amenity: 'restaurant', cuisine: 'italian', opening_hours: 'Mo-Su 12:00-14:00' }, similarity: 1, distanceM: 13 }] },
      { placeId: 'local:aaaa0002', name: 'Spot', lat: 48.86, lon: 2.36, kind: 'doubtful', candidates: [] },
    ];
    const choices = confidentChoices(matches, (id) => s.repo.getPlace(id));
    expect(choices).toHaveLength(1);
    const heads = s.heads();
    const batch = applyLinks(s, choices, 1000);
    expect(batch.links).toEqual([expect.objectContaining({ to: 'osm:node/7', name: 'Chez Lucia' })]);
    const save = s.repo.getMySaveForPlace('osm:node/7')!;
    expect(save).toMatchObject({ comment: 'Great', status: 'tried', rating: 4, tagIds: [tag] });
    expect(s.repo.getPlace('osm:node/7')).toMatchObject({ name: 'Chez Lucia', lat: 48.8501, openingHours: 'Mo-Su 12:00-14:00', osmTags: { cuisine: 'italian' } });
    expect(s.repo.getMySaveForPlace('local:aaaa0001')).toBeNull();
    expect(s.repo.listItems(list)).toEqual([s.saveId('osm:node/7')]);
    expect(s.heads()).not.toEqual(heads);
    // Undo: back to my own point, as it was.
    expect(undoLinks(s, batch)).toBe(1);
    expect(s.repo.getMySaveForPlace('local:aaaa0001')).toMatchObject({ comment: 'Great', status: 'tried', rating: 4 });
    expect(s.repo.getPlace('local:aaaa0001')).toMatchObject({ name: 'chez lucia', lat: 48.85 });
    expect(s.repo.listItems(list)).toEqual([s.saveId('local:aaaa0001')]);
    // A place linked meanwhile is skipped.
    expect(applyLinks(s, [{ from: { ...choices[0]!.from, osmType: 'node' }, to: choices[0]!.to }]).links).toEqual([]);
  });
});

describe('a city name in common is no match (invented names)', () => {
  const asRecord = (p: { id: string; name: string; lat: number; lon: number }) =>
    ({ ...p, osmType: null, osmId: null, kind: 'place', category: null, address: null, geometry: pt(p.lat, p.lon) }) as unknown as PlaceRecord;

  it('"Red Heron Lisbon" is not linked to "Lisbon Burger" 100 m away: not found, the burger only as a place nearby', async () => {
    const me = asRecord({ id: 'local:a', name: 'Red Heron Lisbon', lat: 38.7101, lon: -9.1402 });
    const burger = cand(1, 'Lisbon Burger', 38.7101, -9.13905, { category: 'amenity=fast_food', tags: { name: 'Lisbon Burger', 'addr:city': 'Lisbon' } });
    const [r] = await findMatches([me], lookupOf([burger]));
    expect(r).toMatchObject({ kind: 'none', candidates: [{ name: 'Lisbon Burger', nearby: true }] });
    // The right one there too: confident, with the words in common.
    const heron = cand(2, 'Red Heron', 38.71012, -9.14015, { category: 'amenity=bar', tags: { name: 'Red Heron', 'addr:city': 'Lisbon' } });
    const [r2] = await findMatches([me], lookupOf([burger, heron]));
    expect(r2).toMatchObject({ kind: 'confident', candidates: [{ name: 'Red Heron', shared: ['red', 'heron'] }] });
  });

  it('"Not this one": the candidate is never proposed again for that place; the match becomes one to check', async () => {
    const me = asRecord({ id: 'local:a', name: 'Red Heron', lat: 38.7101, lon: -9.1402 });
    const heron = cand(2, 'Red Heron', 38.71012, -9.14015, { category: 'amenity=bar' });
    const heron2 = cand(3, 'Red Heron Annex', 38.7102, -9.1401, { category: 'amenity=bar' });
    const [first] = await findMatches([me], lookupOf([heron, heron2]));
    expect(first!.kind).toBe('confident');
    const s = refuse(withMatches(emptyReview(), [first!], 1), 'local:a', heron.ref);
    expect([...refusedOf(s, 'local:a')]).toEqual(['node/2']);
    expect(s.matches['local:a']!.candidates.map((c) => c.name)).toEqual(['Red Heron Annex']);
    const [again] = await findMatches([me], lookupOf([heron, heron2]), { refused: (id) => refusedOf(s, id) });
    expect(again).toMatchObject({ kind: 'doubtful', candidates: [{ name: 'Red Heron Annex' }] });
    expect(withoutCandidate(first!, heron.ref).candidates.map((c) => c.name)).toEqual(['Red Heron Annex']);
    expect(parseReview(JSON.stringify(s))).toEqual(s);
  });

  it('confidentChoices: only the ticked places', () => {
    const one = (id: string): PlaceMatch => ({ placeId: id, name: id, lat: 0, lon: 0, kind: 'confident', candidates: [{ ref: { type: 'node', id: 1 }, name: 'X', lat: 0, lon: 0, category: null, similarity: 1, distanceM: 1 }] });
    const place = (id: string) => asRecord({ id, name: id, lat: 0, lon: 0 });
    expect(confidentChoices([one('a'), one('b')], place, new Set(['b'])).map((c) => c.from.id)).toEqual(['b']);
  });
});

describe('unlinking after the fact, and checking the links', () => {
  it('a link remembered on the device: unlinked back to my former point and name, my tags and comment kept; undone', async () => {
    const s = await store();
    const tag = s.createTag({ name: 'Food' });
    s.putSave({ place: { id: 'local:aaaa0001', name: 'Red Heron Lisbon', geometry: pt(38.7101, -9.1402) }, tagIds: [tag], comment: 'Great', rating: 5 });
    const from = s.repo.getPlace('local:aaaa0001')!;
    const wrong = { ref: { type: 'node' as const, id: 9 }, name: 'Lisbon Burger', lat: 38.7101, lon: -9.13905, category: 'amenity=fast_food', tags: { name: 'Lisbon Burger', 'addr:city': 'Lisbon' }, similarity: 0.92, distanceM: 100 };
    const batch = applyLinks(s, [{ from, to: wrong }], 1000);
    let r = recordLinks(emptyReview(), linkRecordsOf(batch, { auto: true, via: 'bulk', at: Date.now() }));
    expect(r.links['osm:node/9']).toMatchObject({ from: { id: 'local:aaaa0001', name: 'Red Heron Lisbon', lat: 38.7101 }, osmName: 'Lisbon Burger', auto: true });
    expect(parseReview(JSON.stringify(r))).toEqual(r);

    // The check: suspicious, the reason told; kept links come after.
    const rows = auditLinks(linkedPlaces(s.repo), r);
    expect(rows).toEqual([expect.objectContaining({ placeId: 'osm:node/9', mine: 'Red Heron Lisbon', osmName: 'Lisbon Burger', verdict: 'suspicious', concerns: ['no-shared-words'], distanceM: 100, auto: true })]);
    expect(auditLinks(linkedPlaces(s.repo), r, { autoOnly: true })).toHaveLength(1);
    expect(auditLinks(linkedPlaces(s.repo), keepLinks(r, ['osm:node/9']))[0]!.kept).toBe(true);

    const u = unlinkPlaces(s, [{ placeId: 'osm:node/9', before: r.links['osm:node/9']!.from }]);
    expect(u.unlinks).toEqual([{ from: expect.objectContaining({ id: 'osm:node/9' }), to: 'local:aaaa0001' }]);
    r = forgetLinks(r, ['osm:node/9']);
    expect(r.links).toEqual({});
    expect(s.repo.getPlace('local:aaaa0001')).toMatchObject({ name: 'Red Heron Lisbon', lat: 38.7101, lon: -9.1402, osmType: null });
    expect(s.repo.getMySaveForPlace('local:aaaa0001')).toMatchObject({ comment: 'Great', rating: 5, tagIds: [tag] });
    expect(s.repo.getMySaveForPlace('osm:node/9')).toBeNull();
    expect(undoUnlinks(s, u)).toBe(1);
    expect(s.repo.getMySaveForPlace('osm:node/9')).toMatchObject({ comment: 'Great' });
  });

  it('a link this device does not remember: my own name if I gave one, else it cannot be checked; unlinked where the OSM place is', async () => {
    const s = await store();
    s.putSave({ place: { osm: { type: 'node', id: 5 }, name: 'Lisbon Kebab', category: 'amenity=fast_food', geometry: pt(38.71, -9.14) }, customName: 'Blue Tern' });
    s.putSave({ place: { osm: { type: 'node', id: 6 }, name: 'Velmora', category: 'amenity=bar', geometry: pt(38.72, -9.14) } });
    const rows = auditLinks(linkedPlaces(s.repo), emptyReview());
    expect(rows.map((x) => [x.placeId, x.mine, x.verdict])).toEqual([
      ['osm:node/5', 'Blue Tern', 'suspicious'],
      ['osm:node/6', null, 'unknown'],
    ]);
    const u = unlinkPlaces(s, [{ placeId: 'osm:node/6' }], () => 'local:new00001');
    expect(u.unlinks[0]!.to).toBe('local:new00001');
    expect(s.repo.getPlace('local:new00001')).toMatchObject({ name: 'Velmora', lat: 38.72, osmType: null });
  });
});

describe('review queue state', () => {
  const m = (placeId: string, kind: PlaceMatch['kind']): PlaceMatch => ({
    placeId,
    name: placeId,
    lat: 0,
    lon: 0,
    kind,
    candidates: kind === 'none' ? [] : [{ ref: { type: 'node', id: 1 }, name: 'X', lat: 0, lon: 0, category: null, tags: { a: 'b' }, similarity: 0.7, distanceM: 30 }],
  });

  it('orders the queue: places with candidates first, not searched last, skipped at the end; kept left out', () => {
    let s = withMatches(emptyReview(), [m('a', 'none'), m('b', 'doubtful'), m('c', 'failed')], 5);
    expect(s.matches.b!.candidates[0]).not.toHaveProperty('tags');
    expect(s.matches.c).toBeUndefined();
    const ids = ['a', 'b', 'c', 'd'];
    expect(reviewQueue(s, ids)).toEqual(['b', 'a', 'c', 'd']);
    s = skip(s, ['b']);
    expect(reviewQueue(s, ids)).toEqual(['a', 'c', 'd', 'b']);
    s = keep(s, ['a']);
    expect(reviewQueue(s, ids)).toEqual(['c', 'd', 'b']);
    expect(progressOf(s, ids)).toEqual({ kept: 1, open: 3 });
    s = reconsider(s, ['a']);
    expect(reviewQueue(s, ids)).toEqual(['a', 'c', 'd', 'b']);
    s = forget(keep(s, ['a']), ['a', 'b']);
    expect(s.kept).toEqual([]);
    expect(s.matches.b).toBeUndefined();
  });

  it('the one-by-one queue moves on and resumes where it was left', () => {
    const q = ['a', 'b', 'c'];
    expect(nextOf(q, 'a')).toBe('b');
    expect(nextOf(q, 'c')).toBe('a');
    expect(nextOf(['a'], 'a')).toBeNull();
    expect(currentOf({ ...emptyReview(), current: 'b' }, q)).toBe('b');
    expect(currentOf({ ...emptyReview(), current: 'gone' }, q)).toBe('a');
  });

  it('is kept on the device as JSON; anything unreadable is an empty review', () => {
    const s = keep(withMatches(emptyReview(), [m('b', 'doubtful')], 5), ['a']);
    expect(parseReview(JSON.stringify(s))).toEqual(s);
    expect(parseReview('{bad')).toEqual(emptyReview());
    expect(parseReview(JSON.stringify({ v: 2 }))).toEqual(emptyReview());
    expect(parseReview(null)).toEqual(emptyReview());
  });
});

describe('cuisine sub-tags', () => {
  const tags: TagLike[] = [
    { id: 'resto', name: 'Restaurant', parentId: null, osmCategories: ['amenity=restaurant'] },
    { id: 'ita', name: 'Italienne', parentId: 'resto', osmCategories: [] },
    { id: 'bar', name: 'Bars', parentId: null, osmCategories: ['amenity=bar'] },
  ];

  it('parses the OSM list and names the values in my language, prettified when unknown', () => {
    expect(parseCuisine(' Italian;pizza ;italian;;bubble tea;<x>')).toEqual(['italian', 'pizza', 'bubble_tea']);
    expect(cuisineTagName('italian', 'fr')).toBe('Italienne');
    expect(cuisineTagName('japanese', 'fr')).toBe('Japonaise');
    expect(cuisineTagName('japanese', 'en')).toBe('Japanese');
    expect(cuisineTagName('vegan', 'en')).toBe('Vegan');
    expect(cuisineTagName('sri_lankan', 'fr')).toBe('Sri lankan');
    expect(prettifyCuisine('bubble_tea')).toBe('Bubble tea');
  });

  it('plans under the tag mapped to the category, reusing my sub-tag by name in either language, without duplicates', () => {
    const plan = cuisinePlan({ cuisine: 'italian;pizza;italian_pizza', category: 'amenity=restaurant', saveTagIds: [] }, tags, 'en');
    expect(plan).toEqual({
      parent: tags[0],
      addParent: true,
      items: [
        { value: 'italian', name: 'Italienne', tagId: 'ita' },
        { value: 'pizza', name: 'Pizza', tagId: null },
      ],
    });
    // Already on the save: left out; nothing left: no plan.
    expect(cuisinePlan({ cuisine: 'italian', category: 'amenity=restaurant', saveTagIds: ['ita'] }, tags, 'en')).toBeNull();
    // No tag for the category, a restaurant: my tag named "Restaurant" (no mapping).
    const named = [{ id: 'r', name: 'Restaurants', parentId: null, osmCategories: [] }];
    expect(cuisinePlan({ cuisine: 'thai', category: 'amenity=fast_food', saveTagIds: [] }, named, 'fr')?.items).toEqual([{ value: 'thai', name: 'Thaïe', tagId: null }]);
    // Not an eating place: nothing offered.
    expect(cuisinePlan({ cuisine: 'thai', category: 'shop=books', saveTagIds: [] }, named, 'fr')).toBeNull();
    expect(cuisinePlan({ cuisine: '', category: 'amenity=restaurant', saveTagIds: [] }, tags, 'fr')).toBeNull();
  });

  it('a café’s cuisine goes under my restaurant tag, never under “Café” (beta feedback: “Café › Espagnole”)', () => {
    const mine: TagLike[] = [...tags, { id: 'cafe', name: 'Café', parentId: null, osmCategories: ['amenity=cafe'] }];
    const plan = cuisinePlan({ cuisine: 'spanish', category: 'amenity=cafe', saveTagIds: ['cafe'] }, mine, 'fr')!;
    expect(plan.parent.id).toBe('resto');
    expect(plan.addParent).toBe(true);
    expect(plan.items).toEqual([{ value: 'spanish', name: 'Espagnole', tagId: null }]);
    // Already a restaurant of mine: nothing more to add than the sub-tag.
    expect(cuisinePlan({ cuisine: 'spanish', category: 'amenity=cafe', saveTagIds: ['cafe', 'resto'] }, mine, 'fr')!.addParent).toBeUndefined();
    // A bar too.
    expect(cuisinePlan({ cuisine: 'tapas', category: 'amenity=bar', saveTagIds: ['bar'] }, mine, 'fr')!.parent.id).toBe('resto');
    // My restaurant tag: mapped to amenity=restaurant, else named so.
    expect(restaurantTag(mine)?.id).toBe('resto');
    expect(restaurantTag([{ id: 'r', name: 'Resto', parentId: null, osmCategories: [] }])?.id).toBe('r');
    expect(restaurantTag([{ id: 'c', name: 'Café', parentId: null, osmCategories: ['amenity=cafe'] }])).toBeNull();
  });

  it('no restaurant tag: “Restaurant” is created once (its color, icon, category), added to the places, their main tag kept', async () => {
    const s = await store();
    const cafe = s.createTag({ name: 'Café', osmCategories: ['amenity=cafe'] });
    for (const id of [11, 12]) {
      s.putSave({ place: { osm: { type: 'node', id }, name: `C${id}`, category: 'amenity=cafe', geometry: pt(48.85, 2.35 + id / 1000) }, tagIds: [cafe] });
      s.repo.updatePlaceOsmData(`osm:node/${id}`, { osmTags: { amenity: 'cafe', cuisine: 'spanish' } });
    }
    const all = () => s.repo.tags().map((t) => ({ id: t.id, name: t.name, parentId: t.parentId, osmCategories: t.osmCategories }));
    const plans = cuisinePlansFor(s.repo, ['osm:node/11', 'osm:node/12'], all(), 'fr');
    expect(plans.map((p) => p.plan.parent.id)).toEqual([NEW_PARENT_ID, NEW_PARENT_ID]);
    const r = s.change((tx) => applyCuisinePlans(tx, plans, undefined, { name: 'Resto', color: '#DC2626', icon: 'restaurant' }));
    expect(r).toEqual({ created: 2, places: 2 });
    const resto = s.repo.tags().find((t) => t.name === 'Resto')!;
    expect(resto).toMatchObject({ parentId: null, color: '#DC2626', icon: 'restaurant' });
    expect(resto.osmCategories).toContain('amenity=restaurant');
    const esp = s.repo.tags().find((t) => t.name === 'Espagnole')!;
    expect(esp.parentId).toBe(resto.id);
    for (const id of ['osm:node/11', 'osm:node/12']) {
      const save = s.repo.getMySaveForPlace(id)!;
      expect(save.tagIds.sort()).toEqual([cafe, resto.id, esp.id].sort());
      expect(save.mainTagId).toBe(cafe);
    }
    expect(cuisinePlansFor(s.repo, ['osm:node/11'], all(), 'fr')).toEqual([]);
  });

  it('the cleanup: cuisine sub-tags under “Café” or “Bar” move under my restaurant tag (merged with the one there), undone exactly', async () => {
    const s = await store();
    const resto = s.createTag({ name: 'Restaurant', osmCategories: ['amenity=restaurant'] });
    const ita = s.createTag({ name: 'Italienne', parentId: resto });
    const cafe = s.createTag({ name: 'Café', osmCategories: ['amenity=cafe'] });
    const bar = s.createTag({ name: 'Bar', osmCategories: ['amenity=bar'] });
    const espCafe = s.createTag({ name: 'Espagnole', parentId: cafe });
    const espBar = s.createTag({ name: 'Spanish', parentId: bar });
    const itaCafe = s.createTag({ name: 'Italian', parentId: cafe });
    // Not a cuisine, or one that is also a kind of place: left alone.
    const terrace = s.createTag({ name: 'Terrasse', parentId: cafe });
    const bakery = s.createTag({ name: 'Boulangerie', parentId: cafe });
    s.putSave({ place: { osm: { type: 'node', id: 21 }, name: 'A', category: 'amenity=cafe', geometry: pt(48.85, 2.35) }, tagIds: [cafe, espCafe, terrace] });
    s.putSave({ place: { osm: { type: 'node', id: 22 }, name: 'B', category: 'amenity=bar', geometry: pt(48.85, 2.36) }, tagIds: [espBar, bar] });
    s.putSave({ place: { osm: { type: 'node', id: 23 }, name: 'C', category: 'amenity=cafe', geometry: pt(48.85, 2.37) }, tagIds: [cafe, itaCafe, ita] });
    const snapshot = () => ({
      tags: s.repo.tags().filter((t) => t.active).map((t) => [t.name, t.parentId]).sort(),
      saves: ['osm:node/21', 'osm:node/22', 'osm:node/23'].map((id) => {
        const x = s.repo.getMySaveForPlace(id)!;
        return [[...x.tagIds].sort(), x.mainTagId];
      }),
    });
    const before = snapshot();
    const all = s.repo.tags().filter((t) => t.active).map((t) => ({ id: t.id, name: t.name, parentId: t.parentId, osmCategories: t.osmCategories }));
    const plan = cuisineCleanup(all)!;
    expect(plan.restaurant.id).toBe(resto);
    // In my tags' order: the first “Spanish” one is moved, the other merged into it.
    const moves = plan.moves.map((m) => [m.from.name, m.tag.name, m.into?.name ?? null]);
    expect(moves).toHaveLength(3);
    expect(moves).toContainEqual(['Café', 'Italian', 'Italienne']);
    expect(moves.filter((m) => m[0] !== 'Café' || m[1] !== 'Italian').map((m) => m[2])).toEqual([null, expect.any(String)]);
    const saves = ['osm:node/21', 'osm:node/22', 'osm:node/23'].map((id) => {
      const x = s.repo.getMySaveForPlace(id)!;
      return { placeId: id, tagIds: x.tagIds, mainTagId: x.mainTagId };
    });
    const undo = s.change((tx) => applyCuisineCleanup(tx, plan, saves));
    const kept = plan.moves.find((m) => m.tag.id === espCafe || m.tag.id === espBar)!;
    expect(kept.into).toBeNull();
    const [espKept, espGone] = kept.tag.id === espCafe ? [espCafe, espBar] : [espBar, espCafe];
    const tagsNow = s.repo.tags().filter((t) => t.active);
    expect(tagsNow.find((t) => t.id === espKept)!.parentId).toBe(resto);
    expect(tagsNow.find((t) => t.id === espGone)).toBeUndefined();
    expect(tagsNow.find((t) => t.id === itaCafe)).toBeUndefined();
    expect(tagsNow.find((t) => t.id === terrace)!.parentId).toBe(cafe);
    expect(tagsNow.find((t) => t.id === bakery)!.parentId).toBe(cafe);
    const a = s.repo.getMySaveForPlace('osm:node/21')!;
    expect([...a.tagIds].sort()).toEqual([cafe, espKept, terrace, resto].sort());
    expect(a.mainTagId).toBe(cafe);
    const b = s.repo.getMySaveForPlace('osm:node/22')!;
    expect([...b.tagIds].sort()).toEqual([espKept, bar, resto].sort());
    // Its main tag was its Spanish sub-tag: still the Spanish one.
    expect(b.mainTagId).toBe(espKept);
    expect([...s.repo.getMySaveForPlace('osm:node/23')!.tagIds].sort()).toEqual([cafe, ita, resto].sort());
    expect(cuisineCleanup(s.repo.tags().filter((t) => t.active).map((t) => ({ id: t.id, name: t.name, parentId: t.parentId, osmCategories: t.osmCategories })))).toBeNull();
    // Undo: as before.
    s.change((tx) => undoCuisineCleanup(tx, undo));
    expect(snapshot()).toEqual(before);
  });

  it('adds them to many places at once, each new sub-tag created once', async () => {
    const s = await store();
    const resto = s.createTag({ name: 'Restaurant', osmCategories: ['amenity=restaurant'] });
    for (const [id, cuisine] of [
      [1, 'japanese;sushi'],
      [2, 'japanese'],
      [3, 'burger'],
    ] as const) {
      s.putSave({ place: { osm: { type: 'node', id }, name: `R${id}`, category: 'amenity=restaurant', geometry: pt(48.85, 2.35 + id / 1000) }, tagIds: [resto] });
      s.repo.updatePlaceOsmData(`osm:node/${id}`, { osmTags: { amenity: 'restaurant', cuisine } });
    }
    s.putSave({ place: { id: 'local:bbbb0001', name: 'Mine', geometry: pt(48.85, 2.35) } });
    const all = s.repo.tags().map((t) => ({ id: t.id, name: t.name, parentId: t.parentId, osmCategories: t.osmCategories }));
    const plans = cuisinePlansFor(s.repo, ['osm:node/1', 'osm:node/2', 'osm:node/3', 'local:bbbb0001'], all, 'fr');
    expect(plans.map((p) => [p.name, p.plan.items.map((i) => i.name)])).toEqual([
      ['R1', ['Japonaise', 'Sushi']],
      ['R2', ['Japonaise']],
      ['R3', ['Burger']],
    ]);
    const r = s.change((tx) => applyCuisinePlans(tx, plans));
    expect(r).toEqual({ created: 3, places: 3 });
    const children = s.repo.tags().filter((t) => t.parentId === resto).map((t) => t.name).sort();
    expect(children).toEqual(['Burger', 'Japonaise', 'Sushi']);
    const jap = s.repo.tags().find((t) => t.name === 'Japonaise')!.id;
    expect(s.repo.getMySaveForPlace('osm:node/2')!.tagIds).toContain(jap);
    // Again: nothing left to add.
    const again = s.repo.tags().map((t) => ({ id: t.id, name: t.name, parentId: t.parentId, osmCategories: t.osmCategories }));
    expect(cuisinePlansFor(s.repo, ['osm:node/1', 'osm:node/2', 'osm:node/3'], again, 'fr')).toEqual([]);
  });
});
