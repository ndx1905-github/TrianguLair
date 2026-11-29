import { describe, expect, it } from 'vitest';

import { AmenitiesLoader, amenityKind, buildAmenitiesQuery, tileBBox, tilesFor, toFeatures } from './amenitiesOverpass';

describe('public toilets and drinking water from Overpass (styles whose tiles have none)', () => {
  it('splits the visible area into zoom-15 tiles, centre first', () => {
    // About 1 km around the Marais.
    const tiles = tilesFor([2.35, 48.855, 2.365, 48.862]);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.length).toBeLessThanOrEqual(9);
    const b = tileBBox(tiles[0]!);
    expect(b.north).toBeGreaterThan(b.south);
    expect(b.east).toBeGreaterThan(b.west);
  });

  it('asks for toilets and drinking water in one query, with tags and centres for ways', () => {
    const q = buildAmenitiesQuery({ south: 48.85, west: 2.35, north: 48.86, east: 2.36 });
    expect(q).toContain('nwr["amenity"="toilets"](48.850000,2.350000,48.860000,2.360000);');
    expect(q).toContain('nwr["amenity"="drinking_water"](48.850000,2.350000,48.860000,2.360000);');
    expect(q).toContain('nwr["man_made"="water_tap"]["drinking_water"="yes"]');
    expect(q).toContain('nwr["amenity"="fountain"]["drinking_water"="yes"]');
    expect(q).toContain('out tags center qt');
    const wc = { amenity: 'toilets' };
    const f = toFeatures([
      { type: 'node', id: 1, lat: 48.85, lon: 2.35, tags: wc },
      { type: 'way', id: 2, center: { lat: 48.86, lon: 2.36 }, tags: { man_made: 'water_tap', drinking_water: 'yes' } },
      { type: 'relation', id: 3, tags: wc },
      { type: 'node', id: 4, lat: 48.85, lon: 2.35, tags: { amenity: 'fountain' } },
    ]);
    expect(f.map((x) => x.properties)).toEqual([
      { id: 'node/1', kind: 'toilets' },
      { id: 'way/2', kind: 'drinking_water' },
    ]);
    expect(amenityKind({ amenity: 'drinking_water' })).toBe('drinking_water');
    expect(amenityKind({ amenity: 'drinking_water', drinking_water: 'no' })).toBeNull();
    expect(amenityKind({ amenity: 'fountain', drinking_water: 'yes' })).toBe('drinking_water');
  });

  it('nothing below zoom 15; a tile is asked once; debounced; a failure stops the round', async () => {
    const asked: string[] = [];
    let fail = false;
    let pending: (() => void) | null = null;
    const loader = new AmenitiesLoader({
      query: async (ql) => {
        asked.push(ql);
        if (fail) throw new Error('busy');
        return { elements: [{ type: 'node', id: asked.length, lat: 48.856, lon: 2.355, tags: { amenity: 'toilets' } }] };
      },
      onData: () => {},
      setTimer: (fn) => {
        pending = fn;
        return 1;
      },
      clearTimer: () => {
        pending = null;
      },
    });
    const bbox: [number, number, number, number] = [2.352, 48.855, 2.358, 48.858];
    loader.update({ bbox, zoom: 14 });
    pending!();
    await loader.run();
    expect(asked).toEqual([]);
    loader.update({ bbox, zoom: 16 });
    loader.update({ bbox, zoom: 16 }); // debounced: one round
    pending!();
    await loader.run();
    const first = asked.length;
    expect(first).toBeGreaterThan(0);
    expect(loader.data().features.length).toBeGreaterThan(0);
    await loader.run();
    expect(asked.length).toBe(first);
    fail = true;
    loader.update({ bbox: [2.4, 48.86, 2.41, 48.865], zoom: 16 });
    await loader.run();
    expect(asked.length).toBe(first + 1);
    loader.dispose();
  });
});
