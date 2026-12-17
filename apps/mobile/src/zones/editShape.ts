/**
 * Editing the shape of an existing zone ("Edit shape" on its card): the zone's geometry is loaded
 * into the drawing editor's state (drawing.ts), one part at a time, and written back. Pure,
 * unit-tested.
 *
 * - Polygon: its outer ring is edited; its holes are kept as they are.
 * - MultiPolygon: one part is edited at a time (the largest first); the other parts are kept.
 * - LineString / MultiLineString (streets, quays): an open path, same vertex operations, never
 *   closed, at least 2 points; a single LineString can be converted to an area.
 *
 * Untouched coordinates are written back exactly as they were (no simplification): a load then a
 * save without a change gives the same geometry.
 */
import type { LineString, MultiLineString, MultiPolygon, Polygon, Position } from 'geojson';
import type { PlaceGeometry } from '@triangulair/data';

import type { LatLon } from '../components/map/types';
import { pointsProblem, type PointsDraft } from './drawing';
import { centroidOf, localFrame, roundCoord, signedArea } from './geo';
import { linesLengthM } from './streets';

export type EditableGeometry = Polygon | MultiPolygon | LineString | MultiLineString;

export function isEditableGeometry(g: { type: string }): g is EditableGeometry {
  return g.type === 'Polygon' || g.type === 'MultiPolygon' || g.type === 'LineString' || g.type === 'MultiLineString';
}

const toLL = (p: Position): LatLon => ({ lon: p[0]!, lat: p[1]! });
const samePos = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1];

/** The editable paths of a geometry: outer rings (closing point dropped) or lines. */
export function partsOf(g: EditableGeometry): Position[][] {
  switch (g.type) {
    case 'Polygon':
      return [g.coordinates[0]!.slice(0, -1)];
    case 'MultiPolygon':
      return g.coordinates.map((poly) => poly[0]!.slice(0, -1));
    case 'LineString':
      return [g.coordinates];
    case 'MultiLineString':
      return g.coordinates;
  }
}

export const isLineGeometry = (g: EditableGeometry): boolean => g.type === 'LineString' || g.type === 'MultiLineString';

/** The part edited first: the largest area, or the longest line. */
export function largestPart(g: EditableGeometry): number {
  const parts = partsOf(g);
  const line = isLineGeometry(g);
  let best = 0;
  let bestSize = -1;
  parts.forEach((part, i) => {
    const pts = part.map(toLL);
    let size = 0;
    if (line) size = linesLengthM([pts]);
    else if (pts.length >= 3) {
      const f = localFrame(centroidOf(pts));
      size = Math.abs(signedArea(pts.map(f.toXY)));
    }
    if (size > bestSize) {
      bestSize = size;
      best = i;
    }
  });
  return best;
}

/** The drawing state for part `index` of a zone: closed (editing), a line for streets. */
export function draftFromGeometry(g: EditableGeometry, index = largestPart(g)): PointsDraft {
  const part = partsOf(g)[index] ?? [];
  return { points: part.map(toLL), closed: true, selected: null, ...(isLineGeometry(g) && { line: true }) };
}

/** The positions of a draft: unchanged points keep their exact coordinates, others are rounded. */
function positionsOf(d: PointsDraft, original: readonly Position[]): Position[] {
  const out: Position[] = [];
  for (const p of d.points) {
    const same = original.find((o) => o[0] === p.lon && o[1] === p.lat);
    const pos: Position = same ? same.slice() : [roundCoord(p.lon), roundCoord(p.lat)];
    if (out.length === 0 || !samePos(out[out.length - 1]!, pos)) out.push(pos);
  }
  return out;
}

/** Counter-clockwise closed ring (RFC 7946 exterior), as given when it already is. */
function closedRing(ps: Position[], ccw: boolean): Position[] {
  const ll = ps.map(toLL);
  const f = localFrame(centroidOf(ll));
  const a = signedArea(ll.map(f.toXY));
  const ring = (a > 0) === ccw ? ps : ps.slice().reverse();
  return [...ring, ring[0]!.slice()];
}

/**
 * The geometry with part `index` replaced by the draft, or null when the draft cannot be saved
 * (too few points, self-intersecting, too small: `pointsProblem`). A line draft converted to an
 * area (`lineToArea`) turns a LineString into a Polygon.
 */
export function geometryWithDraft(g: EditableGeometry, index: number, d: PointsDraft): EditableGeometry | null {
  if (pointsProblem(d) !== null) return null;
  const original = partsOf(g)[index] ?? [];
  const unchanged = d.points.length === original.length && d.points.every((p, i) => p.lon === original[i]![0] && p.lat === original[i]![1]);
  if (unchanged && !!d.line === isLineGeometry(g)) return g;
  const ps = positionsOf(d, original);
  if (d.line) {
    if (ps.length < 2) return null;
    if (g.type === 'LineString') return { type: 'LineString', coordinates: ps };
    if (g.type !== 'MultiLineString') return null;
    return { type: 'MultiLineString', coordinates: g.coordinates.map((l, i) => (i === index ? ps : l)) };
  }
  if (ps.length < 3) return null;
  const ring = closedRing(ps, true);
  switch (g.type) {
    case 'LineString':
      return { type: 'Polygon', coordinates: [ring] };
    case 'Polygon':
      return { type: 'Polygon', coordinates: [ring, ...g.coordinates.slice(1)] };
    case 'MultiPolygon':
      return { type: 'MultiPolygon', coordinates: g.coordinates.map((poly, i) => (i === index ? [ring, ...poly.slice(1)] : poly)) };
    default:
      return null;
  }
}

/** The whole geometry moved by `dLat`, `dLon` degrees (the "Move" mode moves every part, holes included). */
export function translateGeometry(g: EditableGeometry, dLat: number, dLon: number): EditableGeometry {
  const mv = (p: Position): Position => [roundCoord(p[0]! + dLon), roundCoord(p[1]! + dLat)];
  switch (g.type) {
    case 'LineString':
      return { type: 'LineString', coordinates: g.coordinates.map(mv) };
    case 'MultiLineString':
      return { type: 'MultiLineString', coordinates: g.coordinates.map((l) => l.map(mv)) };
    case 'Polygon':
      return { type: 'Polygon', coordinates: g.coordinates.map((r) => r.map(mv)) };
    case 'MultiPolygon':
      return { type: 'MultiPolygon', coordinates: g.coordinates.map((poly) => poly.map((r) => r.map(mv))) };
  }
}

/** The geometry as stored, for comparing (an unchanged shape is not saved). */
export const sameGeometry = (a: PlaceGeometry, b: PlaceGeometry): boolean => JSON.stringify(a) === JSON.stringify(b);
