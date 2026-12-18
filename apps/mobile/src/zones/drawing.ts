/**
 * Freehand zone by points (spec "Zones"): place the vertices one by one, tap
 * the first point to close, then move or add points. Pure state functions,
 * unit-tested; the screen keeps the state and converts taps to coordinates.
 */
import type { LineString, Polygon } from 'geojson';

import type { LatLon } from '../components/map/types';
import { centroidOf, closestOnSegment, localFrame, ringSelfIntersects, signedArea } from './geo';
import { dedupeRing, simplifyRing, toAreaGeometry } from './simplify';

export interface PointsDraft {
  points: LatLon[];
  closed: boolean;
  /** Vertex picked to be moved by the next tap (closed shapes). */
  selected: number | null;
  /**
   * An open path (a street, a quay: a LineString zone being edited): never closed into an area,
   * its edges do not wrap around, at least 2 points. `closed` then means "editing" (taps move,
   * add or pick vertices instead of appending).
   */
  line?: boolean;
}

/** Fewest vertices of a shape (2 for a line, 3 for an area). */
export const minPoints = (d: PointsDraft): number => (d.line ? 2 : 3);

export const EMPTY_POINTS: PointsDraft = { points: [], closed: false, selected: null };

/**
 * One tap at `at`. `hitM`: how close (metres) a tap must be to a vertex or an
 * edge to touch it (the screen passes about 22 px converted to metres).
 */
export function tapPoints(d: PointsDraft, at: LatLon, hitM: number): PointsDraft {
  const frame = localFrame(at);
  const p = frame.toXY(at);
  const near = (q: LatLon) => Math.hypot(...(frame.toXY(q) as [number, number])) <= hitM;
  if (!d.closed) {
    // Tap on the first point closes the shape (needs a triangle); a line never closes.
    if (!d.line && d.points.length >= 3 && near(d.points[0]!)) return { ...d, closed: true, selected: null };
    // Tap on the last point again: ignored (double tap).
    if (d.points.length > 0 && near(d.points[d.points.length - 1]!)) return d;
    return { ...d, points: [...d.points, at] };
  }
  // Closed: a selected vertex moves to the tap.
  if (d.selected !== null) {
    const points = d.points.slice();
    points[d.selected] = at;
    return { ...d, points, selected: null };
  }
  // Tap on a vertex selects it.
  const vi = d.points.findIndex(near);
  if (vi >= 0) return { ...d, selected: vi };
  // Tap on an edge inserts a vertex there (a line's edges do not wrap around).
  let best = -1;
  let bestD = hitM;
  for (let i = 0; i < d.points.length - (d.line ? 1 : 0); i++) {
    const a = frame.toXY(d.points[i]!);
    const b = frame.toXY(d.points[(i + 1) % d.points.length]!);
    const hit = closestOnSegment(p, a, b);
    if (hit.d <= bestD) {
      bestD = hit.d;
      best = i;
    }
  }
  if (best >= 0) {
    const points = d.points.slice();
    points.splice(best + 1, 0, at);
    return { ...d, points };
  }
  return d;
}

/** A new open path ("Line" in "New zone"): points tapped along a street, never closed. */
export const EMPTY_LINE: PointsDraft = { points: [], closed: false, selected: null, line: true };

/** The line to save (duplicate points dropped, coordinates rounded to ~1 cm), or null under 2 points. */
export function pointsToLine(d: PointsDraft): LineString | null {
  if (!d.line || pointsProblem(d) !== null) return null;
  const r = (n: number) => Math.round(n * 1e7) / 1e7;
  const coords: [number, number][] = [];
  for (const p of d.points) {
    const c: [number, number] = [r(p.lon), r(p.lat)];
    const last = coords[coords.length - 1];
    if (!last || last[0] !== c[0] || last[1] !== c[1]) coords.push(c);
  }
  return coords.length >= 2 ? { type: 'LineString', coordinates: coords } : null;
}

/** Removes the selected vertex, or the last one while drawing. */
export function undoPoint(d: PointsDraft): PointsDraft {
  if (d.closed && d.selected !== null) return removeSelected(d);
  if (d.closed) return { ...d, closed: false, selected: null };
  return { ...d, points: d.points.slice(0, -1) };
}

/** Removes the selected vertex (keeping at least 3 points, 2 for a line). */
export function removeSelected(d: PointsDraft): PointsDraft {
  if (d.selected === null || d.points.length <= minPoints(d)) return d;
  return { ...d, points: d.points.filter((_, i) => i !== d.selected), selected: null };
}

/** Moves the whole shape so that its centre goes to `to` (the "Move" mode). */
export function moveShapeTo(d: PointsDraft, to: LatLon): PointsDraft {
  if (d.points.length === 0) return d;
  const c = centroidOf(d.points);
  const dLat = to.lat - c.lat;
  const dLon = to.lon - c.lon;
  return { ...d, points: d.points.map((p) => ({ lat: p.lat + dLat, lon: p.lon + dLon })), selected: null };
}

/** "Convert to area": an open path of 3+ points becomes a closed shape. */
export function lineToArea(d: PointsDraft): PointsDraft {
  if (!d.line || d.points.length < 3) return d;
  return { points: d.points, closed: true, selected: null };
}

/** Moves vertex `i` (drag). */
export function movePoint(d: PointsDraft, i: number, to: LatLon): PointsDraft {
  if (i < 0 || i >= d.points.length) return d;
  const points = d.points.slice();
  points[i] = to;
  return { ...d, points };
}

export type PointsProblem = 'tooFew' | 'notClosed' | 'selfIntersecting' | 'tooSmall';

/** Why the shape cannot be saved yet, or null when it can. */
export function pointsProblem(d: PointsDraft): PointsProblem | null {
  if (d.line) {
    const frame = localFrame(centroidOf(d.points.length ? d.points : [{ lat: 0, lon: 0 }]));
    return dedupeRing(d.points.map(frame.toXY), 0.01).length < 2 ? 'tooFew' : null;
  }
  if (d.points.length < 3) return 'tooFew';
  if (!d.closed) return 'notClosed';
  const frame = localFrame(centroidOf(d.points));
  const ring = dedupeRing(d.points.map(frame.toXY), 0.01);
  if (ring.length < 3) return 'tooFew';
  if (ringSelfIntersects(ring)) return 'selfIntersecting';
  if (Math.abs(signedArea(ring)) < 25) return 'tooSmall'; // < 25 m²
  return null;
}

/**
 * The polygon to save: duplicate and nearly collinear points dropped
 * (Douglas–Peucker, 0.5 m), exterior counter-clockwise, closed, coordinates
 * rounded. Null when the shape is not valid.
 */
export function pointsToPolygon(d: PointsDraft): Polygon | null {
  if (pointsProblem(d) !== null) return null;
  const frame = localFrame(centroidOf(d.points));
  const ring = simplifyRing(d.points.map(frame.toXY), 0.5);
  if (ring.length < 3) return null;
  const g = toAreaGeometry([[ring]], frame);
  return g && g.type === 'Polygon' ? g : null;
}
