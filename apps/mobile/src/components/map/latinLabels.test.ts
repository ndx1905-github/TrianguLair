import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';

import { absolutizeStyle, localizeLayer, localizeStyle, localizeTextField, nameLabel, showsName } from './latinLabels';
import { analyzeStyle, overlayLayers, overlayPlan, POI_LABEL, STATION_LABEL } from './mapOverlays';
import { triangulairStyle } from './triangulairStyle';

const FR = { lang: 'fr', latin: true };
const EN = { lang: 'en', latin: true };
const OFF = { lang: 'fr', latin: false };
const LABEL_FR = ['coalesce', ['get', 'name:fr'], ['get', 'name:latin'], ['get', 'name_int'], ['get', 'name:en'], ['get', 'name']];

const OMT = { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } };
const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const symbol = (id: string, sourceLayer: string, field: unknown) => ({
  id,
  type: 'symbol',
  source: 'openmaptiles',
  'source-layer': sourceLayer,
  layout: { 'text-field': field, 'text-font': ['Noto Sans Regular'] },
});

/** The label forms of the OpenFreeMap presets (Positron, Liberty, Bright: OpenMapTiles styles). */
const PRESETS = {
  positron: {
    version: 8,
    name: 'Positron',
    glyphs: GLYPHS,
    sources: OMT,
    layers: [
      symbol('place_city', 'place', '{name:latin}\n{name:nonlatin}'),
      symbol('place_country', 'place', ['coalesce', ['get', 'name_en'], ['get', 'name']]),
      symbol('road_name', 'transportation_name', '{name}'),
      symbol('housenumber', 'housenumber', '{housenumber}'),
    ],
  },
  liberty: {
    version: 8,
    name: 'Liberty',
    glyphs: GLYPHS,
    sources: OMT,
    layers: [
      symbol('poi_r1', 'poi', ['coalesce', ['get', 'name_en'], ['get', 'name']]),
      symbol('label_city', 'place', ['concat', ['get', 'name:latin'], '\n', ['get', 'name:nonlatin']]),
      symbol('mountain_peak', 'mountain_peak', ['concat', ['get', 'name'], '\n', ['to-string', ['get', 'ele']], ' m']),
      symbol('highway-shield', 'transportation_name', '{ref}'),
    ],
  },
  bright: {
    version: 8,
    name: 'Bright',
    glyphs: GLYPHS,
    sources: OMT,
    layers: [
      symbol('poi_label', 'poi', ['format', ['get', 'name:latin'], {}, '\n', {}, ['get', 'name:nonlatin'], { 'font-scale': 0.8 }]),
      symbol('airport', 'aerodrome_label', ['coalesce', ['get', 'iata'], ['get', 'name']]),
      symbol('water_name', 'water_name', ['case', ['has', 'name:fr'], ['get', 'name:fr'], ['get', 'name']]),
    ],
  },
};

const fieldOf = (style: { layers: unknown[] }, id: string) =>
  ((style.layers as { id: string; layout?: Record<string, unknown> }[]).find((l) => l.id === id)!.layout ?? {})['text-field'];

describe('the map’s names in the Latin alphabet', () => {
  it('a name’s label: the app’s language, then name:latin, name_int, name:en, name; off: the local name', () => {
    expect(nameLabel(FR)).toEqual(LABEL_FR);
    expect(nameLabel({ lang: 'en-GB', latin: true })[1]).toEqual(['get', 'name:en']);
    expect(nameLabel(OFF)).toEqual(['coalesce', ['get', 'name'], ['get', 'name:latin']]);
  });

  it('tells which labels show a name', () => {
    expect(showsName('{name:latin} {name:nonlatin}')).toBe(true);
    expect(showsName(['get', 'name_en'])).toBe(true);
    expect(showsName('{housenumber}')).toBe(false);
    expect(showsName(['get', 'ref'])).toBe(false);
    expect(showsName(['literal', ['get', 'name']])).toBe(false);
  });

  it('every preset: names replaced by the label, a second form dropped, the rest kept', () => {
    const p = localizeStyle(PRESETS.positron, FR);
    expect(fieldOf(p, 'place_city')).toEqual(LABEL_FR);
    expect(fieldOf(p, 'place_country')).toEqual(LABEL_FR);
    expect(fieldOf(p, 'road_name')).toEqual(LABEL_FR);
    expect(fieldOf(p, 'housenumber')).toBe('{housenumber}');

    const l = localizeStyle(PRESETS.liberty, FR);
    expect(fieldOf(l, 'poi_r1')).toEqual(LABEL_FR);
    expect(fieldOf(l, 'label_city')).toEqual(LABEL_FR);
    expect(fieldOf(l, 'mountain_peak')).toEqual(['concat', LABEL_FR, '\n', ['to-string', ['get', 'ele']], ' m']);
    expect(fieldOf(l, 'highway-shield')).toBe('{ref}');

    const b = localizeStyle(PRESETS.bright, EN);
    expect(fieldOf(b, 'poi_label')).toEqual(['format', nameLabel(EN), {}]);
    expect(fieldOf(b, 'airport')).toEqual(['coalesce', ['get', 'iata'], nameLabel(EN)]);
    expect(fieldOf(b, 'water_name')).toEqual(['case', ['has', 'name:fr'], nameLabel(EN), nameLabel(EN)]);

    // The input is not changed; every result is a valid style.
    expect(fieldOf(PRESETS.positron, 'place_city')).toBe('{name:latin}\n{name:nonlatin}');
    for (const s of [p, l, b]) expect(validateStyleMin(s as never)).toEqual([]);
  });

  it('templates with other tokens become expressions', () => {
    expect(localizeTextField('{name} ({ref})', FR)).toEqual(['concat', ['to-string', LABEL_FR], ' (', ['to-string', ['get', 'ref']], ')']);
  });

  it('setting off: a style keeps its own labels', () => {
    expect(localizeStyle(PRESETS.liberty, OFF)).toEqual(PRESETS.liberty);
  });

  it('is stable: labelling again, or for another language, gives the new label', () => {
    const fr = localizeTextField(['coalesce', ['get', 'name_en'], ['get', 'name']], FR);
    expect(localizeTextField(fr, FR)).toEqual(LABEL_FR);
    expect(localizeTextField(fr, EN)).toEqual(nameLabel(EN));
  });

  it('our own style and our overlays (places, stations) use the label', () => {
    for (const dark of [false, true]) {
      const own = triangulairStyle(dark, undefined, FR);
      const named = (own.layers as { type: string; layout?: Record<string, unknown> }[]).filter((x) => x.type === 'symbol' && showsName(x.layout?.['text-field']));
      expect(named.length).toBeGreaterThanOrEqual(6);
      for (const x of named) expect(x.layout!['text-field']).toEqual(LABEL_FR);
      expect(validateStyleMin(own as never)).toEqual([]);
      // Already labelled: unchanged.
      expect(localizeStyle(own, FR)).toEqual(own);
      const off = triangulairStyle(dark, undefined, OFF);
      expect(fieldOf(off, 'place-country')).toEqual(nameLabel(OFF));
    }
    const info = analyzeStyle(triangulairStyle(false));
    const layers = overlayLayers(info, overlayPlan(info, { pois: true, toilets: true, water: true, transit: true }), false, [], FR);
    const byId = Object.fromEntries(layers.map((x) => [x.id, x]));
    expect((byId[POI_LABEL]!.layout as Record<string, unknown>)['text-field']).toEqual(['step', ['zoom'], '', 16, ['coalesce', LABEL_FR, '']]);
    expect((byId[STATION_LABEL]!.layout as Record<string, unknown>)['text-field']).toEqual(['coalesce', LABEL_FR, '']);
  });

  it('a layer that is not a symbol, or shows no name, is the same object', () => {
    const line = { id: 'x', type: 'line', layout: { 'line-cap': 'round' } };
    expect(localizeLayer(line, FR)).toBe(line);
  });
});

describe('a style read from its address (native: handed over as JSON)', () => {
  it('makes its relative addresses absolute, templates untouched', () => {
    const s = absolutizeStyle(
      {
        version: 8,
        sources: { a: { type: 'vector', url: 'planet.json' }, b: { type: 'vector', tiles: ['/tiles/{z}/{x}/{y}.pbf'] }, c: { type: 'vector', url: 'https://x.example.org/t.json' } },
        sprite: 'sprites/ofm',
        glyphs: 'fonts/{fontstack}/{range}.pbf',
        layers: [],
      },
      'https://tiles.example.org/styles/liberty',
    );
    expect(s.sources).toEqual({
      a: { type: 'vector', url: 'https://tiles.example.org/styles/planet.json' },
      b: { type: 'vector', tiles: ['https://tiles.example.org/tiles/{z}/{x}/{y}.pbf'] },
      c: { type: 'vector', url: 'https://x.example.org/t.json' },
    });
    expect(s.sprite).toBe('https://tiles.example.org/styles/sprites/ofm');
    expect(s.glyphs).toBe('https://tiles.example.org/styles/fonts/{fontstack}/{range}.pbf');
  });
});
