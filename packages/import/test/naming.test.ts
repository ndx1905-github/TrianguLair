// SPDX-License-Identifier: MPL-2.0
/**
 * A place imported with no name of its own (only its address) is named after the OSM place it is
 * matched to; a real source name always wins. Invented data only.
 */
import { describe, expect, it } from 'vitest';

import {
  applyImport,
  buildPlan,
  classify,
  classifySearch,
  importedName,
  parseGoogleLabeledPlaces,
  parseGoogleSavedPlaces,
  parsePinDrop,
  resolveItem,
  type ImportedPlace,
  type OsmCandidate,
  type ParseResult,
} from '../src/index.ts';
import { openStore } from './helpers.ts';

const noYield = () => Promise.resolve();
const ADDRESS = 'Musterweg 75, 99999 Beispielstadt, Germany';

const bakery: OsmCandidate = {
  ref: { type: 'node', id: 4242 },
  name: 'Bäckerei Beispiel',
  lat: 50.00001,
  lon: 8.00001,
  category: 'shop=bakery',
  // OSM without addr:country: number first.
  address: '75 Musterweg, 99999 Beispielstadt',
  tags: { name: 'Bäckerei Beispiel', shop: 'bakery' },
};
const neighbour: OsmCandidate = {
  ref: { type: 'node', id: 4343 },
  name: 'Café Nebenan',
  lat: 50.0001,
  lon: 8.0001,
  category: 'amenity=cafe',
  address: 'Musterweg 77, 99999 Beispielstadt',
  tags: { name: 'Café Nebenan', amenity: 'cafe' },
};

const addressOnly = (extra: Partial<ImportedPlace> = {}): ImportedPlace => ({
  key: 'a',
  name: ADDRESS,
  nameFromAddress: true,
  address: ADDRESS,
  lat: 50,
  lon: 8,
  tags: [],
  ids: {},
  ...extra,
});

describe('import naming', () => {
  it('parsers mark a name that is only the address', () => {
    const pd = parsePinDrop([
      { type: 'pin', id: 'x1', name: '', address: ADDRESS, lat: 50, lng: 8 },
      { type: 'pin', id: 'x2', name: 'Real Name', address: ADDRESS, lat: 50, lng: 8 },
    ]);
    expect(pd.places.map((p) => [p.name, p.nameFromAddress])).toEqual([
      [ADDRESS, true],
      ['Real Name', undefined],
    ]);

    const saved = parseGoogleSavedPlaces({
      type: 'FeatureCollection',
      features: [
        // Newer Takeout: no name in `location`, a cid link.
        { type: 'Feature', geometry: { type: 'Point', coordinates: [8, 50] }, properties: { google_maps_url: 'http://maps.google.com/?cid=123', location: { address: ADDRESS } } },
        // Older Takeout: a dropped pin's title is its address.
        { type: 'Feature', geometry: { type: 'Point', coordinates: [8, 50] }, properties: { 'Google Maps URL': 'http://maps.google.com/?cid=456', Title: ADDRESS, Location: { Address: ADDRESS } } },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [8, 50] }, properties: { 'Google Maps URL': 'http://maps.google.com/?cid=789', Title: 'Zur Linde', Location: { Address: ADDRESS } } },
      ],
    });
    expect(saved.places.map((p) => [p.name, p.nameFromAddress])).toEqual([
      [ADDRESS, true],
      [ADDRESS, true],
      ['Zur Linde', undefined],
    ]);

    const labeled = parseGoogleLabeledPlaces({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [8, 50] }, properties: { name: '', address: ADDRESS } }] });
    expect(labeled.places[0]).toMatchObject({ name: ADDRESS, nameFromAddress: true });
  });

  it('an address-only place matches the POI at its address (street and number, in any order)', () => {
    const m = classify(addressOnly(), [bakery, neighbour]);
    expect(m.kind).toBe('matched');
    if (m.kind === 'matched') expect(m.best.ref).toEqual(bakery.ref);
    // Comparing the address with POI names would have found nothing.
    expect(classify((({ nameFromAddress: _n, ...rest }) => rest)(addressOnly()), [bakery, neighbour]).kind).toBe('manual');
  });

  it('two POIs at the same address: offered, not automatic', () => {
    const twin = { ...bakery, ref: { type: 'node' as const, id: 4444 }, name: 'Metzgerei Beispiel' };
    expect(classify(addressOnly(), [bakery, twin]).kind).toBe('ambiguous');
  });

  it('a search hit with no name (its address as name) is not taken as a name', () => {
    const nameless = { ref: { type: 'node' as const, id: 5 }, name: 'Musterweg 75', lat: 50, lon: 8, category: 'shop=bakery', address: 'Musterweg 75, 99999 Beispielstadt', kind: 'poi' as const };
    expect(classifySearch((({ lat: _a, lon: _b, ...rest }) => rest)(addressOnly()), [nameless]).candidates).toHaveLength(0);
    expect(importedName(addressOnly(), nameless)).toBe(ADDRESS);
  });

  it('the name: a real source name wins, else the OSM name, else the address', () => {
    expect(importedName({ name: 'Chez Moi', address: ADDRESS }, bakery)).toBe('Chez Moi');
    expect(importedName(addressOnly(), bakery)).toBe('Bäckerei Beispiel');
    expect(importedName(addressOnly(), null)).toBe(ADDRESS);
  });

  it('applied: the matched place takes the OSM name; a named source keeps its own', async () => {
    const store = openStore();
    const r: ParseResult = {
      format: 'pindrop',
      places: [addressOnly(), { key: 'b', name: 'Mein Café', address: 'Musterweg 77, 99999 Beispielstadt', lat: 50.0001, lon: 8.0001, tags: [], ids: {} }],
      tags: [],
      warnings: [],
    };
    let plan = buildPlan(r, new Map([['a', classify(r.places[0]!, [bakery, neighbour])]]), store.repo);
    plan = resolveItem(plan, 'b', { kind: 'osm', candidate: neighbour }, null);
    await applyImport(store, plan, { yieldFn: noYield });
    const names = store.repo
      .queryPlaces({ source: 'mine' })
      .map((p) => p.name)
      .sort();
    expect(names).toEqual(['Bäckerei Beispiel', 'Mein Café']);
  });
});
