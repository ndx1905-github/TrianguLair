import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';

import { blankStyle } from './baseMap';
import { nameLabel } from './latinLabels';
import {
  AMENITIES_SOURCE,
  OVERLAY_LAYER_IDS,
  POI_DOT,
  POI_LABEL,
  STATION_DOT,
  STATION_LABEL,
  TRANSIT_LINE,
  TRANSIT_TUNNEL,
  WATER_BADGE,
  WATER_ICON,
  WC_BADGE,
  WC_LABEL,
  OVERLAY_BEFORE,
  TRANSIT_COLOR,
  TRANSIT_OPACITY,
  TRANSIT_WIDTHS,
  analyzeStyle,
  hideTileIds,
  overlayBeforeId,
  needsOverpassAmenities,
  overlayLayers,
  overlayPlan,
  poiCategories,
  poiShownAt,
} from './mapOverlays';
import { GLYPH_NAMES, glyphImageId } from './poiGlyphs';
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
/** A custom style in another schema (road, poi_label). */
const other = {
  version: 8,
  name: 'Other schema',
  glyphs: 'https://tiles.example.org/glyphs/{fontstack}/{range}.pbf',
  sources: { other: { type: 'vector', url: 'https://tiles.example.org/streets.json' } },
  layers: [
    { id: 'road', type: 'line', source: 'other', 'source-layer': 'road' },
    { id: 'poi', type: 'symbol', source: 'other', 'source-layer': 'poi_label', layout: { 'text-font': ['Roboto Regular'] } },
  ],
};
const on = { pois: true, toilets: true, water: true, transit: false };
const all = { ...on, transit: true };
const off = { pois: false, toilets: false, water: false, transit: false };

function valid(style: object, layers: unknown[]) {
  const full = {
    ...style,
    sources: { ...(style as { sources: object }).sources, [AMENITIES_SOURCE]: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
    layers: [...(style as { layers: unknown[] }).layers, ...layers],
  };
  return validateStyleMin(full as never).map((e) => e.message);
}

/** Every image id an expression can give. */
function imageIds(expr: unknown): string[] {
  if (typeof expr === 'string') return expr.startsWith('tl-glyph-') ? [expr] : [];
  if (Array.isArray(expr)) return expr.flatMap(imageIds);
  return expr && typeof expr === 'object' ? Object.values(expr).flatMap(imageIds) : [];
}

describe('overlays: shops and places, toilets, drinking water, metro and tram over the base map', () => {
  it('reads what a style offers', () => {
    expect(analyzeStyle(positron)).toEqual({ omtSource: 'openmaptiles', hasPoiLayer: false, poiLayerIds: [], textFont: ['Noto Sans Regular'], glyphs: true, own: false, firstSymbolId: 'label' });
    expect(analyzeStyle(liberty)).toMatchObject({ hasPoiLayer: true, poiLayerIds: ['poi_r1'] });
    expect(analyzeStyle(other)).toMatchObject({ omtSource: null, hasPoiLayer: true, textFont: ['Roboto Regular'] });
    expect(analyzeStyle(triangulairStyle(false))).toMatchObject({ omtSource: 'openmaptiles', hasPoiLayer: false, own: true });
    expect(analyzeStyle(blankStyle(false))).toMatchObject({ omtSource: null, glyphs: false });
  });

  it('adds places only where the style has none; toilets and water always (tiles, or Overpass for another schema); transit from the tiles', () => {
    expect(overlayPlan(analyzeStyle(positron), on)).toEqual({ pois: true, toilets: 'tiles', water: 'tiles', transitLines: false, stations: false });
    expect(overlayPlan(analyzeStyle(positron), all)).toEqual({ pois: true, toilets: 'tiles', water: 'tiles', transitLines: true, stations: true });
    expect(overlayPlan(analyzeStyle(liberty), all)).toEqual({ pois: false, toilets: 'tiles', water: 'tiles', transitLines: true, stations: false });
    expect(overlayPlan(analyzeStyle(other), all)).toEqual({ pois: false, toilets: 'overpass', water: 'overpass', transitLines: false, stations: false });
    expect(overlayPlan(analyzeStyle(blankStyle(true)), all)).toEqual({ pois: false, toilets: null, water: null, transitLines: false, stations: false });
    expect(overlayPlan(analyzeStyle(positron), off)).toEqual({ pois: false, toilets: null, water: null, transitLines: false, stations: false });
    expect(needsOverpassAmenities(overlayPlan(analyzeStyle(other), { ...off, water: true }))).toBe(true);
    expect(needsOverpassAmenities(overlayPlan(analyzeStyle(positron), all))).toBe(false);
  });

  it('valid MapLibre layers for every style and setting, in a fixed drawing order', () => {
    for (const [style, dark] of [[positron, false], [positron, true], [triangulairStyle(false), false], [triangulairStyle(true), true], [other, false], [liberty, false], [blankStyle(false), false]] as const) {
      for (const s of [on, all, off]) {
        const info = analyzeStyle(style);
        const layers = overlayLayers(info, overlayPlan(info, s), dark);
        expect(valid(style, layers)).toEqual([]);
        const ids = layers.map((l) => l.id);
        expect(ids).toEqual(OVERLAY_LAYER_IDS.filter((id) => ids.includes(id)));
      }
    }
  });

  it('places: a small circle with a glyph from zoom 15, names from 16 with tuned collision', () => {
    const info = analyzeStyle(triangulairStyle(false));
    const layers = overlayLayers(info, overlayPlan(info, on), false);
    expect(layers.map((l) => l.id)).toEqual([POI_DOT, POI_LABEL, WATER_BADGE, WATER_ICON, WC_BADGE, WC_LABEL]);
    const byId = Object.fromEntries(layers.map((l) => [l.id, l]));
    expect(byId[POI_DOT]).toMatchObject({ minzoom: 15, 'source-layer': 'poi', type: 'circle' });
    // About 12 to 14 px across.
    expect((byId[POI_DOT]!.paint as Record<string, unknown>)['circle-radius']).toEqual(['interpolate', ['linear'], ['zoom'], 15, 6, 18, 7]);
    const label = byId[POI_LABEL]!.layout as Record<string, unknown>;
    expect(byId[POI_LABEL]).toMatchObject({ minzoom: 15, type: 'symbol' });
    expect(label['text-field']).toEqual(['step', ['zoom'], '', 16, ['coalesce', nameLabel(), '']]);
    expect(label).toMatchObject({ 'text-optional': true, 'text-padding': 1, 'icon-allow-overlap': true, 'icon-ignore-placement': true });
    expect(label['text-allow-overlap']).toBeUndefined();
    // Every glyph the layers name is one we draw.
    const used = new Set(imageIds(layers.map((l) => l.layout)));
    expect([...used].sort()).toEqual(['tl-glyph-bar', 'tl-glyph-cafe', 'tl-glyph-culture', 'tl-glyph-drop', 'tl-glyph-food', 'tl-glyph-health', 'tl-glyph-nature', 'tl-glyph-rail', 'tl-glyph-shop']);
    for (const id of used) expect(GLYPH_NAMES.map(glyphImageId)).toContain(id);
    // Muted on a third-party style: grey circles, commerce, food and culture only.
    const p = analyzeStyle(positron);
    const muted = overlayLayers(p, overlayPlan(p, on), false).find((l) => l.id === POI_DOT)!;
    expect((muted.paint as Record<string, unknown>)['circle-color']).toBe('#A3A7AD');
    expect(poiCategories(false, false)).toEqual(['food', 'shopping', 'culture']);
    // Stations are drawn by the transit layers when they are on.
    expect(poiCategories(true, true)).not.toContain('transport');
  });

  it('the most important places first: a few at 15, more at 16, all from 17 (and only those are tappable)', () => {
    expect(poiShownAt(2, 14.9)).toBe(false);
    expect(poiShownAt(2, 15)).toBe(true);
    expect(poiShownAt(9, 15.5)).toBe(false);
    expect(poiShownAt(9, 16)).toBe(true);
    expect(poiShownAt(30, 16.5)).toBe(false);
    expect(poiShownAt(30, 17)).toBe(true);
    expect(poiShownAt(undefined, 17)).toBe(true);
  });

  it('toilets a little larger; drinking water from the tiles or Overpass', () => {
    const info = analyzeStyle(positron);
    const byId = Object.fromEntries(overlayLayers(info, overlayPlan(info, on), false).map((l) => [l.id, l]));
    expect((byId[WC_BADGE]!.paint as Record<string, unknown>)['circle-radius']).toEqual(['interpolate', ['linear'], ['zoom'], 16, 7.6, 18, 9.3]);
    expect(byId[WC_BADGE]).toMatchObject({ source: 'openmaptiles', filter: ['any', ['==', ['get', 'class'], 'toilets'], ['==', ['get', 'subclass'], 'toilets']] });
    expect(byId[WATER_BADGE]).toMatchObject({ source: 'openmaptiles', 'source-layer': 'poi', minzoom: 16 });
    expect(byId[WATER_BADGE]!.filter).toEqual(['any', ['==', ['get', 'class'], 'drinking_water'], ['==', ['get', 'subclass'], 'drinking_water']]);
    expect((byId[WATER_ICON]!.layout as Record<string, unknown>)['icon-image']).toBe('tl-glyph-drop');
    // Another schema: both from the app's GeoJSON source, by kind.
    const o = analyzeStyle(other);
    const fromOverpass = overlayLayers(o, overlayPlan(o, on), false);
    expect(fromOverpass.map((l) => [l.id, l.source, l.filter])).toEqual([
      [WATER_BADGE, AMENITIES_SOURCE, ['==', ['get', 'kind'], 'drinking_water']],
      [WATER_ICON, AMENITIES_SOURCE, ['==', ['get', 'kind'], 'drinking_water']],
      [WC_BADGE, AMENITIES_SOURCE, ['==', ['get', 'kind'], 'toilets']],
      [WC_LABEL, AMENITIES_SOURCE, ['==', ['get', 'kind'], 'toilets']],
    ]);
  });

  it('metro and tram: solid semi-transparent blue-violet tracks that read as a metro, stations with names from 14', () => {
    const info = analyzeStyle(triangulairStyle(false));
    const layers = overlayLayers(info, overlayPlan(info, all), false);
    expect(layers.map((l) => l.id)).toEqual([TRANSIT_TUNNEL, TRANSIT_LINE, POI_DOT, POI_LABEL, WATER_BADGE, WATER_ICON, WC_BADGE, WC_LABEL, STATION_DOT, STATION_LABEL]);
    const byId = Object.fromEntries(layers.map((l) => [l.id, l]));
    const paint = (id: string) => byId[id]!.paint as Record<string, unknown>;
    expect(byId[TRANSIT_TUNNEL]).toMatchObject({ 'source-layer': 'transportation', type: 'line' });
    // Never dashed, underground included; underground a little lighter.
    expect(paint(TRANSIT_TUNNEL)['line-dasharray']).toBeUndefined();
    expect(paint(TRANSIT_LINE)['line-dasharray']).toBeUndefined();
    expect(paint(TRANSIT_LINE)['line-opacity']).toBe(TRANSIT_OPACITY.line);
    expect(TRANSIT_OPACITY.line).toBeGreaterThanOrEqual(0.5);
    expect(TRANSIT_OPACITY.line).toBeLessThanOrEqual(0.6);
    expect(paint(TRANSIT_TUNNEL)['line-opacity']).toBeLessThan(TRANSIT_OPACITY.line);
    expect(paint(TRANSIT_TUNNEL)['line-opacity']).toBeGreaterThan(0.4);
    // About 3 px at zoom 12, 5 to 6 px from 16; trams a little thinner.
    const width = (z: number) => TRANSIT_WIDTHS.find(([wz]) => wz === z)!;
    expect(width(12)[1]).toBe(3);
    expect(width(16)[1]).toBeGreaterThanOrEqual(5);
    expect(width(16)[1]).toBeLessThanOrEqual(6);
    for (const [, metro, tram] of TRANSIT_WIDTHS) expect(tram).toBeLessThan(metro);
    const w = JSON.stringify(paint(TRANSIT_LINE)['line-width']);
    expect(w).toContain('"tram"');
    expect(paint(TRANSIT_TUNNEL)['line-width']).toEqual(paint(TRANSIT_LINE)['line-width']);
    // A blue-violet, light and dark.
    expect(paint(TRANSIT_LINE)['line-color']).toBe(TRANSIT_COLOR.light);
    const dark = Object.fromEntries(overlayLayers(info, overlayPlan(info, all), true).map((l) => [l.id, l]));
    expect((dark[TRANSIT_LINE]!.paint as Record<string, unknown>)['line-color']).toBe(TRANSIT_COLOR.dark);
    for (const c of [TRANSIT_COLOR.light, TRANSIT_COLOR.dark]) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
      expect(b).toBeGreaterThan(r!);
      expect(r).toBeGreaterThan(g!);
    }
    expect(JSON.stringify(byId[TRANSIT_LINE]!.filter)).toContain('"subway"');
    expect(JSON.stringify(byId[TRANSIT_LINE]!.filter)).toContain('"tram"');
    expect(byId[STATION_DOT]).toMatchObject({ 'source-layer': 'poi', minzoom: 14 });
    expect(JSON.stringify(byId[STATION_DOT]!.filter)).toContain('"tram_stop"');
    expect(byId[STATION_LABEL]).toMatchObject({ minzoom: 14 });
    expect(valid(triangulairStyle(true), [...Object.values(dark)])).toEqual([]);
  });

  it('the tracks go under the style’s names, the rest under the zones', () => {
    const info = analyzeStyle(positron);
    expect(overlayBeforeId(info, TRANSIT_LINE)).toBe('label');
    expect(overlayBeforeId(info, TRANSIT_TUNNEL)).toBe('label');
    expect(overlayBeforeId(info, POI_DOT)).toBe(OVERLAY_BEFORE);
    expect(overlayBeforeId(analyzeStyle(blankStyle(false)), TRANSIT_LINE)).toBe(OVERLAY_BEFORE);
    const own = analyzeStyle(triangulairStyle(false));
    const ownLayers = triangulairStyle(false).layers as { id: string; type: string }[];
    expect(ownLayers.find((l) => l.id === own.firstSymbolId)?.type).toBe('symbol');
  });

  it('leaves out the places that are pins too (by tile feature id), with valid filters', () => {
    expect(hideTileIds(['==', 1, 1], [])).toEqual(['==', 1, 1]);
    expect(hideTileIds(true, [5, 3, 5])).toEqual(['all', true, ['match', ['id'], [5, 3], false, true]]);
    const info = analyzeStyle(triangulairStyle(false));
    const layers = overlayLayers(info, overlayPlan(info, all), false, [1231, 452]);
    expect(valid(triangulairStyle(false), layers)).toEqual([]);
    const hiding = layers.filter((l) => JSON.stringify(l.filter).includes('["id"]')).map((l) => l.id);
    expect(hiding).toEqual([POI_DOT, POI_LABEL, STATION_DOT, STATION_LABEL]);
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
