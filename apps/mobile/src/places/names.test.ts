import { describe, expect, it } from 'vitest';

import { basePoiCandidate, basePoiFromFeature, basePoiFromParams, basePoiParams, tileNames } from './basePoi';
import { candidateOfPoi, linkTarget, tilePoisMatching } from './localSearch';
import { placeFacts } from './model';
import { LATIN_DISPLAY, shownCandidateName, shownOsmName, shownPlaceName, withOriginal } from './names';

const FR = { lang: 'fr', latin: true };
const OFF = { lang: 'fr', latin: false };

/** A made-up Greek taverna (tiles: OpenMapTiles names). */
const feature = {
  id: 1234567891,
  geometry: { type: 'Point', coordinates: [23.7275, 37.9838] },
  properties: { name: 'Μιρμιτζέλι', 'name:latin': 'Mirmitzeli', name_int: 'Mirmitzeli', class: 'restaurant', subclass: 'restaurant', rank: 1 },
};

describe('OSM names in the Latin alphabet (display)', () => {
  it('an OSM place: its Latin name, the original under it; my own names as they are', () => {
    const osm = { name: 'Μιρμιτζέλι', osmType: 'node', osmTags: { amenity: 'restaurant', 'name:en': 'Little Ant' } };
    expect(shownPlaceName(osm, FR)).toEqual({ name: 'Little Ant', original: 'Μιρμιτζέλι' });
    expect(shownPlaceName({ ...osm, osmTags: null }, FR)).toEqual({ name: 'Mirmitzeli', original: 'Μιρμιτζέλι' });
    expect(shownPlaceName({ ...osm, myName: 'Chez Kostas' }, FR)).toEqual({ name: 'Chez Kostas', original: null });
    // A point I placed myself keeps the name I gave it.
    expect(shownPlaceName({ name: 'Μιρμιτζέλι', osmType: null }, FR)).toEqual({ name: 'Μιρμιτζέλι', original: null });
    // Setting off: the local script.
    expect(shownPlaceName(osm, OFF)).toEqual({ name: 'Μιρμιτζέλι', original: null });
    expect(withOriginal(shownOsmName('Μιρμιτζέλι', null, FR))).toBe('Mirmitzeli (Μιρμιτζέλι)');
  });

  it('pins, rows and the text filter (facts): the Latin name, the stored name unchanged', () => {
    const place = { id: 'osm:node/1', name: 'Μιρμιτζέλι', osmType: 'node', osmId: 1, osmTags: { amenity: 'restaurant' }, lat: 37.98, lon: 23.72, category: 'amenity=restaurant', status: 'open' };
    const f = placeFacts(place as never, null, true, new Set(), FR);
    expect(f.name).toBe('Mirmitzeli');
    expect(f.originalName).toBe('Μιρμιτζέλι');
    expect(place.name).toBe('Μιρμιτζέλι');
    expect(placeFacts(place as never, null, true, new Set(), OFF).name).toBe('Μιρμιτζέλι');
    expect(placeFacts(place as never, null, true, new Set()).name).toBe(shownPlaceName(place, LATIN_DISPLAY).name);
  });

  it('a place of the base map keeps its Latin names (tap, route, add form, search)', () => {
    const poi = basePoiFromFeature(feature)!;
    expect(poi.name).toBe('Μιρμιτζέλι');
    expect(poi.names).toEqual({ 'name:latin': 'Mirmitzeli', name_int: 'Mirmitzeli' });
    expect(basePoiFromParams(basePoiParams(poi))).toEqual(poi);
    const cand = basePoiCandidate(poi);
    expect(shownCandidateName(cand, FR)).toEqual({ name: 'Mirmitzeli', original: 'Μιρμιτζέλι' });
    // A Latin name carries no other names.
    expect(tileNames({ name: 'Café', 'name:en': 'Coffee' }, 'Café')).toBeUndefined();
    // Search finds it by either form.
    expect(tilePoisMatching([feature], 'mirmitz', { lat: 37.98, lon: 23.72 }).map((p) => p.name)).toEqual(['Μιρμιτζέλι']);
    expect(tilePoisMatching([feature], 'Μιρμιτζ', { lat: 37.98, lon: 23.72 }).map((p) => p.name)).toEqual(['Μιρμιτζέλι']);
  });

  it('candidates: a point being placed as typed, a place on this device as shown on the map', () => {
    expect(shownCandidateName({ name: 'Μιρμιτζέλι', source: 'manual', placeId: null }, FR).name).toBe('Μιρμιτζέλι');
    const getPlace = () => ({ name: 'Μιρμιτζέλι', osmType: 'node', myName: null });
    expect(shownCandidateName({ name: 'Μιρμιτζέλι', source: 'local', placeId: 'osm:node/1' }, FR, getPlace).name).toBe('Mirmitzeli');
    expect(shownCandidateName({ name: 'Μιρμιτζέλι', source: 'nearby', placeId: null, tags: { 'name:fr': 'La Fourmi' } }, FR).name).toBe('La Fourmi');
  });

  it('"Link to this OpenStreetMap place": my Latin name matches the Greek one', () => {
    const cand = candidateOfPoi(basePoiFromFeature(feature)!, 10);
    expect(linkTarget({ id: 'local:1', name: 'Mirmitzeli', lat: 37.9838, lon: 23.7275 }, [cand])?.name).toBe('Μιρμιτζέλι');
  });
});
