/**
 * What the app draws over the base map, whatever style answers (Settings › Map):
 *
 * - shops and places, from the tiles' `poi` layer (OpenMapTiles schema: class, subclass, name,
 *   rank), only when the style shows no places of its own (Positron and its dark variant draw none;
 *   Liberty and Bright do): a small circle (about 13 px) with a tiny white category glyph
 *   (poiGlyphs.ts) from zoom 15, the most important first (by `rank`: a few at 15, more at 16, all
 *   from 17), and their names from zoom 16 in a small grey font on a halo. The names take part in
 *   symbol collision (small text, little padding, optional: a name that does not fit leaves its
 *   circle alone), so most of them show on a commercial street. Coloured by category on the app's
 *   own style, muted grey on the third-party styles. A tap on one offers to add it (basePoi.ts).
 * - public toilets (amenity=toilets): a small "WC" badge from zoom 16;
 * - public drinking water (amenity=drinking_water): a small water-drop badge from zoom 16;
 *   both from the OpenMapTiles tiles (`poi` class and subclass "toilets", "drinking_water"); for a
 *   style in another schema (a custom style), from Overpass (amenitiesOverpass.ts) into a GeoJSON
 *   source of the app;
 * - metro and tram lines (off by default): the `transportation` tracks of class rail or transit
 *   whose subclass is subway, light_rail, tram, monorail or funicular, as a solid semi-transparent
 *   blue-violet line that reads as a metro (about 3 px at zoom 12 to 5.5 px at 16; trams a little
 *   thinner; a little lighter where underground, `brunnel` = tunnel, never dashed), and the
 *   stations of the `poi` layer (class railway) as a small ring with their name from zoom 14.
 *
 * Pure: the layers are plain MapLibre style layers, added by Map.web.tsx (addLayer) and
 * Map.native.tsx (<Layer>) under the app's zones and pins (the tracks under the style's names:
 * overlayBeforeId).
 */
import { GLYPH_PIXEL_RATIO, glyphImageId, type GlyphName } from './poiGlyphs';
import { DEFAULT_LABELS, nameLabel, type LabelOptions } from './latinLabels';
import { isOwnStyleName } from './triangulairStyle';

/** The GeoJSON source of the toilets and drinking water fetched from Overpass. */
export const AMENITIES_SOURCE = 'tl-amenities';
/** Our layers go under this one (the first of the zones' layers above their fill, zones/shapes.ts). */
export const OVERLAY_BEFORE = 'tl-blur-outer';

export const TRANSIT_LINE = 'tl-transit-line';
export const TRANSIT_TUNNEL = 'tl-transit-tunnel';
export const POI_DOT = 'tl-poi-dot';
export const POI_LABEL = 'tl-poi-label';
export const WATER_BADGE = 'tl-water';
export const WATER_ICON = 'tl-water-icon';
export const WC_BADGE = 'tl-wc';
export const WC_LABEL = 'tl-wc-label';
export const STATION_DOT = 'tl-station';
export const STATION_LABEL = 'tl-station-label';
export const OVERLAY_LAYER_IDS = [
  TRANSIT_TUNNEL,
  TRANSIT_LINE,
  POI_DOT,
  POI_LABEL,
  WATER_BADGE,
  WATER_ICON,
  WC_BADGE,
  WC_LABEL,
  STATION_DOT,
  STATION_LABEL,
] as const;
/** Our layers a tap on a place of the base map can hit (basePoi.ts), every icon we draw. */
export const POI_TAP_LAYERS = [POI_DOT, POI_LABEL, STATION_DOT, WC_BADGE, WC_LABEL, WATER_BADGE, WATER_ICON] as const;

export const POI_MIN_ZOOM = 15;
export const POI_LABEL_MIN_ZOOM = 16;
export const WC_MIN_ZOOM = 16;
export const WATER_MIN_ZOOM = 16;
export const TRANSIT_MIN_ZOOM = 11;
export const STATION_MIN_ZOOM = 14;

/** OpenMapTiles source layers that tell its schema apart. */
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

/** The glyph of each category, and of a few classes of their own (cafés, bars). */
const CATEGORY_GLYPH: Record<PoiCategory, GlyphName> = {
  food: 'food',
  shopping: 'shop',
  culture: 'culture',
  health: 'health',
  nature: 'nature',
  transport: 'rail',
};
const CLASS_GLYPH: Record<string, GlyphName> = { cafe: 'cafe', ice_cream: 'cafe', bar: 'bar', beer: 'bar', bakery: 'shop' };

/** Station subclasses of the `poi` layer (class railway). */
export const STATION_SUBCLASSES = ['station', 'halt', 'subway', 'tram_stop', 'light_rail', 'monorail'] as const;
/** Track subclasses of the `transportation` layer drawn by "metro and tram lines". */
export const TRANSIT_SUBCLASSES = ['subway', 'light_rail', 'tram', 'monorail', 'funicular'] as const;

const WC_COLOR = { light: '#5F80A4', dark: '#557396' };
const WATER_COLOR = { light: '#3E92CC', dark: '#3A7FB0' };
/** A muted blue-violet (between the tag palette's indigo and violet), lighter on the dark map. */
export const TRANSIT_COLOR = { light: '#5B54B8', dark: '#9C95E6' };
/** Semi-transparent, so streets and names show through; underground a little lighter. */
export const TRANSIT_OPACITY = { line: 0.6, tunnel: 0.48 };
/** Line width (px) by zoom: metro, and the thinner trams (tram, light rail, funicular). */
export const TRANSIT_WIDTHS: [zoom: number, metro: number, tram: number][] = [
  [11, 2, 1.4],
  [12, 3, 2.2],
  [14, 4, 3],
  [16, 5.5, 4],
  [18, 6.5, 4.8],
];
const THIN_TRANSIT = ['tram', 'light_rail', 'funicular'];

function transitWidth(): unknown[] {
  const e: unknown[] = ['interpolate', ['linear'], ['zoom']];
  for (const [z, metro, tram] of TRANSIT_WIDTHS) e.push(z, ['match', ['get', 'subclass'], THIN_TRANSIT, tram, metro]);
  return e;
}
/** The stations' rings and names: the lines' hue, a little stronger for the text. */
const STATION_COLOR = { light: '#4F49A3', dark: '#ABA5EE' };

/** What a loaded style offers to draw on. */
export interface StyleInfo {
  /** Id of the vector source in the OpenMapTiles schema, if any. */
  omtSource: string | null;
  /** The style draws places of its own. */
  hasPoiLayer: boolean;
  /** Ids of the style's own layers of places (a tap on one of them offers to add the place). */
  poiLayerIds: string[];
  /** A font the style's glyphs serve (from one of its symbol layers). */
  textFont: string[] | null;
  /** The style has glyphs (needed for any text). */
  glyphs: boolean;
  /** The app's own style: places coloured by category. */
  own: boolean;
  /** The style's first symbol layer (its names): the transit lines go under it. */
  firstSymbolId: string | null;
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
  const poiLayerIds: string[] = [];
  let textFont: string[] | null = null;
  let firstSymbolId: string | null = null;
  for (const l of layers) {
    if (isOurs(l.id)) continue;
    if (l.type === 'symbol' && typeof l.id === 'string') firstSymbolId ??= l.id;
    const sl = l['source-layer'];
    if (sl && l.source && sources[l.source]?.type === 'vector' && OMT_LAYERS.has(sl)) omtSource ??= l.source;
    if (sl && POI_LAYERS.has(sl) && l.layout?.visibility !== 'none') {
      hasPoiLayer = true;
      if (typeof l.id === 'string') poiLayerIds.push(l.id);
    }
    const font = l.type === 'symbol' ? l.layout?.['text-font'] : undefined;
    if (!textFont && Array.isArray(font) && font.length > 0 && font.every((f) => typeof f === 'string')) textFont = font as string[];
  }
  return {
    omtSource,
    hasPoiLayer,
    poiLayerIds,
    textFont,
    glyphs: typeof style?.glyphs === 'string' && style.glyphs.length > 0,
    own: isOwnStyleName(style?.name),
    firstSymbolId,
  };
}

/** Transit layers, drawn under the style's names (streets, places) so these stay readable. */
const UNDER_NAMES: readonly string[] = [TRANSIT_TUNNEL, TRANSIT_LINE];

/** The layer an overlay layer is added under: the style's names for the tracks, else the zones. */
export function overlayBeforeId(info: StyleInfo, layerId: string): string {
  return UNDER_NAMES.includes(layerId) && info.firstSymbolId ? info.firstSymbolId : OVERLAY_BEFORE;
}

/** The settings that apply (BaseMapOverlays). */
export interface OverlaySettings {
  pois: boolean;
  toilets: boolean;
  water: boolean;
  transit: boolean;
}

export type AmenitySource = 'tiles' | 'overpass' | null;

export interface OverlayPlan {
  pois: boolean;
  /** Where the toilets come from, or null for none. */
  toilets: AmenitySource;
  /** Where the drinking water comes from, or null for none. */
  water: AmenitySource;
  /** Metro and tram tracks (from the tiles only). */
  transitLines: boolean;
  /** Their stations (only when the style shows no places of its own). */
  stations: boolean;
}

export function overlayPlan(info: StyleInfo, s: OverlaySettings): OverlayPlan {
  const hasBaseMap = !!info.omtSource || info.glyphs;
  const amenity = (on: boolean): AmenitySource => (!on || !hasBaseMap ? null : info.omtSource ? 'tiles' : 'overpass');
  return {
    pois: s.pois && !!info.omtSource && !info.hasPoiLayer,
    toilets: amenity(s.toilets),
    water: amenity(s.water),
    transitLines: s.transit && !!info.omtSource,
    stations: s.transit && !!info.omtSource && !info.hasPoiLayer,
  };
}

/** Whether the Overpass amenities (toilets, drinking water) are needed for a plan. */
export function needsOverpassAmenities(plan: OverlayPlan | null): boolean {
  return !!plan && (plan.toilets === 'overpass' || plan.water === 'overpass');
}

type Layer = Record<string, unknown> & { id: string; type: string };

/** The categories drawn: stations are drawn by their own layers when the transit lines are on. */
export function poiCategories(own: boolean, transit: boolean): PoiCategory[] {
  return (own ? ALL_CATEGORIES : MUTED_CATEGORIES).filter((c) => !(transit && c === 'transport'));
}

function classIn(categories: PoiCategory[]): unknown[] {
  return ['match', ['get', 'class'], categories.flatMap((c) => [...POI_CATEGORIES[c]]), true, false];
}

/** Matches a `poi` feature of a class or subclass (the schema puts some under either). */
const classOrSubclass = (v: string): unknown[] => ['any', ['==', ['get', 'class'], v], ['==', ['get', 'subclass'], v]];

/** Rank 1 is the most important place of its area: a few at zoom 15, more at 16, all from 17. */
export const RANK_AT_ZOOM: [number, number][] = [
  [15, 4],
  [16, 14],
];
const RANK: unknown[] = ['coalesce', ['get', 'rank'], 99];
const rankOpacity = (on: number): unknown[] => [
  'step',
  ['zoom'],
  ['case', ['<=', RANK, RANK_AT_ZOOM[0]![1]], on, 0],
  RANK_AT_ZOOM[1]![0],
  ['case', ['<=', RANK, RANK_AT_ZOOM[1]![1]], on, 0],
  17,
  on,
];

/** Is a place of this rank drawn at this zoom (the taps ignore the hidden ones)? */
export function poiShownAt(rank: unknown, zoom: number): boolean {
  if (zoom < POI_MIN_ZOOM) return false;
  if (zoom >= 17) return true;
  const r = typeof rank === 'number' ? rank : 99;
  return zoom >= RANK_AT_ZOOM[1]![0] ? r <= RANK_AT_ZOOM[1]![1] : r <= RANK_AT_ZOOM[0]![1];
}

function categoryColor(categories: PoiCategory[]): unknown[] {
  const m: unknown[] = ['match', ['get', 'class']];
  for (const c of categories) m.push([...POI_CATEGORIES[c]], CATEGORY_COLORS[c]);
  m.push('#8A8F96');
  return m;
}

function categoryGlyph(categories: PoiCategory[]): unknown[] {
  const m: unknown[] = ['match', ['get', 'class']];
  for (const [cls, g] of Object.entries(CLASS_GLYPH)) m.push(cls, glyphImageId(g));
  for (const c of categories) {
    const classes = POI_CATEGORIES[c].filter((cls) => !(cls in CLASS_GLYPH));
    if (classes.length) m.push(classes, glyphImageId(CATEGORY_GLYPH[c]));
  }
  m.push(glyphImageId('shop'));
  return m;
}

/** Our layers of places that leave out the duplicates of the pins (poiDuplicates.ts). */
export const DEDUPED_LAYERS = [POI_DOT, POI_LABEL, STATION_DOT, STATION_LABEL] as const;

/** A filter that also leaves out the features of these ids (none: the filter as is). */
export function hideTileIds(filter: unknown, ids: readonly number[]): unknown {
  const unique = [...new Set(ids)].filter((n) => Number.isSafeInteger(n));
  if (!unique.length) return filter;
  return ['all', filter, ['match', ['id'], unique, false, true]];
}

/**
 * The overlay layers for a plan, in drawing order (all to be placed under OVERLAY_BEFORE); the
 * places of `hidden` (tile feature ids) are left out. Names follow `labels` (latinLabels.ts).
 */
export function overlayLayers(
  info: StyleInfo,
  plan: OverlayPlan,
  dark: boolean,
  hidden: readonly number[] = [],
  labels: LabelOptions = DEFAULT_LABELS,
): Layer[] {
  const out: Layer[] = [];
  const name: unknown[] = ['coalesce', nameLabel(labels), ''];
  const font = info.textFont ?? ['Noto Sans Regular'];
  const canText = info.glyphs;
  const halo = dark ? '#1D2430' : '#FFFFFF';
  const omt = info.omtSource;
  if (plan.transitLines && omt) {
    const src = { source: omt, 'source-layer': 'transportation', minzoom: TRANSIT_MIN_ZOOM };
    const tracks: unknown[] = ['all', ['match', ['get', 'class'], ['rail', 'transit'], true, false], ['match', ['get', 'subclass'], [...TRANSIT_SUBCLASSES], true, false]];
    const tunnel: unknown[] = ['==', ['get', 'brunnel'], 'tunnel'];
    const paint = (opacity: number) => ({
      'line-color': dark ? TRANSIT_COLOR.dark : TRANSIT_COLOR.light,
      'line-width': transitWidth(),
      'line-opacity': opacity,
    });
    // Solid both: the underground stretches only a little lighter.
    out.push({ id: TRANSIT_TUNNEL, type: 'line', ...src, filter: ['all', tracks, tunnel], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: paint(TRANSIT_OPACITY.tunnel) });
    out.push({ id: TRANSIT_LINE, type: 'line', ...src, filter: ['all', tracks, ['!', tunnel]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: paint(TRANSIT_OPACITY.line) });
  }
  if (plan.pois && omt) {
    const own = info.own;
    const categories = poiCategories(own, plan.transitLines);
    const src = { source: omt, 'source-layer': 'poi' };
    const filter = classIn(categories);
    out.push({
      id: POI_DOT,
      type: 'circle',
      ...src,
      minzoom: POI_MIN_ZOOM,
      filter,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 6, 18, 7],
        'circle-color': own ? categoryColor(categories) : dark ? '#6F7987' : '#A3A7AD',
        'circle-opacity': rankOpacity(own ? 0.95 : 0.85),
        'circle-stroke-color': halo,
        'circle-stroke-width': 1,
        'circle-stroke-opacity': rankOpacity(0.9),
      },
    });
    out.push({
      id: POI_LABEL,
      type: 'symbol',
      ...src,
      minzoom: POI_MIN_ZOOM,
      filter,
      layout: {
        'icon-image': categoryGlyph(categories),
        'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.9, 18, 1.05],
        // The glyph always sits in its circle; only the names collide.
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        ...(canText
          ? {
              'text-field': ['step', ['zoom'], '', POI_LABEL_MIN_ZOOM, name],
              'text-font': font,
              'text-size': ['interpolate', ['linear'], ['zoom'], 16, 9.5, 18, 11],
              'text-anchor': 'top',
              'text-offset': [0, 0.85],
              'text-max-width': 6,
              'text-padding': 1,
              'text-optional': true,
              'symbol-sort-key': RANK,
            }
          : {}),
      },
      paint: {
        'icon-opacity': rankOpacity(1),
        ...(canText
          ? { 'text-color': dark ? '#A9B2BE' : '#6E737B', 'text-opacity': rankOpacity(1), 'text-halo-color': halo, 'text-halo-width': 1.2 }
          : {}),
      },
    });
  }
  const amenitySrc = (kind: 'toilets' | 'drinking_water', from: AmenitySource) =>
    from === 'tiles' && omt
      ? { source: omt, 'source-layer': 'poi', filter: classOrSubclass(kind) }
      : { source: AMENITIES_SOURCE, filter: ['==', ['get', 'kind'], kind] };
  if (plan.water) {
    const src = amenitySrc('drinking_water', plan.water);
    out.push({
      id: WATER_BADGE,
      type: 'circle',
      ...src,
      minzoom: WATER_MIN_ZOOM,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 16, 6, 18, 7.2],
        'circle-color': dark ? WATER_COLOR.dark : WATER_COLOR.light,
        'circle-opacity': 0.85,
        'circle-stroke-color': halo,
        'circle-stroke-width': 1,
      },
    });
    out.push({
      id: WATER_ICON,
      type: 'symbol',
      ...src,
      minzoom: WATER_MIN_ZOOM,
      layout: {
        'icon-image': glyphImageId('drop'),
        'icon-size': ['interpolate', ['linear'], ['zoom'], 16, 0.85, 18, 1],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    });
  }
  if (plan.toilets) {
    const src = amenitySrc('toilets', plan.toilets);
    out.push({
      id: WC_BADGE,
      type: 'circle',
      ...src,
      minzoom: WC_MIN_ZOOM,
      paint: {
        // A little larger than in 0.9.0-beta.11 (6.5 → 9.3 px at zoom 16 → 18 before).
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 16, 7.6, 18, 9.3],
        'circle-color': dark ? WC_COLOR.dark : WC_COLOR.light,
        'circle-opacity': 0.85,
        'circle-stroke-color': halo,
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
          'text-size': ['interpolate', ['linear'], ['zoom'], 16, 8.2, 18, 9.9],
          // Always shown when on (the style's own labels may hide the place otherwise).
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#FFFFFF' },
      });
    }
  }
  if (plan.stations && omt) {
    const src = {
      source: omt,
      'source-layer': 'poi',
      minzoom: STATION_MIN_ZOOM,
      filter: ['all', ['==', ['get', 'class'], 'railway'], ['match', ['get', 'subclass'], [...STATION_SUBCLASSES], true, false]],
    };
    out.push({
      id: STATION_DOT,
      type: 'circle',
      ...src,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 3.5, 18, 5.5],
        'circle-color': halo,
        'circle-stroke-color': dark ? STATION_COLOR.dark : STATION_COLOR.light,
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 14, 1.6, 18, 2.4],
      },
    });
    if (canText) {
      out.push({
        id: STATION_LABEL,
        type: 'symbol',
        ...src,
        layout: {
          'text-field': name,
          'text-font': font,
          'text-size': ['interpolate', ['linear'], ['zoom'], 14, 9.5, 18, 11],
          'text-anchor': 'left',
          'text-offset': [0.8, 0],
          'text-max-width': 7,
          'text-padding': 2,
          'text-optional': true,
        },
        paint: { 'text-color': dark ? STATION_COLOR.dark : STATION_COLOR.light, 'text-halo-color': halo, 'text-halo-width': 1.3 },
      });
    }
  }
  if (hidden.length) {
    for (const l of out) if ((DEDUPED_LAYERS as readonly string[]).includes(l.id)) l.filter = hideTileIds(l.filter, hidden);
  }
  return out;
}

/** The images the overlay layers use (glyph ids), with their pixel ratio. */
export const OVERLAY_IMAGE_PIXEL_RATIO = GLYPH_PIXEL_RATIO;
