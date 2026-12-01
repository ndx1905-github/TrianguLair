import { describe, expect, it } from 'vitest';
import { parseUrl } from 'query-string';

import { toSaveInput, defaultForm } from './add';
import {
  basePoiCandidate,
  basePoiFromFeature,
  basePoiFromParams,
  basePoiParams,
  matchPlace,
  osmCategoryOf,
  osmRefFromTileId,
  sameplace,
  withDetails,
} from './basePoi';

/** A tile feature as MapLibre gives it (OpenFreeMap: Planetiler ids). */
const cafe = {
  id: 123456781, // node 12345678
  properties: { name: 'Café des Arts', class: 'cafe', subclass: 'cafe', rank: 3 },
  geometry: { type: 'Point', coordinates: [2.3631, 48.8601] },
};

describe('a place of the base map, tapped: straight to the add form', () => {
  it('decodes Planetiler feature ids (osm id × 10 + 1 node, 2 way, 3 relation)', () => {
    expect(osmRefFromTileId(123456781)).toEqual({ type: 'node', id: 12345678 });
    expect(osmRefFromTileId(98765432)).toEqual({ type: 'way', id: 9876543 });
    expect(osmRefFromTileId(4443)).toEqual({ type: 'relation', id: 444 });
    expect(osmRefFromTileId('160183793111')).toEqual({ type: 'node', id: 16018379311 });
    // 0: not from OSM; other suffixes, no id, nonsense: no reference.
    for (const v of [1234560, 1234567, undefined, null, -11, 1.5, 'x', 5]) expect(osmRefFromTileId(v)).toBeNull();
  });

  it('class and subclass to an OSM category key=value', () => {
    expect(osmCategoryOf('cafe', 'cafe')).toBe('amenity=cafe');
    expect(osmCategoryOf('restaurant', 'restaurant')).toBe('amenity=restaurant');
    expect(osmCategoryOf('beer', 'pub')).toBe('amenity=pub');
    expect(osmCategoryOf('bakery', 'bakery')).toBe('shop=bakery');
    expect(osmCategoryOf('grocery', 'supermarket')).toBe('shop=supermarket');
    expect(osmCategoryOf('shop', 'books')).toBe('shop=books');
    expect(osmCategoryOf('clothing_store', 'clothes')).toBe('shop=clothes');
    expect(osmCategoryOf('museum', 'museum')).toBe('tourism=museum');
    expect(osmCategoryOf('art_gallery', 'gallery')).toBe('tourism=gallery');
    expect(osmCategoryOf('lodging', 'hotel')).toBe('tourism=hotel');
    expect(osmCategoryOf('park', 'park')).toBe('leisure=park');
    expect(osmCategoryOf('castle', 'castle')).toBe('historic=castle');
    expect(osmCategoryOf('railway', 'subway')).toBe('railway=station');
    expect(osmCategoryOf('railway', 'tram_stop')).toBe('railway=tram_stop');
    expect(osmCategoryOf('office', 'company')).toBe('office=company');
    expect(osmCategoryOf('unknown_class', 'whatever')).toBeNull();
    expect(osmCategoryOf('shop', 'bad value!')).toBeNull();
    expect(osmCategoryOf('shop', undefined)).toBeNull();
  });

  it('feature → place: name, position, category, reference; nothing without a name or a point', () => {
    expect(basePoiFromFeature(cafe)).toEqual({ name: 'Café des Arts', lat: 48.8601, lon: 2.3631, osmCategory: 'amenity=cafe', ref: { type: 'node', id: 12345678 } });
    expect(basePoiFromFeature({ ...cafe, id: undefined })?.ref).toBeNull();
    expect(basePoiFromFeature({ ...cafe, properties: { 'name:latin': 'Latin', class: 'shop', subclass: 'books' } })).toMatchObject({ name: 'Latin', osmCategory: 'shop=books' });
    expect(basePoiFromFeature({ ...cafe, properties: { class: 'cafe', subclass: 'cafe' } })).toBeNull();
    expect(basePoiFromFeature({ ...cafe, properties: { ...cafe.properties, name: '  ' } })).toBeNull();
    expect(basePoiFromFeature({ ...cafe, geometry: { type: 'LineString', coordinates: [[0, 0]] } })).toBeNull();
    expect(basePoiFromFeature({ ...cafe, geometry: { type: 'Point', coordinates: [500, 48] } })).toBeNull();
  });

  it('through the add screen’s route parameters and back', () => {
    const poi = basePoiFromFeature(cafe)!;
    const params = basePoiParams(poi);
    expect(params).toEqual({ poi: '1', name: 'Café des Arts', lat: '48.8601', lon: '2.3631', cat: 'amenity=cafe', osm: 'node/12345678' });
    expect(basePoiFromParams(params)).toEqual(poi);
    const noRef = basePoiParams({ ...poi, ref: null, osmCategory: null });
    expect(noRef).toEqual({ poi: '1', name: 'Café des Arts', lat: '48.8601', lon: '2.3631' });
    expect(basePoiFromParams(noRef)).toEqual({ ...poi, ref: null, osmCategory: null });
    expect(basePoiFromParams({ ...params, poi: undefined })).toBeNull();
    expect(basePoiFromParams({ ...params, lat: 'x' })).toBeNull();
    expect(basePoiFromParams({ ...params, osm: 'node/abc', cat: 'nope' })).toMatchObject({ ref: null, osmCategory: null });
  });

  it('routes an encoded benign add deep link through query-string decoding into add parameters', () => {
    const parsed = parseUrl('/add?poi=1&name=Caf%C3%A9%20des%20Arts&lat=48.8601&lon=2.3631&cat=amenity%3Dcafe&osm=node%2F12345678');
    expect(basePoiFromParams(parsed.query as Parameters<typeof basePoiFromParams>[0])).toMatchObject({
      name: 'Café des Arts',
      lat: 48.8601,
      lon: 2.3631,
      osmCategory: 'amenity=cafe',
      ref: { type: 'node', id: 12345678 },
    });
  });

  it('the candidate and its save: an OSM place when the reference decoded, a local point otherwise', () => {
    const poi = basePoiFromFeature(cafe)!;
    const c = basePoiCandidate(poi, (id) => (id === 'osm:node/12345678' ? { mine: false, friendsCount: 2 } : null));
    expect(c).toMatchObject({ source: 'basemap', placeId: 'osm:node/12345678', name: 'Café des Arts', osmCategory: 'amenity=cafe', friendsCount: 2, alreadyMine: false });
    const input = toSaveInput(c, defaultForm(c, []));
    expect(input.place).toMatchObject({ osm: { type: 'node', id: 12345678 }, name: 'Café des Arts', category: 'amenity=cafe', geometry: { type: 'Point', coordinates: [2.3631, 48.8601] } });
    const local = basePoiCandidate({ ...poi, ref: null });
    expect(local.placeId).toBeNull();
    const localInput = toSaveInput(local, defaultForm(local, []), () => 'abc');
    expect(localInput.place).toMatchObject({ name: 'Café des Arts', category: 'amenity=cafe' });
    expect('osm' in localInput.place).toBe(false);
  });

  it('details matched lazily: same name close by, nearest first; the tapped point is kept', () => {
    const poi = basePoiFromFeature(cafe)!;
    const near = { name: 'Cafe des arts', location: { lat: 48.8602, lon: 2.3632 } };
    expect(sameplace(poi, near)).toBe(true);
    expect(sameplace(poi, { name: 'Le Café des Arts et Métiers', location: near.location })).toBe(true);
    expect(sameplace(poi, { name: 'Boulangerie', location: near.location })).toBe(false);
    expect(sameplace(poi, { name: 'Café des Arts', location: { lat: 48.87, lon: 2.3632 } })).toBe(false);
    expect(sameplace(poi, { name: 'Café des Arts', location: null })).toBe(false);
    const far = { name: 'Café des Arts', location: { lat: 48.8605, lon: 2.3636 } };
    expect(matchPlace(poi, [far, near, { name: 'Other', location: near.location }])).toBe(near);
    expect(matchPlace(poi, [])).toBeNull();

    const c = basePoiCandidate({ ...poi, ref: null });
    const d = withDetails(c, {
      ref: { type: 'way', id: 77 },
      category: 'cafe',
      primaryTag: { key: 'amenity', value: 'cafe' },
      tags: { amenity: 'cafe', name: 'Café des Arts', opening_hours: 'Mo-Su 08:00-20:00', website: 'https://cafe.example.org' },
      address: { formatted: '1 Rue Exemple, 75003 Paris' },
    });
    expect(d).toMatchObject({ ref: { type: 'way', id: 77 }, placeId: 'osm:way/77', key: 'osm:way/77', address: '1 Rue Exemple, 75003 Paris', lat: 48.8601, lon: 2.3631, source: 'basemap' });
    expect(d.tags?.opening_hours).toBe('Mo-Su 08:00-20:00');
  });
});
