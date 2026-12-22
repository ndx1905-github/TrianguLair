/**
 * Zones on the map (spec "Zones" > Display), shared by both map engines:
 *
 * - zone: a faint fill in the main tag color (8 % light / 10 % dark when zoomed
 *   out, fading to 3-4 % close in, so the places and pins inside stay readable)
 *   and a thin 1.25 px outline at half opacity;
 * - painted zone (fuzzy outline): no outline, a soft gradient edge in three
 *   rings of decreasing opacity;
 * - street segment: a faint wide band along the street (the tap target) and a
 *   thin 2 px line at 60 % at the centre;
 * - the selected zone (and, on the web, the hovered one) gets the stronger
 *   look: denser fill, 2.5 px outline, more opaque edges and lines;
 * - outside the filter, a zone fades like pins (grey, translucent).
 *
 * The fill is drawn under the base map's names and places (shapeBeforeId), the
 * other shapes above them; pins are markers above the map.
 *
 * Plus the editor's shapes: candidates (neighbourhoods / streets to tap),
 * the draft being drawn (dashed, with its vertices and handles) and list
 * zones (preview of a list's areas). One GeoJSON source, fixed layers whose
 * paint reads feature properties, so web (MapLibre GL JS) and native
 * (MapLibre RN `Layer`) use the same specs.
 */
import type { Feature, FeatureCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon } from 'geojson';
import type {
  CircleLayerSpecification,
  ExpressionSpecification,
  FillLayerSpecification,
  FilterSpecification,
  LineLayerSpecification,
} from 'maplibre-gl';

import { GREYED_COLOR } from '../theme/tags';

export type ShapeStyle =
  /** A saved zone (sharp edge). */
  | 'zone'
  /** A saved painted zone (fuzzy outline). */
  | 'blurred'
  /** A saved street-segment zone. */
  | 'street'
  /** A neighbourhood or street that can be tapped to pick it. */
  | 'candidate'
  /** The shape being drawn / picked. */
  | 'draft'
  /** An area of a list (preview). */
  | 'listZone'
  /** A thin dashed line between two points (the review: my place and the candidate shown). */
  | 'link';

export type ShapeGeometry = Polygon | MultiPolygon | LineString | MultiLineString | Point | MultiPoint;

export interface MapShape {
  id: string;
  geometry: ShapeGeometry;
  color: string;
  style: ShapeStyle;
  greyed?: boolean;
  selected?: boolean;
  /** Tapping it calls `onShapePress(id)` instead of `onMapPress`. */
  pressable?: boolean;
}

export const SHAPES_SOURCE = 'tl-shapes';

interface ShapeProps {
  id: string;
  color: string;
  style: ShapeStyle;
  /** Opacity factor: 1, or about 0.4 outside the filter. */
  op: number;
  sel: number;
  press: number;
}

export function shapesToGeoJSON(shapes: readonly MapShape[]): FeatureCollection<ShapeGeometry, ShapeProps> {
  return {
    type: 'FeatureCollection',
    features: shapes.map(
      (s): Feature<ShapeGeometry, ShapeProps> => ({
        type: 'Feature',
        id: s.id,
        geometry: s.geometry,
        properties: {
          id: s.id,
          color: s.greyed ? GREYED_COLOR : s.color,
          style: s.style,
          op: s.greyed ? 0.4 : 1,
          sel: s.selected ? 1 : 0,
          press: s.pressable ? 1 : 0,
        },
      }),
    ),
  };
}

const polygon: ExpressionSpecification = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];
const line: ExpressionSpecification = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
const point: FilterSpecification = ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]];
const styleIn = (...styles: ShapeStyle[]): ExpressionSpecification => ['in', ['get', 'style'], ['literal', styles]];
const color: ExpressionSpecification = ['get', 'color'];
const op = (base: number | ExpressionSpecification): ExpressionSpecification => ['*', base, ['get', 'op']];

type Spec<T> = Omit<T, 'source'>;
export type ShapeLayerSpec = Spec<FillLayerSpecification> | Spec<LineLayerSpecification> | Spec<CircleLayerSpecification>;

/** Fill opacity of saved zones at zoom 13, 15 and 17 (interpolated, constant beyond). */
export const ZONE_FILL_STOPS = { light: [0.08, 0.06, 0.03], dark: [0.1, 0.08, 0.04] } as const;
const FILL_ZOOMS = [13, 15, 17] as const;
/** Fill opacity added to the selected (or hovered) shape. */
export const EMPHASIS_FILL = { light: 0.1, dark: 0.12 } as const;

/** Layers, bottom to top, for a theme; `hover` (web) also emphasizes the shape under the mouse (feature-state). */
export function shapeLayers(dark: boolean, hover = false): ShapeLayerSpec[] {
  const theme = dark ? 'dark' : 'light';
  // 1 for the selected (or hovered) shape, else 0.
  const emph: ExpressionSpecification = hover
    ? ['max', ['get', 'sel'], ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0]]
    : ['get', 'sel'];
  const more = (base: number | ExpressionSpecification, extra: number): ExpressionSpecification => ['+', base, ['*', extra, emph]];
  const fillAt = (i: number): ExpressionSpecification => {
    const z = ZONE_FILL_STOPS[theme][i]!;
    const base: ExpressionSpecification = ['match', ['get', 'style'], 'zone', z, 'blurred', z * 0.8, 'candidate', 0.08, 'draft', 0.22, 'listZone', 0.07, 0.15];
    return op(more(base, EMPHASIS_FILL[theme]));
  };
  return [
  {
    id: 'tl-fill',
    type: 'fill',
    filter: ['all', polygon, styleIn('zone', 'blurred', 'candidate', 'draft', 'listZone')],
    paint: {
      'fill-color': color,
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], ...FILL_ZOOMS.flatMap((z, i) => [z, fillAt(i)])] as ExpressionSpecification,
    },
  },
  // Fuzzy outline: three rings of decreasing opacity, outermost first.
  {
    id: 'tl-blur-outer',
    type: 'line',
    filter: ['all', polygon, styleIn('blurred')],
    paint: { 'line-color': color, 'line-width': 16, 'line-blur': 8, 'line-opacity': op(more(0.06, 0.06)) },
  },
  {
    id: 'tl-blur-mid',
    type: 'line',
    filter: ['all', polygon, styleIn('blurred')],
    paint: { 'line-color': color, 'line-width': 9, 'line-blur': 5, 'line-opacity': op(more(0.1, 0.1)) },
  },
  {
    id: 'tl-blur-inner',
    type: 'line',
    filter: ['all', polygon, styleIn('blurred')],
    paint: { 'line-color': color, 'line-width': 4, 'line-blur': 2, 'line-opacity': op(more(0.16, 0.16)) },
  },
  {
    id: 'tl-outline',
    type: 'line',
    filter: ['all', polygon, styleIn('zone')],
    layout: { 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': more(1.25, 1.25), 'line-opacity': op(more(0.5, 0.4)) },
  },
  {
    id: 'tl-outline-dash',
    type: 'line',
    filter: ['all', polygon, styleIn('candidate', 'draft', 'listZone')],
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': color,
      'line-width': ['match', ['get', 'style'], 'draft', 2.5, ['+', 1.5, ['*', 1.5, ['get', 'sel']]]],
      'line-dasharray': [2, 1.5],
      'line-opacity': op(0.9),
    },
  },
  {
    id: 'tl-street-wide',
    type: 'line',
    filter: ['all', line, styleIn('street', 'candidate', 'draft')],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': color,
      'line-width': ['match', ['get', 'style'], 'candidate', 12, ['+', 14, ['*', 4, ['get', 'sel']]]],
      'line-opacity': op(['match', ['get', 'style'], 'candidate', 0.16, 'draft', 0.4, more(0.08, 0.22)]),
    },
  },
  {
    id: 'tl-street-center',
    type: 'line',
    filter: ['all', line, styleIn('street', 'candidate', 'draft')],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': color,
      'line-width': ['match', ['get', 'style'], 'candidate', 1.5, 'draft', 2, more(2, 1)],
      'line-opacity': op(['match', ['get', 'style'], 'candidate', 0.55, 'draft', 1, more(0.6, 0.4)]),
    },
  },
  {
    id: 'tl-link',
    type: 'line',
    filter: ['all', line, styleIn('link')],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': 2, 'line-dasharray': [2, 2], 'line-opacity': op(0.9) },
  },
  {
    id: 'tl-points',
    type: 'circle',
    filter: point,
    paint: {
      'circle-radius': ['+', 6, ['*', 3, ['get', 'sel']]],
      'circle-color': '#FFFFFF',
      'circle-stroke-color': color,
      'circle-stroke-width': 3,
    },
  },
  ];
}

/** The light theme's layers (their ids and order are the same in both themes). */
export const SHAPE_LAYERS: ShapeLayerSpec[] = shapeLayers(false);

/** The layer a shape layer is added under: the fill under the base map's first names (null: on top). */
export function shapeBeforeId(layerId: string, firstSymbolId: string | null | undefined): string | undefined {
  return layerId === 'tl-fill' && firstSymbolId ? firstSymbolId : undefined;
}

/** Layers whose features can be tapped (pressable shapes). */
export const PRESSABLE_LAYERS = ['tl-fill', 'tl-street-wide'];
/** Outlines of area zones: a tap on one takes the zone before the base map's places (map/tapPriority.ts). */
export const OUTLINE_LAYERS = ['tl-outline', 'tl-outline-dash', 'tl-blur-inner', 'tl-blur-mid', 'tl-blur-outer'];
