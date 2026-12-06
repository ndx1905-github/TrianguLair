/**
 * "TrianguLair": the app's own base map style (the default of Settings › Map), light and dark.
 *
 * A soft, light, low-contrast style written for this app: warm light-grey land, light green parks
 * and woods, soft light-blue water, white minor streets with a thin light-grey casing, cream main
 * roads and soft orange motorways, building footprints barely visible at high zoom, dark-grey
 * labels on a white halo and well-spaced place names. The dark variant keeps the same structure on
 * a dark blue-grey land.
 *
 * Data: OpenFreeMap's vector tiles (OpenMapTiles schema, no key) and its glyphs (Noto Sans); no
 * sprite: the shops, places and public toilets are drawn by the app's overlay layers
 * (mapOverlays.ts), from the same tiles, as small coloured circles.
 * Attribution: © OpenFreeMap © OpenMapTiles © OpenStreetMap contributors (MapAttribution).
 */
import { OWN_STYLE_GLYPHS_URL, OWN_STYLE_TILES_URL } from '../../config';
import { DEFAULT_LABELS, nameLabel, type LabelOptions } from './latinLabels';
import type { StyleObject } from './baseMap';

export const OWN_STYLE_SOURCE = 'openmaptiles';
export const OWN_STYLE_NAME_LIGHT = 'triangulair-light';
export const OWN_STYLE_NAME_DARK = 'triangulair-dark';

const FONT = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Bold'];
const FONT_ITALIC = ['Noto Sans Italic'];

/** The palette of one theme. */
export interface StylePalette {
  land: string;
  residential: string;
  park: string;
  wood: string;
  grass: string;
  sand: string;
  cemetery: string;
  hospital: string;
  school: string;
  industrial: string;
  water: string;
  building: string;
  buildingOutline: string;
  aeroway: string;
  rail: string;
  path: string;
  minor: string;
  minorCasing: string;
  secondary: string;
  secondaryCasing: string;
  primary: string;
  primaryCasing: string;
  motorway: string;
  motorwayCasing: string;
  boundary: string;
  label: string;
  labelMinor: string;
  labelPlace: string;
  labelWater: string;
  halo: string;
}

export const LIGHT_PALETTE: StylePalette = {
  land: '#F3F1ED',
  residential: '#EFEDE8',
  park: '#D9EACB',
  wood: '#D0E4C2',
  grass: '#E0EDD5',
  sand: '#F2ECDB',
  cemetery: '#E0E8DA',
  hospital: '#F5E4E2',
  school: '#F2EDDC',
  industrial: '#ECE9E4',
  water: '#B7D6EC',
  building: '#E7E3DD',
  buildingOutline: '#DDD8D0',
  aeroway: '#E4E2E8',
  rail: '#D3CEC6',
  path: '#D6D0C6',
  minor: '#FFFFFF',
  minorCasing: '#DEDAD2',
  secondary: '#FFFFFF',
  secondaryCasing: '#D4CEC3',
  primary: '#FBE7B0',
  primaryCasing: '#E3C987',
  motorway: '#F6C48A',
  motorwayCasing: '#DDA463',
  boundary: '#C7BDD2',
  label: '#474C54',
  labelMinor: '#6A6F77',
  labelPlace: '#383D45',
  labelWater: '#5A83A5',
  halo: '#FFFFFF',
};

export const DARK_PALETTE: StylePalette = {
  land: '#1D2430',
  residential: '#202835',
  park: '#1F3328',
  wood: '#1D3126',
  grass: '#21352B',
  sand: '#2B2C2A',
  cemetery: '#21302A',
  hospital: '#33262B',
  school: '#2B2A2A',
  industrial: '#232A35',
  water: '#18324C',
  building: '#252E3B',
  buildingOutline: '#2C3644',
  aeroway: '#2A3140',
  rail: '#3A4452',
  path: '#3A4553',
  minor: '#333E4D',
  minorCasing: '#28313E',
  secondary: '#3B4757',
  secondaryCasing: '#2C3644',
  primary: '#5B5338',
  primaryCasing: '#4A432D',
  motorway: '#6B4E31',
  motorwayCasing: '#573F25',
  boundary: '#5A5168',
  label: '#D5DBE3',
  labelMinor: '#A9B2BE',
  labelPlace: '#E2E7EE',
  labelWater: '#7EA4C6',
  halo: '#1D2430',
};

type Expr = unknown[];
type Layer = Record<string, unknown>;

const cls = (...values: string[]): Expr => ['match', ['get', 'class'], values, true, false];
/** Line width (px) by zoom, smooth at high zoom. */
const width = (...stops: number[]): Expr => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const notTunnel: Expr = ['!=', ['get', 'brunnel'], 'tunnel'];
const tunnelOpacity: Expr = ['case', ['==', ['get', 'brunnel'], 'tunnel'], 0.55, 1];

function fill(id: string, sourceLayer: string, color: string, filter?: Expr, extra: Layer = {}): Layer {
  return {
    id,
    type: 'fill',
    source: OWN_STYLE_SOURCE,
    'source-layer': sourceLayer,
    ...(filter ? { filter } : {}),
    paint: { 'fill-color': color, 'fill-antialias': true },
    ...extra,
  };
}

/** Road classes, drawn from the smallest to the largest (casing layers first). */
interface RoadClass {
  id: string;
  classes: string[];
  minzoom: number;
  width: number[];
  casing: number[];
  color: (p: StylePalette) => string;
  casingColor: (p: StylePalette) => string;
}

const ROADS: RoadClass[] = [
  {
    id: 'service',
    classes: ['service', 'track'],
    minzoom: 14,
    width: [14, 0.6, 16, 2.4, 18, 7, 20, 16],
    casing: [14, 1, 16, 3.4, 18, 8.5, 20, 18],
    color: (p) => p.minor,
    casingColor: (p) => p.minorCasing,
  },
  {
    id: 'minor',
    classes: ['minor'],
    minzoom: 12,
    width: [12, 0.4, 14, 1.8, 16, 4.6, 18, 12, 20, 28],
    casing: [12, 0.8, 14, 2.6, 16, 5.8, 18, 13.6, 20, 30],
    color: (p) => p.minor,
    casingColor: (p) => p.minorCasing,
  },
  {
    id: 'secondary',
    classes: ['secondary', 'tertiary'],
    minzoom: 9,
    width: [9, 0.4, 12, 1.2, 14, 3.4, 16, 7, 18, 16, 20, 34],
    casing: [9, 0.8, 12, 1.9, 14, 4.4, 16, 8.4, 18, 18, 20, 36],
    color: (p) => p.secondary,
    casingColor: (p) => p.secondaryCasing,
  },
  {
    id: 'primary',
    classes: ['primary', 'trunk'],
    minzoom: 6,
    width: [6, 0.4, 10, 1.3, 14, 4.4, 16, 8.5, 18, 19, 20, 38],
    casing: [6, 0.8, 10, 2, 14, 5.6, 16, 10, 18, 21, 20, 40],
    color: (p) => p.primary,
    casingColor: (p) => p.primaryCasing,
  },
  {
    id: 'motorway',
    classes: ['motorway'],
    minzoom: 5,
    width: [5, 0.5, 10, 1.6, 14, 5, 16, 9, 18, 20, 20, 40],
    casing: [5, 0.9, 10, 2.4, 14, 6.4, 16, 10.6, 18, 22, 20, 42],
    color: (p) => p.motorway,
    casingColor: (p) => p.motorwayCasing,
  },
];

function roadLayers(p: StylePalette): Layer[] {
  const casings = ROADS.map((r) => ({
    id: `road-${r.id}-casing`,
    type: 'line',
    source: OWN_STYLE_SOURCE,
    'source-layer': 'transportation',
    minzoom: r.minzoom,
    filter: cls(...r.classes),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': r.casingColor(p), 'line-width': width(...r.casing), 'line-opacity': tunnelOpacity },
  }));
  const fills = ROADS.map((r) => ({
    id: `road-${r.id}`,
    type: 'line',
    source: OWN_STYLE_SOURCE,
    'source-layer': 'transportation',
    minzoom: r.minzoom,
    filter: cls(...r.classes),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': r.color(p), 'line-width': width(...r.width), 'line-opacity': tunnelOpacity },
  }));
  return [
    {
      id: 'road-path',
      type: 'line',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'transportation',
      minzoom: 15,
      filter: cls('path'),
      layout: { 'line-join': 'round' },
      paint: { 'line-color': p.path, 'line-width': width(15, 0.8, 18, 2), 'line-dasharray': [2, 1.5] },
    },
    ...casings,
    ...fills,
    {
      id: 'rail',
      type: 'line',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['all', cls('rail', 'transit'), notTunnel],
      paint: { 'line-color': p.rail, 'line-width': width(11, 0.6, 16, 1.6, 20, 3) },
    },
  ];
}

/**
 * The app's own style for one theme (a style object: nothing to download but tiles and glyphs).
 * Its names follow the app's language, else the Latin alphabet (latinLabels.ts).
 */
export function triangulairStyle(
  dark: boolean,
  urls = { tiles: OWN_STYLE_TILES_URL, glyphs: OWN_STYLE_GLYPHS_URL },
  labels: LabelOptions = DEFAULT_LABELS,
): StyleObject {
  const p = dark ? DARK_PALETTE : LIGHT_PALETTE;
  const NAME = nameLabel(labels);
  const layers: Layer[] = [
    { id: 'background', type: 'background', paint: { 'background-color': p.land } },
    fill('landuse-residential', 'landuse', p.residential, cls('residential', 'suburb', 'neighbourhood'), { minzoom: 10 }),
    fill('landuse-industrial', 'landuse', p.industrial, cls('industrial', 'commercial', 'retail', 'railway'), { minzoom: 12 }),
    fill('landuse-school', 'landuse', p.school, cls('school', 'college', 'university', 'kindergarten'), { minzoom: 13 }),
    fill('landuse-hospital', 'landuse', p.hospital, cls('hospital'), { minzoom: 13 }),
    fill('landuse-cemetery', 'landuse', p.cemetery, cls('cemetery'), { minzoom: 13 }),
    fill('landcover-wood', 'landcover', p.wood, cls('wood', 'forest')),
    fill('landcover-grass', 'landcover', p.grass, cls('grass', 'farmland', 'wetland')),
    fill('landcover-sand', 'landcover', p.sand, cls('sand')),
    fill('park', 'park', p.park, undefined, { minzoom: 8 }),
    fill('landuse-pitch', 'landuse', p.grass, cls('pitch', 'stadium', 'playground'), { minzoom: 14 }),
    {
      id: 'waterway-river',
      type: 'line',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'waterway',
      minzoom: 8,
      filter: ['all', notTunnel, cls('river', 'canal')],
      paint: { 'line-color': p.water, 'line-width': width(8, 0.6, 14, 2.4, 18, 10) },
    },
    {
      id: 'waterway-stream',
      type: 'line',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'waterway',
      minzoom: 12,
      filter: ['all', notTunnel, ['!', cls('river', 'canal')]],
      paint: { 'line-color': p.water, 'line-width': width(12, 0.4, 18, 2.5) },
    },
    fill('water', 'water', p.water, ['!=', ['get', 'brunnel'], 'tunnel']),
    {
      id: 'aeroway',
      type: 'line',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'aeroway',
      minzoom: 11,
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': p.aeroway, 'line-width': width(11, 1, 14, 6, 18, 40) },
    },
    // Footprints barely visible, from street level.
    {
      ...fill('building', 'building', p.building, undefined, { minzoom: 14.5 }),
      paint: {
        'fill-color': p.building,
        'fill-outline-color': p.buildingOutline,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 16, 0.7],
      },
    },
    ...roadLayers(p),
    {
      id: 'boundary-country',
      type: 'line',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'boundary',
      filter: ['all', ['<=', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-color': p.boundary, 'line-width': width(3, 0.6, 10, 1.6), 'line-dasharray': [3, 2] },
    },
    {
      id: 'boundary-region',
      type: 'line',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'boundary',
      minzoom: 5,
      filter: ['all', ['>', ['get', 'admin_level'], 2], ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-color': p.boundary, 'line-width': width(5, 0.4, 10, 1), 'line-dasharray': [2, 2], 'line-opacity': 0.7 },
    },
    // Labels.
    ...(['point', 'line'] as const).map((placement) => ({
      id: `water-name-${placement}`,
      type: 'symbol',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'water_name',
      minzoom: 10,
      filter: ['==', ['geometry-type'], placement === 'line' ? 'LineString' : 'Point'],
      layout: {
        'text-field': NAME,
        'text-font': FONT_ITALIC,
        'text-size': ['interpolate', ['linear'], ['zoom'], 10, 11, 16, 13],
        'symbol-placement': placement,
        'text-max-width': 6,
      },
      paint: { 'text-color': p.labelWater, 'text-halo-color': p.halo, 'text-halo-width': 1.2 },
    })),
    {
      id: 'road-name',
      type: 'symbol',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'transportation_name',
      minzoom: 13,
      filter: cls('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'),
      layout: {
        'text-field': NAME,
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 16, 11.5, 18, 13.5],
        'symbol-placement': 'line',
        'text-padding': 4,
        'symbol-spacing': 320,
      },
      paint: { 'text-color': p.labelMinor, 'text-halo-color': p.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'housenumber',
      type: 'symbol',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'housenumber',
      minzoom: 17.5,
      layout: { 'text-field': ['get', 'housenumber'], 'text-font': FONT, 'text-size': 10, 'text-padding': 6 },
      paint: { 'text-color': p.labelMinor, 'text-opacity': 0.7, 'text-halo-color': p.halo, 'text-halo-width': 1 },
    },
    {
      id: 'place-minor',
      type: 'symbol',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'place',
      minzoom: 12,
      filter: cls('suburb', 'quarter', 'neighbourhood', 'hamlet', 'isolated_dwelling'),
      layout: {
        'text-field': NAME,
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 12, 11, 16, 13],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
        'text-max-width': 8,
        'text-padding': 12,
      },
      paint: { 'text-color': p.labelMinor, 'text-halo-color': p.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'place-village',
      type: 'symbol',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'place',
      minzoom: 9,
      filter: cls('village', 'town'),
      layout: {
        'text-field': NAME,
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 14, 15],
        'text-max-width': 8,
        'text-padding': 10,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': p.label, 'text-halo-color': p.halo, 'text-halo-width': 1.5 },
    },
    {
      id: 'place-city',
      type: 'symbol',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'place',
      minzoom: 4,
      maxzoom: 15,
      filter: cls('city'),
      layout: {
        'text-field': NAME,
        'text-font': FONT_BOLD,
        'text-size': ['interpolate', ['linear'], ['zoom'], 4, 11, 8, 15, 12, 19],
        'text-max-width': 8,
        'text-padding': 14,
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': p.labelPlace, 'text-halo-color': p.halo, 'text-halo-width': 1.6 },
    },
    {
      id: 'place-country',
      type: 'symbol',
      source: OWN_STYLE_SOURCE,
      'source-layer': 'place',
      maxzoom: 8,
      filter: cls('country'),
      layout: { 'text-field': NAME, 'text-font': FONT_BOLD, 'text-size': ['interpolate', ['linear'], ['zoom'], 2, 11, 6, 16], 'text-max-width': 7 },
      paint: { 'text-color': p.labelPlace, 'text-halo-color': p.halo, 'text-halo-width': 1.6 },
    },
  ];
  return {
    version: 8,
    name: dark ? OWN_STYLE_NAME_DARK : OWN_STYLE_NAME_LIGHT,
    sources: { [OWN_STYLE_SOURCE]: { type: 'vector', url: urls.tiles } },
    glyphs: urls.glyphs,
    layers,
  };
}

export function isOwnStyleName(name: unknown): boolean {
  return name === OWN_STYLE_NAME_LIGHT || name === OWN_STYLE_NAME_DARK;
}
