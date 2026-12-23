import type { StyleProp, ViewStyle } from 'react-native';

import type { PinDots } from '../../pins/dots';
import type { BasePoi } from '../../places/basePoi';
import type { MapShape } from '../../zones/shapes';
import type { BaseMapSpec } from './baseMap';

export type { MapShape };

export interface LatLon {
  lat: number;
  lon: number;
}

/** Everything a map implementation needs to draw one pin. */
export interface MapPin extends LatLon {
  id: string;
  /** Accessible label (place name). */
  label: string;
  /** Band colors, in tag order (rendered: up to MAX_PIN_BANDS). */
  colors: string[];
  /** Icon SVG path (24x24 viewBox). */
  iconPath: string;
  /** Lighter, translucent pin (previews: the places not chosen). The main map draws friends' places in full colour. */
  faded: boolean;
  /** Outside the active filter: grey, translucent and smaller (spec "Filtered display"). */
  greyed: boolean;
  /** Maybe closed: a lighter "×" bubble on the pin (spec "Pins" > "Statuses"). */
  maybeClosed?: boolean;
  /** Temporarily closed: a "×" bubble on the pin, top right (pins/pinSvg.ts). */
  tempClosed?: boolean;
  /** "Read before going": a "⚠" bubble on the pin (pins/pinSvg.ts). */
  warning?: boolean;
  /** My place, not tested yet: a "?" bubble (spec "Simple and detailed form", pins/pinSvg.ts). */
  notTested?: boolean;
  /** My favourite: a heart bubble in the same place; drawn above other pins (markerOrder.ts). */
  favorite?: boolean;
  /** Awaiting moderation, seen only by its author: lighter, with a dashed outline (pins/pinSvg.ts; web: `data-pending`). */
  pending?: boolean;
  /** Zone badge: a rounded square without a tip, centred on the point (spec "Zones"). */
  badge?: boolean;
  /** Friends shown who saved it: their coloured dots at the head's top right (spec "Pins" > "Whose map"). */
  dots?: PinDots | null;
  /**
   * Drawn as a round marker with this short text instead of a pin, centred on the point (the
   * review's numbered candidates, filled with `colors[0]`); `label: true`: a small white label that
   * cannot be tapped (the distance on the review's line).
   */
  chip?: { text: string; label?: boolean };
  /** A short caption over the pin, in `colors[0]` ("Mine" on the review's map). */
  caption?: string;
  /** For the end-to-end tests (web: `data-kind`): what the marker stands for. */
  kind?: string;
}

/** A bubble standing for several pins when zoomed out. */
export interface MapCluster extends LatLon {
  id: string;
  count: number;
  /** Majority tag color; null = none (grey). */
  color: string | null;
  label: string;
}

/** Visible area, reported after each camera move. */
export interface MapRegion {
  /** [west, south, east, north]. */
  bbox: [number, number, number, number];
  center: LatLon;
  zoom: number;
}

/** A camera request; `key` must change for the same position to be applied again. */
export interface CameraTarget {
  center: LatLon;
  zoom: number;
  key: number;
}

/**
 * Common interface of Map.native.tsx (MapLibre React Native) and Map.web.tsx
 * (MapLibre GL JS). `center` / `zoom` are the initial camera; `camera` moves
 * the map later (cluster taps, "show on map").
 */
export interface MapViewProps {
  /** Base map addresses to try in order (`baseMapFor(dark)`), then a built-in blank style. */
  baseMap: BaseMapSpec;
  center: LatLon;
  zoom: number;
  camera?: CameraTarget | null;
  pins: MapPin[];
  clusters?: MapCluster[];
  selectedPinId?: string | null;
  onPinPress?: (id: string) => void;
  onClusterPress?: (id: string) => void;
  onLongPress?: (at: LatLon) => void;
  /** Tap on the map background (not on a pin, nor on a place of the base map when onBasePoiPress is set). */
  onMapPress?: (at: LatLon) => void;
  /** Tap on a place of the base map (a shop, a restaurant… of the tiles): offers to add it. */
  onBasePoiPress?: (poi: BasePoi) => void;
  /** A place drawn without a name is tappable too (its name empty, `unnamed`): the pickers of a link to OSM. */
  unnamedPois?: boolean;
  /** Zones, street segments, drafts and candidate shapes drawn under the pins. */
  shapes?: MapShape[];
  /** Tap on a pressable shape (zone area, candidate neighbourhood or street). */
  onShapePress?: (id: string) => void;
  /** After the camera stops moving (and once when the map is ready). */
  onRegionChange?: (region: MapRegion) => void;
  /** The user starts moving the map (drag, pinch), not a programmatic camera move. */
  onUserMoveStart?: () => void;
  style?: StyleProp<ViewStyle>;
}
