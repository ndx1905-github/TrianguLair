/** Community maps made like lists (community/fromFilter.ts): the copy, the remembered filter, the delta. */
import { describe, expect, it } from 'vitest';

import type { AppTag } from '../places/model';
import { fakeCommunityService } from './fakeCommunity';
import { communityDelta, rememberFilter, rememberedFilter } from './fromFilter';
import { bulkAddToMap, type MinePlace } from './fromMine';

const MAP = 'community:AAAAAAAAAAAAAAAAAAAAAA';
const NOW = new Date('2026-12-22T10:00:00Z');
const TAGS: AppTag[] = [{ id: 't1', name: 'Bakery', color: '#B45309', icon: 'fallback', parentId: null, osmCategories: [] }];
/** What the list editor's "Community map" output passes. */
const COPY = { withComments: true, includePrivate: false };

function mine(id: string, name: string, lat: number, over: Partial<MinePlace['save']> = {}, place: Partial<MinePlace['place']> = {}): MinePlace {
  return {
    place: { id, name, osmType: null, osmId: null, category: 'shop=bakery', kind: 'place', geometry: { type: 'Point', coordinates: [2.35, lat] }, lat, lon: 2.35, ...place },
    save: { customName: null, comment: `About ${name}`, commentVisibility: 'friends', sharing: 'friends', rating: null, tagIds: ['t1'], ...over },
  };
}

describe('copying the places of a list into a community map', () => {
  it('copies name, shape, category, OSM link and tags, my comment as my review; never an "Only me" one', () => {
    const svc = fakeCommunityService();
    const items = [
      mine('osm:node/1', 'Du Pain', 48.85, { rating: 5 }, { osmType: 'node', osmId: 1 }),
      mine('local:aaaaaaaa2', 'Secret Crumbs', 48.86, { comment: 'only for me', commentVisibility: 'private' }),
    ];
    const s = bulkAddToMap(svc, MAP, items, TAGS, COPY, NOW);
    expect(s.added).toEqual(['Du Pain', 'Secret Crumbs']);
    const [a, b] = [...svc.places.values()];
    expect(a).toMatchObject({ name: 'Du Pain', cat: 'shop=bakery', osm: 'osm:node/1', geom: { type: 'Point', coordinates: [2.35, 48.85] } });
    expect(a!.tags).toEqual([{ name: 'Bakery', color: '#B45309' }]);
    expect(a!.reviews[0]).toMatchObject({ comment: 'About Du Pain', rating: 5 });
    expect(b!.reviews).toEqual([]);
    expect(JSON.stringify([...svc.places.values()])).not.toContain('only for me');
    // Each copy is linked to my place (what the delta and "Also in the map …" use).
    expect(svc.links.get('osm:node/1')).toMatchObject({ map: MAP, via: 'added' });
  });
});

describe('the delta of a remembered filter', () => {
  it('remembers the filter on this device, and forgets it', () => {
    expect(rememberedFilter(MAP)).toBeNull();
    rememberFilter(MAP, { tags: ['t1'] });
    expect(rememberedFilter(MAP)).toEqual({ tags: ['t1'] });
    rememberFilter(MAP, null);
    expect(rememberedFilter(MAP)).toBeNull();
  });

  it('offers only the places matching now that are not in the map yet (link, OSM id, proximity)', () => {
    const svc = fakeCommunityService();
    const first = [mine('local:aaaaaaaa1', 'Du Pain', 48.85), mine('osm:node/7', 'Mamiche', 48.87, {}, { osmType: 'node', osmId: 7 })];
    bulkAddToMap(svc, MAP, first, TAGS, COPY, NOW);
    expect(communityDelta(MAP, first, svc.places, svc.linksOf)).toEqual([]);

    const later = [
      ...first,
      // New and far from everything: offered.
      mine('local:aaaaaaaa3', 'Boulangerie Utopie', 48.9),
      // Another point of mine for the same OpenStreetMap object: already there.
      mine('local:aaaaaaaa4', 'Mamiche (2)', 48.8, {}, { osmType: 'node', osmId: 7 }),
      // 5 m away with a similar name: already there.
      mine('local:aaaaaaaa5', 'Du pain', 48.85004),
      // Private: never.
      mine('local:aaaaaaaa6', 'Home', 48.95, { sharing: 'private' }),
    ];
    expect(communityDelta(MAP, later, svc.places, svc.linksOf).map((m) => m.place.name)).toEqual(['Boulangerie Utopie']);
    // A link to another map does not count.
    expect(communityDelta('community:BBBBBBBBBBBBBBBBBBBBBB', first.slice(0, 1), new Map(), svc.linksOf)).toHaveLength(1);
    // Once added, nothing is left to offer.
    bulkAddToMap(svc, MAP, communityDelta(MAP, later, svc.places, svc.linksOf), TAGS, COPY, NOW);
    expect(communityDelta(MAP, later, svc.places, svc.linksOf)).toEqual([]);
  });
});
