import { describe, expect, it } from 'vitest';

import { PoiDuplicates, tileIdOfPlace } from './poiDuplicates';

const feature = (id: number, name: string, lon: number, lat: number) => ({ id, properties: { name, class: 'cafe' }, geometry: { type: 'Point', coordinates: [lon, lat] } });

describe('places of the base map that are pins too', () => {
  it('an OSM-linked place: its tile feature id (osm id × 10 + 1 node, 2 way, 3 relation)', () => {
    expect(tileIdOfPlace('osm:node/123')).toBe(1231);
    expect(tileIdOfPlace('osm:way/45')).toBe(452);
    expect(tileIdOfPlace('osm:relation/6')).toBe(63);
    expect(tileIdOfPlace('local:abc')).toBeNull();
    const d = new PoiDuplicates();
    d.setPins([{ id: 'osm:node/123', lat: 48.86, lon: 2.35, label: 'Chez Exemple' }, { id: 'osm:way/45', lat: 48.86, lon: 2.35, label: 'Autre' }]);
    expect(d.hidden()).toEqual([452, 1231]);
  });

  it('an unlinked place: a similar name within 40 m, kept while its pin is there', () => {
    const d = new PoiDuplicates();
    const pin = { id: 'local:1', lat: 48.86, lon: 2.35, label: 'Café de l’Essai, on Léa’s map' };
    d.setPins([pin]);
    d.look([
      feature(11, 'Cafe de l Essai', 2.3503, 48.8601), // ~25 m, same name
      feature(21, 'Café de l’Essai', 2.3530, 48.8600), // ~220 m: another one
      feature(31, 'Boulangerie Exemple', 2.3501, 48.86), // close, other name
      feature(41, 'Bar', 2.35, 48.86), // too short to be "contained"
    ]);
    expect(d.hidden()).toEqual([11]);
    // Hidden, it is no longer drawn: still hidden at the next look.
    d.look([]);
    expect(d.hidden()).toEqual([11]);
    // The pin leaves the map: shown again.
    d.setPins([]);
    expect(d.hidden()).toEqual([]);
  });

  it('nothing to look for without unlinked pins; features without an id or a name are skipped', () => {
    const d = new PoiDuplicates();
    d.setPins([{ id: 'osm:node/1', lat: 48.86, lon: 2.35, label: 'X' }]);
    d.look([feature(11, 'X', 2.35, 48.86)]);
    expect(d.hidden()).toEqual([11]);
    const e = new PoiDuplicates();
    e.setPins([{ id: 'local:1', lat: 48.86, lon: 2.35, label: 'Chez Exemple' }]);
    e.look([{ properties: { name: 'Chez Exemple' }, geometry: { type: 'Point', coordinates: [2.35, 48.86] } }, { id: 5, properties: {}, geometry: { type: 'Point', coordinates: [2.35, 48.86] } }]);
    expect(e.hidden()).toEqual([]);
  });
});
