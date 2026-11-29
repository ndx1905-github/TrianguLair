/**
 * A place of the base map that is one of the pins (mine or my friends') is not drawn a second time
 * a few metres away (a place imported with slightly different coordinates):
 *
 * - a pin linked to OpenStreetMap (`osm:node/123`): the tile feature of that object, by its id
 *   (OpenFreeMap / Planetiler: osm id × 10 + 1 node, 2 way, 3 relation; basePoi.ts);
 * - a pin not linked to OpenStreetMap: a place of the base map with a similar name within
 *   DUPLICATE_RADIUS_M (basePoi.ts `sameplace` rules), found among the features drawn. Nothing is
 *   stored: the place stays unlinked (linking it is the place card's business).
 *
 * The matches are kept while their pin is on the map (a hidden feature is no longer among the
 * features drawn, so it must not come back at the next look). Pure, unit-tested; the maps turn the
 * ids into a filter of the places layers (mapOverlays.ts `hideTileIds`).
 */
import { haversineM, parseOsmPlaceId } from '@triangulair/data';

import { normalizeName } from '../../places/basePoi';

export const DUPLICATE_RADIUS_M = 40;

const TYPE_DIGIT = { node: 1, way: 2, relation: 3 } as const;

/** The tile feature id of an OSM-linked place id (null for a local place). */
export function tileIdOfPlace(placeId: string): number | null {
  const p = parseOsmPlaceId(placeId);
  if (!p) return null;
  const id = p.osmId * 10 + TYPE_DIGIT[p.osmType];
  return Number.isSafeInteger(id) ? id : null;
}

export interface PinLike {
  id: string;
  lat: number;
  lon: number;
  /** The pin's label: the place's name (then, for a friend's, whose map it is on). */
  label: string;
}

export interface TileFeatureLike {
  id?: unknown;
  properties?: Record<string, unknown> | null;
  geometry?: { type?: string; coordinates?: unknown } | null;
}

/** Same place: the names contain one another (accents, case and punctuation aside). */
function similarNames(a: string, b: string): boolean {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (Math.min(x.length, y.length) < 3) return x === y && x.length > 0;
  return x === y || x.includes(y) || y.includes(x);
}

export class PoiDuplicates {
  /** Tile feature id → the unlinked pin it duplicates. */
  private readonly matched = new Map<number, string>();
  private pins: readonly PinLike[] = [];

  /** The pins on the map now (drops the matches of pins that left). */
  setPins(pins: readonly PinLike[]): void {
    this.pins = pins;
    const ids = new Set(pins.map((p) => p.id));
    for (const [f, pin] of this.matched) if (!ids.has(pin)) this.matched.delete(f);
  }

  /** Looks at the base map's places drawn now for duplicates of unlinked pins. */
  look(features: readonly TileFeatureLike[], radiusM = DUPLICATE_RADIUS_M): void {
    const local = this.pins.filter((p) => tileIdOfPlace(p.id) === null);
    if (!local.length) return;
    for (const f of features) {
      const id = typeof f.id === 'number' ? f.id : typeof f.id === 'string' && /^\d+$/.test(f.id) ? Number(f.id) : NaN;
      if (!Number.isSafeInteger(id) || this.matched.has(id)) continue;
      const name = f.properties?.name;
      const c = f.geometry?.type === 'Point' && Array.isArray(f.geometry.coordinates) ? (f.geometry.coordinates as number[]) : null;
      if (typeof name !== 'string' || !c) continue;
      const at = { lat: Number(c[1]), lon: Number(c[0]) };
      const pin = local.find((p) => haversineM(p, at) <= radiusM && similarNames(p.label, name));
      if (pin) this.matched.set(id, pin.id);
    }
  }

  /** The tile feature ids to hide, sorted, no duplicates. */
  hidden(): number[] {
    const out = new Set<number>(this.matched.keys());
    for (const p of this.pins) {
      const id = tileIdOfPlace(p.id);
      if (id !== null) out.add(id);
    }
    return [...out].sort((a, b) => a - b);
  }
}
