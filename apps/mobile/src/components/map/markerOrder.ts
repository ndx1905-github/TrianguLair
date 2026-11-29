/**
 * Stacking order of the map's markers, shared by the web map (CSS z-index of the HTML markers)
 * and the native map (zIndex of the Marker views, and their drawing order). Pure.
 *
 * Top to bottom: the selected place; the places that match the filter (coloured cluster bubbles,
 * then pins); the greyed ones outside the filter (faded bubbles, then greyed pins). A greyed
 * bubble or pin never covers a coloured one.
 */
import type { MapCluster, MapPin } from './types';

/** Never 0: MapLibre Native on iOS takes 0 for "no zIndex set" (then stacks by latitude). */
export const MARKER_Z = {
  greyedPin: 1,
  greyedCluster: 2,
  pin: 3,
  cluster: 4,
  selected: 10,
} as const;

export function pinZIndex(pin: Pick<MapPin, 'greyed'>, selected: boolean): number {
  if (selected) return MARKER_Z.selected;
  return pin.greyed ? MARKER_Z.greyedPin : MARKER_Z.pin;
}

/** A bubble with no matching member (color null) is greyed. */
export function clusterZIndex(cluster: Pick<MapCluster, 'color'>): number {
  return cluster.color ? MARKER_Z.cluster : MARKER_Z.greyedCluster;
}

export type OrderedMarker = { kind: 'pin'; pin: MapPin; selected: boolean; z: number } | { kind: 'cluster'; cluster: MapCluster; z: number };

/**
 * All the markers, bottom first (stable within a tier): where the native views stack by the
 * order they are added in, the last one drawn is on top.
 */
export function orderedMarkers(pins: readonly MapPin[], clusters: readonly MapCluster[], selectedPinId?: string | null): OrderedMarker[] {
  const all: OrderedMarker[] = [
    ...clusters.map((cluster) => ({ kind: 'cluster' as const, cluster, z: clusterZIndex(cluster) })),
    ...pins.map((pin) => {
      const selected = pin.id === selectedPinId;
      return { kind: 'pin' as const, pin, selected, z: pinZIndex(pin, selected) };
    }),
  ];
  return all.map((m, i) => [m, i] as const).sort((a, b) => a[0].z - b[0].z || a[1] - b[1]).map(([m]) => m);
}
