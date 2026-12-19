/** My places into a community map (community/fromMine.ts): mapping, private handling, dedup, links, bulk. */
import { describe, expect, it } from 'vitest';
import type { CommunityPlace, CommunityTag, MyPlaceLink, NewPlaceInput } from '@triangulair/sync';

import type { AppTag } from '../places/model';
import { addMineToMap, bulkAddToMap, defaultReview, mineInput, planAdd, removeFromMap, replaceReview, reviewEditedInMap, updateInMap, type MinePlace } from './fromMine';

const MAP = 'community:AAAAAAAAAAAAAAAAAAAAAA';
const ME = 'me';
const NOW = new Date('2026-12-19T10:00:00Z');
const TAGS: AppTag[] = [
  { id: 't1', name: 'Restaurant', color: '#B91C1C', icon: 'fallback', parentId: null, osmCategories: [] },
  { id: 't2', name: 'Thaï', color: '#0EA5E9', icon: 'fallback', parentId: 't1', osmCategories: [] },
];

function mine(over: Partial<MinePlace['save']> = {}, place: Partial<MinePlace['place']> = {}): MinePlace {
  return {
    place: { id: 'osm:node/42', name: 'Baan Thai', osmType: 'node', osmId: 42, category: 'amenity=restaurant', kind: 'place', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35, ...place },
    save: { customName: 'Our Thai place', comment: 'Pad see ew!', commentVisibility: 'friends', sharing: 'friends', rating: 4, tagIds: ['t2'], ...over },
  };
}

/** A minimal community service: places, my reviews, my links. */
function fakeService() {
  const places = new Map<string, CommunityPlace>();
  const links = new Map<string, MyPlaceLink>();
  const others = new Set<string>();
  let n = 0;
  const svc = {
    places,
    links,
    others,
    view: () => ({ places }) as never,
    addPlace: (_m: string, i: NewPlaceInput) => {
      const p = `local:p${++n}`;
      const [lon, lat] = (i.geometry as unknown as { coordinates: [number, number] }).coordinates;
      places.set(p, { p, name: i.name, geom: i.geometry, cat: i.category ?? null, osm: i.osm ?? null, kind: i.kind ?? 'place', tags: [...(i.tags ?? [])], created: { at: '', by: ME }, updated: { at: '', by: ME }, reviews: i.review ? [{ member: ME, name: 'Me', at: '', ...i.review } as never] : [], lat, lon });
      return p;
    },
    review: (_m: string, p: string, r: { comment?: string; rating?: number | null }) => {
      const pl = places.get(p)!;
      pl.reviews = [...pl.reviews.filter((x) => x.member !== ME), ...(r.comment || r.rating ? [{ member: ME, name: 'Me', at: '', ...(r.comment && { comment: r.comment }), ...(r.rating && { rating: r.rating }) } as never] : [])];
    },
    setTag: (_m: string, p: string, t: CommunityTag, on: boolean) => {
      const pl = places.get(p)!;
      pl.tags = on ? [...pl.tags.filter((x) => x.name !== t.name), t] : pl.tags.filter((x) => x.name !== t.name);
    },
    editPlace: (_m: string, p: string, patch: { name?: string }) => {
      const pl = places.get(p)!;
      if (patch.name) pl.name = patch.name;
    },
    setLink: (map: string, placeId: string, l: Omit<MyPlaceLink, 'map'> | null) => (l ? links.set(placeId, { map, ...l }) : links.delete(placeId)),
    linksOf: (placeId: string) => (links.has(placeId) ? [links.get(placeId)!] : []),
    withdraw: (_m: string, p: string) => {
      if (others.has(p)) {
        svc.review(MAP, p, {});
        return 'kept' as const;
      }
      places.delete(p);
      return 'removed' as const;
    },
  };
  return svc;
}

describe('my place into a community map', () => {
  it('maps my name, shape, category, OSM link, tags (by name and path) and the chosen review', () => {
    const i = mineInput(mine(), TAGS, { comment: 'Different here', rating: 5 });
    expect(i).toMatchObject({ name: 'Our Thai place', category: 'amenity=restaurant', osm: 'osm:node/42', kind: 'place', geometry: { type: 'Point' } });
    expect(i.tags).toEqual([{ name: 'Thaï', color: '#0EA5E9', parent: 'Restaurant' }]);
    expect(i.review).toMatchObject({ comment: 'Different here', rating: 5 });
    // A zone keeps its shape; nothing personal beyond the review.
    const z = mineInput(mine({}, { kind: 'zone', osmType: null, osmId: null, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } }), TAGS, { comment: '', rating: null });
    expect(z).toMatchObject({ kind: 'zone', geometry: { type: 'Polygon' } });
    expect(z).not.toHaveProperty('osm');
    expect(z).not.toHaveProperty('review');
    expect(JSON.stringify(z)).not.toMatch(/sharing|status|price|friends/);
  });

  it('never prefills an "Only me" comment, nor any comment of a private place', () => {
    expect(defaultReview(mine().save)).toEqual({ comment: 'Pad see ew!', rating: 4, held: null });
    expect(defaultReview(mine({ commentVisibility: 'private' }).save)).toEqual({ comment: '', rating: 4, held: 'Pad see ew!' });
    expect(defaultReview(mine({ sharing: 'private' }).save)).toEqual({ comment: '', rating: 4, held: 'Pad see ew!' });
  });

  it('adds it, then merges a second time as my review (no duplicate); the link is kept', () => {
    const svc = fakeService();
    const a = addMineToMap(svc, MAP, mine(), TAGS, { comment: 'Pad see ew!', rating: 4 }, NOW);
    expect(a.result).toBe('added');
    expect(svc.links.get('osm:node/42')).toMatchObject({ map: MAP, p: a.p, via: 'added', tags: ['Thaï'], review: { comment: 'Pad see ew!', rating: 4 } });
    // A manual copy of the same place, 10 m away, similar name: my review, not a second place.
    const copy = mine({ customName: null, comment: 'Second visit' }, { id: 'local:abcdefgh1', name: 'Our Thai Place', osmType: null, osmId: null, lat: 48.85009, lon: 2.35 });
    expect(planAdd(svc.places.values(), copy, 'Our Thai Place')).toMatchObject({ kind: 'merge' });
    const b = addMineToMap(svc, MAP, copy, TAGS, { comment: 'Second visit', rating: 4 }, NOW);
    expect(b).toMatchObject({ result: 'merged', p: a.p });
    expect(svc.places.size).toBe(1);
    expect(svc.places.get(a.p)!.reviews.map((r) => r.comment)).toEqual(['Second visit']);
    expect(svc.links.get('local:abcdefgh1')).toMatchObject({ via: 'review', p: a.p });
    // Far away: a new place.
    expect(planAdd(svc.places.values(), mine({}, { osmType: null, osmId: null, lat: 48.86 }), 'Baan Thai')).toEqual({ kind: 'add' });
  });

  it('updates name and tags, never the review I edited in the map; replaces it only when asked', () => {
    const svc = fakeService();
    const { p } = addMineToMap(svc, MAP, mine(), TAGS, { comment: 'Pad see ew!', rating: 4 }, NOW);
    svc.review(MAP, p, { comment: 'Edited in the map', rating: 4 });
    const link = svc.links.get('osm:node/42')!;
    expect(reviewEditedInMap(link, svc.places.get(p)!.reviews[0]!)).toBe(true);
    updateInMap(svc, link, mine({ customName: 'Baan Thai Marais', tagIds: ['t1'], comment: 'New personal comment' }), TAGS, NOW);
    const pl = svc.places.get(p)!;
    expect(pl.name).toBe('Baan Thai Marais');
    expect(pl.tags.map((t) => t.name)).toEqual(['Restaurant']);
    expect(pl.reviews[0]!.comment).toBe('Edited in the map');
    replaceReview(svc, svc.links.get('osm:node/42')!, 'osm:node/42', { comment: 'New personal comment', rating: 5 }, NOW);
    expect(svc.places.get(p)!.reviews[0]).toMatchObject({ comment: 'New personal comment', rating: 5 });
    expect(reviewEditedInMap(svc.links.get('osm:node/42')!, svc.places.get(p)!.reviews[0]!)).toBe(false);
  });

  it('removes my contribution: the place goes, or stays when others reviewed it; the link goes', () => {
    const svc = fakeService();
    const { p } = addMineToMap(svc, MAP, mine(), TAGS, { comment: 'x', rating: null }, NOW);
    expect(removeFromMap(svc, svc.links.get('osm:node/42')!, 'osm:node/42')).toBe('removed');
    expect(svc.places.has(p)).toBe(false);
    expect(svc.links.size).toBe(0);
    const again = addMineToMap(svc, MAP, mine(), TAGS, { comment: 'x', rating: null }, NOW);
    svc.others.add(again.p);
    expect(removeFromMap(svc, svc.links.get('osm:node/42')!, 'osm:node/42')).toBe('kept');
    expect(svc.places.has(again.p)).toBe(true);
  });

  it('bulk: added, merged as review, skipped (private unless asked, already linked); "Only me" comments never go', () => {
    const svc = fakeService();
    const items = [
      mine(),
      mine({ customName: null, comment: 'secret', commentVisibility: 'private' }, { id: 'local:abcdefgh2', name: 'Our Thai Place', osmType: null, osmId: null, lat: 48.85005 }),
      mine({ customName: 'Home', sharing: 'private' }, { id: 'local:abcdefgh3', osmType: null, osmId: null, lat: 48.9 }),
    ];
    const s = bulkAddToMap(svc, MAP, items, TAGS, { withComments: true, includePrivate: false }, NOW);
    expect(s).toEqual({ added: ['Our Thai place'], merged: ['Our Thai Place'], skipped: [{ name: 'Home', reason: 'private' }] });
    expect(JSON.stringify([...svc.places.values()])).not.toContain('secret');
    const again = bulkAddToMap(svc, MAP, items, TAGS, { withComments: false, includePrivate: true }, NOW);
    expect(again.skipped.filter((x) => x.reason === 'linked')).toHaveLength(2);
    expect(again.added).toEqual(['Home']);
    expect(svc.places.size).toBe(2);
    // "Without comments": the private place went with its rating only.
    const home = [...svc.places.values()].find((x) => x.name === 'Home')!;
    expect(home.reviews[0]).toEqual(expect.not.objectContaining({ comment: expect.anything() }));
  });
});
