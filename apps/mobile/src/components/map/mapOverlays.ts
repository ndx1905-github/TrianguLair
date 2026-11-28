/**
 * What the app draws over the base map, whatever style answers (Settings › Map):
 *
 * - shops and places: one discreet layer from the tiles' `poi` layer (OpenMapTiles schema: class,
 *   subclass, name, rank), only when the style shows no places of its own (Positron and its dark
 *   variant draw none; Liberty, Bright and Jawg do). Dots from zoom 16 (the most important first,
 *   by `rank`), names from zoom 17 with symbol collision. Muted grey on the third-party styles,
 *   coloured by category on the app's own style. Never pressable.
 * - public toilets (amenity=toilets): a small "WC" badge from zoom 16. The OpenMapTiles tiles
 *   carry them (`poi` class and subclass "toilets": not grouped into a broader class); for a
 *   style in another schema (Jawg), they come from Overpass (toiletsOverpass.ts) into a GeoJSON
 *   source of the app.
 *
 * Pure: the layers are plain MapLibre style layers, added by Map.web.tsx (addLayer) and
 * Map.native.tsx (<Layer>) under the app's zones and pins.
 */
import { isOwnStyleName } from './triangulairStyle';

/** The GeoJSON source of the toilets fetched from Overpass. */
export const TOILETS_SOURCE = 'tl-toilets';
/** Our layers go under this one (the first of the zones' layers, zones/shapes.ts). */
export const OVERLAY_BEFORE = 'tl-fill';

export const POI_DOT = 'tl-poi-dot';
export const POI_CENTER = 'tl-poi-center';
export const POI_LABEL = 'tl-poi-label';
export const WC_BADGE = 'tl-wc';
export const WC_LABEL = 'tl-wc-label';
export const OVERLAY_LAYER_IDS = [POI_DOT, POI_CENTER, POI_LABEL, WC_BADGE, WC_LABEL] as const;

export const POI_MIN_ZOOM = 16;
export const POI_LABEL_MIN_ZOOM = 17;
export const WC_MIN_ZOOM = 16;

/** OpenMapTiles source layers that tell its schema apart (Jawg uses road, poi_label…). */
const OMT_LAYERS = new Set(['transportation', 'transportation_name', 'water_name', 'aerodrome_label', 'mountain_peak', 'housenumber', 'poi', 'park']);
/** Source layers of places in the common schemas: a style using one already shows places. */
const POI_LAYERS = new Set(['poi', 'poi_label']);

/** Categories of the OpenMapTiles `poi` classes shown (commerce, food, culture first). */
export const POI_CATEGORIES = {
  food: ['restaurant', 'fast_food', 'cafe', 'bar', 'beer', 'ice_cream', 'bakery'],
  shopping: ['shop', 'grocery', 'clothing_store', 'alcohol_shop', 'butcher', 'florist', 'jewelry', 'mobile_phone', 'shoes'],
  culture: ['museum', 'art_gallery', 'theatre', 'cinema', 'library', 'music', 'attraction', 'castle', 'monument'],
  health: ['pharmacy', 'hospital', 'doctors', 'dentist'],
  nature: ['park', 'garden', 'zoo'],
  transport: ['railway'],
} as const;
export type PoiCategory = keyof typeof POI_CATEGORIES;

/** Third-party styles: only the commerce, food and culture classes. */
const MUTED_CATEGORIES: PoiCategory[] = ['food', 'shopping', 'culture'];
const ALL_CATEGORIES = Object.keys(POI_CATEGORIES) as PoiCategory[];

export const CATEGORY_COLORS: Record<PoiCategory, string> = {
  food: '#E4843F',
  shopping: '#D9A81E',
  culture: '#B263A6',
  health: '#D4544E',
  nature: '#57A05A',
  transport: '#4B84C2',
};

const WC_COLOR = { light: '#5F80A4', dark: '#557396' };

/** What a loaded style offers to draw on. */
export interface StyleInfo {
  /** Id of the vector source in the OpenMapTiles schema, if any. */
  omtSource: string | null;
  /** The style draws places of its own. */
  hasPoiLayer: boolean;
  /** A font the style's glyphs serve (from one of its symbol layers). */
  textFont: string[] | null;
  /** The style has glyphs (needed for any text). */
  glyphs: boolean;
  /** The app's own style: places coloured by category. */
  own: boolean;
}

interface StyleLike {
  name?: unknown;
  glyphs?: unknown;
  sources?: Record<string, unknown>;
  layers?: unknown[];
}

const isOurs = (id: unknown) => typeof id === 'string' && id.startsWith('tl-');

export function analyzeStyle(style: StyleLike | null | undefined): StyleInfo {
  const sources = (style?.sources ?? {}) as Record<string, { type?: string }>;
  const layers = (style?.layers ?? []) as { id?: string; type?: string; source?: string; 'source-layer'?: string; layout?: Record<string, unknown> }[];
  let omtSource: string | null = null;
  let hasPoiLayer = false;
  let textFont: string[] | null = null;
  for (const l of layers) {
    if (isOurs(l.id)) continue;
    const sl = l['source-layer'];
    if (sl && l.source && sources[l.source]?.type === 'vector' && OMT_LAYERS.has(sl)) omtSource ??= l.source;
    if (sl && POI_LAYERS.has(sl) && l.layout?.visibility !== 'none') hasPoiLayer = true;
    const font = l.type === 'symbol' ? l.layout?.['text-font'] : undefined;
    if (!textFont && Array.isArray(font) && font.length > 0 && font.every((f) => typeof f === 'string')) textFont = font as string[];
  }
  return { omtSource, hasPoiLayer, textFont, glyphs: typeof style?.glyphs === 'string' && style.glyphs.length > 0, own: isOwnStyleName(style?.name) };
}

/** The settings that apply (BaseMapOverlays). */
export interface OverlaySettings {
  pois: boolean;
  toilets: boolean;
}

export interface OverlayPlan {
  pois: boolean;
  /** Where the toilets come from, or null for none. */
  toilets: 'tiles' | 'overpass' | null;
}

export function overlayPlan(info: StyleInfo, s: OverlaySettings): OverlayPlan {
  const hasBaseMap = !!info.omtSource || info.glyphs;
  return {
    pois: s.pois && !!info.omtSource && !info.hasPoiLayer,
    toilets: !s.toilets || !hasBaseMap ? null : info.omtSource ? 'tiles' : 'overpass',
  };
}

type Layer = Record<string, unknown> & { id: string; type: string };

function classIn(categories: PoiCategory[]): unknown[] {
  return ['match', ['get', 'class'], categories.flatMap((c) => [...POI_CATEGORIES[c]]), true, false];
}

/** Rank 1 is the most important place of its area: few at zoom 16, more from 17, all from 18. */
const RANK: unknown[] = ['coalesce', ['get', 'rank'], 99];
const rankOpacity = (on: number): unknown[] => [
  'step',
  ['zoom'],
  ['case', ['<=', RANK, 3], on, 0],
  17,
  ['case', ['<=', RANK, 8], on, 0],
  18,
  on,
];

function categoryColor(): unknown[] {
  const m: unknown[] = ['match', ['get', 'class']];
  for (const c of ALL_CATEGORIES) m.push([...POI_CATEGORIES[c]], CATEGORY_COLORS[c]);
  m.push('#8A8F96');
  return m;
}

/** The overlay layers for a plan, in drawing order (all to be placed under OVERLAY_BEFORE). */
export function overlayLayers(info: StyleInfo, plan: OverlayPlan, dark: boolean): Layer[] {
  const out: Layer[] = [];
  const font = info.textFont ?? ['Noto Sans Regular'];
  const canText = info.glyphs;
  if (plan.pois && info.omtSource) {
    const own = info.own;
    const categories = own ? ALL_CATEGORIES : MUTED_CATEGORIES;
    const src = { source: info.omtSource, 'source-layer': 'poi' };
    const filter = classIn(categories);
    out.push({
      id: POI_DOT,
      type: 'circle',
      ...src,
      minzoom: POI_MIN_ZOOM,
      filter,
      paint: own
        ? {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 16, 4, 18, 5.5],
            'circle-color': categoryColor(),
            'circle-opacity': rankOpacity(0.95),
            'circle-stroke-color': dark ? '#1D2430' : '#FFFFFF',
            'circle-stroke-width': 1,
            'circle-stroke-opacity': rankOpacity(0.9),
          }
        : {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 16, 2.2, 18, 3.2],
            'circle-color': dark ? '#7B8594' : '#A3A7AD',
            'circle-opacity': rankOpacity(0.8),
          },
    });
    if (own) {
      out.push({
        id: POI_CENTER,
        type: 'circle',
        ...src,
        minzoom: POI_MIN_ZOOM,
        filter,
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 16, 1.3, 18, 1.8], 'circle-color': '#FFFFFF', 'circle-opacity': rankOpacity(1) },
      });
    }
    if (canText) {
      out.push({
        id: POI_LABEL,
        type: 'symbol',
        ...src,
        minzoom: POI_LABEL_MIN_ZOOM,
        filter: ['all', filter, ['has', 'name'], ['<=', RANK, 8]],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': font,
          'text-size': ['interpolate', ['linear'], ['zoom'], 17, 10, 19, 11.5],
          'text-anchor': 'top',
          'text-offset': [0, 0.6],
          'text-max-width': 7,
          'text-padding': 3,
          'symbol-sort-key': RANK,
        },
        paint: own
          ? { 'text-color': dark ? '#B5BDC8' : '#5E636B', 'text-halo-color': dark ? '#1D2430' : '#FFFFFF', 'text-halo-width': 1.3 }
          : { 'text-color': dark ? '#8790A0' : '#9A9EA5', 'text-halo-color': dark ? '#1D232B' : '#FFFFFF', 'text-halo-width': 1.2 },
      });
    }
  }
  if (plan.toilets) {
    const src =
      plan.toilets === 'tiles' && info.omtSource
        ? { source: info.omtSource, 'source-layer': 'poi', filter: ['==', ['get', 'class'], 'toilets'] }
        : { source: TOILETS_SOURCE };
    out.push({
      id: WC_BADGE,
      type: 'circle',
      ...src,
      minzoom: WC_MIN_ZOOM,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 16, 6.5, 18, 8],
        'circle-color': dark ? WC_COLOR.dark : WC_COLOR.light,
        'circle-opacity': 0.85,
        'circle-stroke-color': dark ? '#1D2430' : '#FFFFFF',
        'circle-stroke-width': 1,
      },
    });
    if (canText) {
      out.push({
        id: WC_LABEL,
        type: 'symbol',
        ...src,
        minzoom: WC_MIN_ZOOM,
        layout: {
          'text-field': 'WC',
          'text-font': font,
          'text-size': ['interpolate', ['linear'], ['zoom'], 16, 7, 18, 8.5],
          // Always shown when on (the style's own labels may hide the place otherwise).
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#FFFFFF' },
      });
    }
  }
  return out;
}
