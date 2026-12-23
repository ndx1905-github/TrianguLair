/** Community maps made like lists, and what I contribute (community/fromFilter.ts): the copy, my contribution filter, the delta. */
import initSqlJs from 'sql.js';
import { DataStore } from '@triangulair/data';
import { describe, expect, it } from 'vitest';

import { setSetting, getSetting } from '../data/deviceSettings';
import { SqlJsDriver } from '../data/sqljsDriver';

import type { AppTag } from '../places/model';
import { fakeCommunityService } from './fakeCommunity';
import { CONTRIBUTION_KEY, communityDelta, legacyKey, matchingMine, myContribution, setMyContribution } from './fromFilter';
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

const SQL = await initSqlJs();
function store(actor = 'ab') {
  let n = 0;
  return DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:me', actor: actor.repeat(16), newId: () => `id${actor}${String(++n).padStart(6, '0')}` });
}

describe('what I contribute to a community map', () => {
  it('is kept in my document: the same on my other devices; by hand keeps the filter for later', () => {
    const a = store('ab');
    // The entry exists for a map I contribute to (the sync package writes it).
    a.editCommunity({ [MAP]: { name: 'Bakeries' } });
    expect(myContribution(a, MAP)).toBeNull();
    setMyContribution(a, MAP, { mode: 'filter', filter: { tags: ['t1'] } });
    expect(myContribution(a, MAP)).toEqual({ mode: 'filter', filter: { tags: ['t1'] } });
    const b = store('cd');
    b.merge(a.exportDoc());
    expect(myContribution(b, MAP)).toEqual({ mode: 'filter', filter: { tags: ['t1'] } });
    setMyContribution(b, MAP, { mode: 'manual', filter: { tags: ['t1'] } });
    a.merge(b.exportDoc());
    expect(myContribution(a, MAP)).toEqual({ mode: 'manual', filter: { tags: ['t1'] } });
    // Never a key the map's feed reads (o:, am:, …): only mine.
    expect(Object.keys(a.community(MAP)!)).toEqual(expect.arrayContaining([CONTRIBUTION_KEY]));
    setMyContribution(a, MAP, null);
    expect(myContribution(a, MAP)).toBeNull();
    a.close();
    b.close();
  });

  it('reads the filter beta.46 kept on this device until I choose, then moves it into my document', () => {
    const s = store();
    s.editCommunity({ [MAP]: { name: 'Bakeries' } });
    setSetting(legacyKey(MAP), JSON.stringify({ tags: ['t9'] }));
    expect(myContribution(s, MAP)).toEqual({ mode: 'filter', filter: { tags: ['t9'] } });
    setMyContribution(s, MAP, { mode: 'filter', filter: { tags: ['t9'] } });
    expect(getSetting(legacyKey(MAP))).toBeNull();
    expect(myContribution(s, MAP)).toEqual({ mode: 'filter', filter: { tags: ['t9'] } });
    s.close();
  });

  it('the delta of my filter: my places matching it now and not in the map yet, never the trash or private ones', () => {
    const s = store();
    const bakery = s.createTag({ name: 'Bakery' });
    const pt = (lat: number) => ({ type: 'Point' as const, coordinates: [2.35, lat] as [number, number] });
    s.putSave({ place: { id: 'local:cont0001', name: 'Du Pain', geometry: pt(48.85) }, tagIds: [bakery] });
    s.putSave({ place: { id: 'local:cont0002', name: 'Mamiche', geometry: pt(48.87) }, tagIds: [bakery] });
    s.putSave({ place: { id: 'local:cont0003', name: 'Chez moi', geometry: pt(48.9) }, tagIds: [bakery], sharing: 'private' });
    s.putSave({ place: { id: 'local:cont0004', name: 'Gone', geometry: pt(48.91) }, tagIds: [bakery] });
    s.deleteSave('local:cont0004');
    s.putSave({ place: { id: 'local:cont0005', name: 'Bar', geometry: pt(48.92) } });
    s.editCommunity({ [MAP]: { name: 'Bakeries' } });
    setMyContribution(s, MAP, { mode: 'filter', filter: { tags: [bakery] } });
    const c = myContribution(s, MAP)!;
    const svc = fakeCommunityService();
    const matching = matchingMine(s.repo, c.filter!);
    expect(matching.map((m) => m.place.name).sort()).toEqual(['Du Pain', 'Mamiche']);
    expect(communityDelta(MAP, matching, svc.places, svc.linksOf).map((m) => m.place.name).sort()).toEqual(['Du Pain', 'Mamiche']);
    bulkAddToMap(svc, MAP, matching.filter((m) => m.place.name === 'Du Pain'), TAGS, COPY, NOW);
    expect(communityDelta(MAP, matching, svc.places, svc.linksOf).map((m) => m.place.name)).toEqual(['Mamiche']);
    s.close();
  });
});

describe('the delta of a contribution filter', () => {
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
