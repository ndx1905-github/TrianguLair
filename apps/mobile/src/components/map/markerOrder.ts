/**
 * Stacking order of the map's markers, shared by the web map (CSS z-index of the HTML markers)
 * and the native map (zIndex of the Marker views, and their drawing order). Pure.
 *
 * Top to bottom: the selected place; the cluster bubbles; my favourites; the pins; the greyed pins. The main map
 * shows only the matching places with a filter on (no greyed bubble or pin there but the selected
 * place); greyed pins are the places outside a list in its map preview (lists/ListMap.tsx).
 */
import type { MapCluster, MapPin } from './types';

/** Never 0: MapLibre Native on iOS takes 0 for "no zIndex set" (then stacks by latitude). */
export const MARKER_Z = {
  greyedPin: 1,
  pin: 2,
  favoritePin: 3,
  cluster: 4,
  selected: 10,
} as const;

export function pinZIndex(pin: Pick<MapPin, 'greyed' | 'favorite'>, selected: boolean): number {
  if (selected) return MARKER_Z.selected;
  return pin.greyed ? MARKER_Z.greyedPin : pin.favorite ? MARKER_Z.favoritePin : MARKER_Z.pin;
}

export function clusterZIndex(): number {
  return MARKER_Z.cluster;
}

export type OrderedMarker = { kind: 'pin'; pin: MapPin; selected: boolean; z: number } | { kind: 'cluster'; cluster: MapCluster; z: number };

/**
 * All the markers, bottom first (stable within a tier): where the native views stack by the
 * order they are added in, the last one drawn is on top.
 */
export function orderedMarkers(pins: readonly MapPin[], clusters: readonly MapCluster[], selectedPinId?: string | null): OrderedMarker[] {
  const all: OrderedMarker[] = [
    ...clusters.map((cluster) => ({ kind: 'cluster' as const, cluster, z: clusterZIndex() })),
    ...pins.map((pin) => {
      const selected = pin.id === selectedPinId;
      return { kind: 'pin' as const, pin, selected, z: pinZIndex(pin, selected) };
    }),
  ];
  return all.map((m, i) => [m, i] as const).sort((a, b) => a[0].z - b[0].z || a[1] - b[1]).map(([m]) => m);
}
