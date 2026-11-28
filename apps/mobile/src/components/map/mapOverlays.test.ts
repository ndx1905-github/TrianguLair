import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';

import { blankStyle } from './baseMap';
import { POI_DOT, POI_LABEL, TOILETS_SOURCE, WC_BADGE, WC_LABEL, analyzeStyle, overlayLayers, overlayPlan } from './mapOverlays';
import { triangulairStyle } from './triangulairStyle';

/** A Positron-like style: OpenMapTiles tiles, no place layer. */
const positron = {
  version: 8,
  name: 'Positron',
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#f0f0f0' } },
    { id: 'highway', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation' },
    { id: 'label', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', layout: { 'text-font': ['Noto Sans Regular'], 'text-field': '{name}' } },
  ],
};
/** Liberty-like: draws places of its own. */
const liberty = { ...positron, name: 'Liberty', layers: [...positron.layers, { id: 'poi_r1', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', layout: {} }] };
/** Jawg-like: another schema (road, poi_label). */
const jawg = {
  version: 8,
  name: 'Jawg Streets',
  glyphs: 'https://api.jawg.io/glyphs/{fontstack}/{range}.pbf',
  sources: { jawg: { type: 'vector', url: 'https://api.jawg.io/streets-v2.json' } },
  layers: [
    { id: 'road', type: 'line', source: 'jawg', 'source-layer': 'road' },
    { id: 'poi', type: 'symbol', source: 'jawg', 'source-layer': 'poi_label', layout: { 'text-font': ['Roboto Regular'] } },
  ],
};
const on = { pois: true, toilets: true };

function valid(style: object, layers: unknown[]) {
  const full = { ...style, sources: { ...(style as { sources: object }).sources, [TOILETS_SOURCE]: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } }, layers: [...(style as { layers: unknown[] }).layers, ...layers] };
  return validateStyleMin(full as never).map((e) => e.message);
}

describe('overlays: shops, places and toilets over the base map', () => {
  it('reads what a style offers', () => {
    expect(analyzeStyle(positron)).toEqual({ omtSource: 'openmaptiles', hasPoiLayer: false, textFont: ['Noto Sans Regular'], glyphs: true, own: false });
    expect(analyzeStyle(liberty).hasPoiLayer).toBe(true);
    expect(analyzeStyle(jawg)).toMatchObject({ omtSource: null, hasPoiLayer: true, textFont: ['Roboto Regular'] });
    expect(analyzeStyle(triangulairStyle(false))).toMatchObject({ omtSource: 'openmaptiles', hasPoiLayer: false, own: true });
    expect(analyzeStyle(blankStyle(false))).toMatchObject({ omtSource: null, glyphs: false });
  });

  it('adds places only where the style has none; toilets always (tiles, or Overpass for another schema)', () => {
    expect(overlayPlan(analyzeStyle(positron), on)).toEqual({ pois: true, toilets: 'tiles' });
    expect(overlayPlan(analyzeStyle(liberty), on)).toEqual({ pois: false, toilets: 'tiles' });
    expect(overlayPlan(analyzeStyle(jawg), on)).toEqual({ pois: false, toilets: 'overpass' });
    expect(overlayPlan(analyzeStyle(blankStyle(true)), on)).toEqual({ pois: false, toilets: null });
    expect(overlayPlan(analyzeStyle(positron), { pois: false, toilets: false })).toEqual({ pois: false, toilets: null });
  });

  it('layers: discreet dots from 16, names from 17 with collision, WC badge, valid MapLibre layers', () => {
    for (const [style, dark] of [[positron, false], [positron, true], [triangulairStyle(false), false], [triangulairStyle(true), true], [jawg, false]] as const) {
      const info = analyzeStyle(style);
      const layers = overlayLayers(info, overlayPlan(info, on), dark);
      expect(valid(style, layers)).toEqual([]);
    }
    const info = analyzeStyle(positron);
    const layers = overlayLayers(info, overlayPlan(info, on), false);
    expect(layers.map((l) => l.id)).toEqual([POI_DOT, POI_LABEL, WC_BADGE, WC_LABEL]);
    const byId = Object.fromEntries(layers.map((l) => [l.id, l]));
    expect(byId[POI_DOT]).toMatchObject({ minzoom: 16, 'source-layer': 'poi' });
    expect(byId[POI_LABEL]).toMatchObject({ minzoom: 17 });
    expect((byId[POI_LABEL]!.layout as Record<string, unknown>)['text-allow-overlap']).toBeUndefined();
    expect(byId[WC_BADGE]).toMatchObject({ filter: ['==', ['get', 'class'], 'toilets'], source: 'openmaptiles' });
    // Jawg: toilets from the app's GeoJSON source.
    const j = analyzeStyle(jawg);
    expect(overlayLayers(j, overlayPlan(j, on), false).map((l) => l.source)).toEqual([TOILETS_SOURCE, TOILETS_SOURCE]);
  });

  it('the app’s own style is a valid MapLibre style, light and dark, on OpenFreeMap’s tiles', () => {
    for (const dark of [false, true]) {
      const s = triangulairStyle(dark);
      expect(validateStyleMin(s as never).map((e) => e.message)).toEqual([]);
      expect(s.sources).toEqual({ openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } });
      expect(s.glyphs).toBe('https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf');
    }
    expect(triangulairStyle(true).layers[0]).not.toEqual(triangulairStyle(false).layers[0]);
  });
});
