/** Adding a place to my places and community maps at once (community/addTargets.ts): which maps are offered, pre-checked, and the link kept. */
import type { FilterZone } from '@triangulair/data';
import { describe, expect, it } from 'vitest';

import type { AppTag } from '../places/model';
import { autoMapTags, offerFor, tagParentsOf, type NewPlaceSubject } from './addTargets';
import { fakeCommunityService } from './fakeCommunity';
import { addMineToMap, updateInMap, type MinePlace } from './fromMine';

const MAP = 'community:AAAAAAAAAAAAAAAAAAAAAA';
const TAGS: AppTag[] = [
  { id: 'food', name: 'Food', color: '#B45309', icon: 'fallback', parentId: null, osmCategories: [] },
  { id: 'bakery', name: 'Bakery', color: '#B45309', icon: 'fallback', parentId: 'food', osmCategories: [] },
  { id: 'bar', name: 'Bar', color: '#7C3AED', icon: 'fallback', parentId: null, osmCategories: [] },
];
const parents = tagParentsOf(TAGS);
// A square around 48.85–48.86 N, 2.35–2.36 E.
const ZONE: FilterZone = {
  kind: 'drawn',
  geometry: { type: 'Polygon', coordinates: [[[2.35, 48.85], [2.36, 48.85], [2.36, 48.86], [2.35, 48.86], [2.35, 48.85]]] },
};
const at = (lat: number, lon: number, over: Partial<NewPlaceSubject> = {}): NewPlaceSubject => ({ lat, lon, category: 'shop=bakery', tagIds: ['bakery'], status: null, priceLevel: null, ...over });

describe('which community maps a new place is offered to', () => {
  it('no contribution chosen, or "Selected by hand": offered, unchecked', () => {
    expect(offerFor(null, at(40, 0), parents)).toBe('offered');
    expect(offerFor({ mode: 'manual' }, at(40, 0), parents)).toBe('offered');
    // A filter kept from before, while "by hand" is chosen, does not count.
    expect(offerFor({ mode: 'manual', filter: { zones: [ZONE] } }, at(40, 0), parents)).toBe('offered');
  });

  it('a zone: pre-checked inside, not offered at all outside', () => {
    const c = { mode: 'filter' as const, filter: { zones: [ZONE] } };
    expect(offerFor(c, at(48.855, 2.355), parents)).toBe('prechecked');
    expect(offerFor(c, at(48.87, 2.355), parents)).toBe('hidden');
  });

  it('tags: a tag matches its sub-tags; another tag, or none, does not', () => {
    const c = { mode: 'filter' as const, filter: { tags: ['food'] } };
    expect(offerFor(c, at(40, 0), parents)).toBe('prechecked');
    expect(offerFor(c, at(40, 0, { tagIds: ['bar'] }), parents)).toBe('hidden');
    expect(offerFor(c, at(40, 0, { tagIds: [] }), parents)).toBe('hidden');
  });

  it('every criterion of the filter must match (zone and tag, category, status)', () => {
    const c = { mode: 'filter' as const, filter: { zones: [ZONE], tags: ['bar'] } };
    expect(offerFor(c, at(48.855, 2.355), parents)).toBe('hidden');
    expect(offerFor(c, at(48.855, 2.355, { tagIds: ['bar'] }), parents)).toBe('prechecked');
    expect(offerFor({ mode: 'filter', filter: { categories: ['amenity=bar'] } }, at(40, 0), parents)).toBe('hidden');
    expect(offerFor({ mode: 'filter', filter: { statuses: ['favorite'] } }, at(40, 0, { status: 'favorite' }), parents)).toBe('prechecked');
  });

  it('an empty filter: every place matches', () => {
    expect(offerFor({ mode: 'filter', filter: {} }, at(40, 0), parents)).toBe('prechecked');
  });
});

describe('the map’s category of a new place', () => {
  const mapTags = [{ name: 'Bakeries', color: '#111111' }, { name: 'bar', color: '#222222' }];
  it('from its OSM category in the map, then the map’s tags named like mine', () => {
    expect(autoMapTags(mapTags, mapTags[0]!, ['Bar']).map((t) => t.name)).toEqual(['Bakeries', 'bar']);
    expect(autoMapTags(mapTags, null, ['Bar'])).toEqual([mapTags[1]]);
  });
  it('nothing follows: the form asks for one', () => {
    expect(autoMapTags(mapTags, null, ['Food'])).toEqual([]);
  });
});

describe('my new place and its contribution, linked', () => {
  const m: MinePlace = {
    place: { id: 'local:aaaaaaaa1', name: 'Du Pain', osmType: 'node', osmId: 7, category: 'shop=bakery', kind: 'place', geometry: { type: 'Point', coordinates: [2.355, 48.855] }, lat: 48.855, lon: 2.355 },
    save: { customName: null, comment: 'Crusty.', commentVisibility: 'friends', sharing: 'friends', tagIds: ['bakery'], status: 'favorite' },
  };
  it('adds it with the map’s category picked, keeps the link (my tags only), so the card shows it once', () => {
    const svc = fakeCommunityService();
    const r = addMineToMap(svc, MAP, m, TAGS, { comment: 'Crusty.', fav: 'love' }, new Date(), { tags: [{ name: 'Bakeries', color: '#111111' }], url: 'https://example.org/', status: null });
    expect(r.result).toBe('added');
    const pl = svc.places.get(r.p)!;
    expect(pl.tags.map((t) => t.name).sort()).toEqual(['Bakeries', 'Bakery']);
    expect(pl.url).toBe('https://example.org/');
    expect(pl.reviews[0]).toMatchObject({ comment: 'Crusty.', fav: 'love' });
    expect(svc.linksOf(m.place.id)).toEqual([expect.objectContaining({ map: MAP, p: r.p, via: 'added', tags: ['Bakery'] })]);
    // "Update in the map" later keeps the map's category (it is not one of the tags I pushed).
    updateInMap(svc, svc.linksOf(m.place.id)[0]!, m, TAGS, new Date());
    expect(svc.places.get(r.p)!.tags.map((t) => t.name).sort()).toEqual(['Bakeries', 'Bakery']);
  });
});
