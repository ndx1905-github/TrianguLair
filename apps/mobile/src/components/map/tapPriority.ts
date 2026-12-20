/**
 * What a tap on the map takes, in order: my places (their markers are buttons above the map and
 * take their taps first), then a place of the base map (a restaurant, a shop: offered to add, within
 * POI_TAP_RADIUS), then a zone of mine. A tap inside one of my zones on a restaurant of the base map
 * opened the zone (0.9.0-beta.34): the zone now takes the tap only when nothing above is under it,
 * or when the tap is on its outline (its edge stays the way to open it among base-map places).
 * The same for line zones (streets): their wide hit area must not hide the places along them.
 */
export type TapTarget<P> = { kind: 'shape'; id: string } | { kind: 'poi'; poi: P } | { kind: 'map' };

export interface TapHits<P> {
  /** The pressable zone under the tap (fill of an area, body of a line), or null. */
  shape: string | null;
  /** Whether the tap is on that zone's outline. */
  onShapeEdge: boolean;
  /** The nearest place of the base map within the tap radius, or null. */
  poi: P | null;
}

export function resolveTap<P>(h: TapHits<P>): TapTarget<P> {
  if (h.shape !== null && h.onShapeEdge) return { kind: 'shape', id: h.shape };
  if (h.poi) return { kind: 'poi', poi: h.poi };
  if (h.shape !== null) return { kind: 'shape', id: h.shape };
  return { kind: 'map' };
}

/** Pixels around a tap that count as the zone's outline. */
export const EDGE_TAP_RADIUS = 8;
