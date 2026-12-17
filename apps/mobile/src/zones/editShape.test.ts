import initSqlJs from 'sql.js';
import { describe, expect, it } from 'vitest';
import { assertValidGeometry, DataStore, type PlaceGeometry } from '@triangulair/data';
import type { LineString, MultiPolygon, Polygon, Position } from 'geojson';

import type { LatLon } from '../components/map/types';
import { SqlJsDriver } from '../data/sqljsDriver';
import { lineToArea, minPoints, moveShapeTo, pointsProblem, removeSelected, tapPoints, undoPoint, type PointsDraft } from './drawing';
import { draftFromGeometry, geometryWithDraft, largestPart, partsOf, translateGeometry } from './editShape';
import { localFrame, signedArea } from './geo';

const O: LatLon = { lat: 48.86, lon: 2.36 };
const f = localFrame(O);
/** `x` m east and `y` m north of O, as a GeoJSON position (rounded like stored shapes). */
const pos = (x: number, y: number): Position => {
  const p = f.toLatLon([x, y]);
  return [Math.round(p.lon * 1e6) / 1e6, Math.round(p.lat * 1e6) / 1e6];
};
const ll = (x: number, y: number): LatLon => f.toLatLon([x, y]);
const square = (x0: number, y0: number, s: number): Position[] => [pos(x0, y0), pos(x0 + s, y0), pos(x0 + s, y0 + s), pos(x0, y0 + s), pos(x0, y0)];
const hit = 5;

const poly: Polygon = { type: 'Polygon', coordinates: [square(0, 0, 100)] };
const holed: Polygon = { type: 'Polygon', coordinates: [square(0, 0, 100), square(40, 40, 20).reverse()] };
const multi: MultiPolygon = { type: 'MultiPolygon', coordinates: [[square(0, 0, 50)], [square(200, 0, 120)], [square(0, 300, 30)]] };
const street: LineString = { type: 'LineString', coordinates: [pos(0, 0), pos(100, 0), pos(100, 100)] };

describe('editing an existing zone: load and save', () => {
  it('a load then a save without a change gives back the same geometry (polygon, holes, multi, line)', () => {
    for (const g of [poly, holed, multi, street]) {
      const i = largestPart(g);
      expect(geometryWithDraft(g, i, draftFromGeometry(g, i))).toEqual(g);
    }
  });

  it('polygon: moves a vertex, adds one on an edge, removes one; holes are kept; the ring stays closed and CCW', () => {
    let d = draftFromGeometry(holed);
    expect(d.closed).toBe(true);
    expect(d.points).toHaveLength(4);
    d = tapPoints(d, ll(100, 100), hit); // pick the corner
    d = tapPoints(d, ll(130, 120), hit); // and move it
    d = tapPoints(d, ll(50, 0), hit); // a new point on the bottom edge
    expect(d.points).toHaveLength(5);
    d = tapPoints(d, ll(0, 100), hit);
    d = removeSelected(d);
    expect(d.points).toHaveLength(4);
    const g = geometryWithDraft(holed, 0, d) as Polygon;
    assertValidGeometry(g);
    expect(g.coordinates).toHaveLength(2);
    expect(g.coordinates[1]).toEqual(holed.coordinates[1]);
    const ring = g.coordinates[0]!;
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(signedArea(ring.slice(0, -1).map(([lon, lat]) => f.toXY({ lon: lon!, lat: lat! })))).toBeGreaterThan(0);
    // Never fewer than 3 corners.
    let tri: PointsDraft = { ...d, points: d.points.slice(0, 3), selected: 0 };
    tri = removeSelected(tri);
    expect(tri.points).toHaveLength(3);
  });

  it('multi-part: the largest part is edited first; the others are kept as they are', () => {
    expect(largestPart(multi)).toBe(1);
    let d = draftFromGeometry(multi);
    d = tapPoints(d, ll(320, 120), hit);
    d = tapPoints(d, ll(340, 150), hit);
    const g = geometryWithDraft(multi, 1, d) as MultiPolygon;
    assertValidGeometry(g);
    expect(g.coordinates).toHaveLength(3);
    expect(g.coordinates[0]).toEqual(multi.coordinates[0]);
    expect(g.coordinates[2]).toEqual(multi.coordinates[2]);
    expect(g.coordinates[1]).not.toEqual(multi.coordinates[1]);
    // Another part, then back: nothing lost.
    expect(partsOf(g)).toHaveLength(3);
    expect(geometryWithDraft(g, 2, draftFromGeometry(g, 2))).toEqual(g);
  });

  it('a self-intersecting edit cannot be saved', () => {
    let d = draftFromGeometry(poly);
    d = tapPoints(d, ll(100, 100), hit);
    d = tapPoints(d, ll(50, -50), hit); // drags a corner across the bottom edge
    expect(pointsProblem(d)).toBe('selfIntersecting');
    expect(geometryWithDraft(poly, 0, d)).toBeNull();
  });

  it('line (a street): open path, an edge tap adds a point, never closes, at least 2 points; convert to area', () => {
    let d = draftFromGeometry(street);
    expect(d.line).toBe(true);
    expect(minPoints(d)).toBe(2);
    // A tap between the last and the first point is not on the line: nothing happens.
    expect(tapPoints(d, ll(50, 50), hit)).toBe(d);
    d = tapPoints(d, ll(50, 0), hit);
    expect(d.points).toHaveLength(4);
    d = tapPoints(d, ll(0, 0), hit); // the first point: picked, not closed
    expect(d.selected).toBe(0);
    d = tapPoints(d, ll(-20, 5), hit);
    const g = geometryWithDraft(street, 0, d) as LineString;
    assertValidGeometry(g);
    expect(g.type).toBe('LineString');
    expect(g.coordinates).toHaveLength(4);
    // Removing down to 2 points, not below.
    let two: PointsDraft = { ...d, points: d.points.slice(0, 2), selected: 1 };
    two = undoPoint(two);
    expect(two.points).toHaveLength(2);
    expect(pointsProblem(two)).toBeNull();
    // Convert to area.
    const area = lineToArea({ ...draftFromGeometry(street), points: [ll(0, 0), ll(100, 0), ll(100, 80)] });
    expect(area.line).toBeUndefined();
    const pg = geometryWithDraft(street, 0, area) as PlaceGeometry;
    assertValidGeometry(pg);
    expect(pg.type).toBe('Polygon');
  });

  it('moves the whole zone: every part and hole by the same offset', () => {
    const moved = translateGeometry(holed, 0.001, 0.002) as Polygon;
    expect(moved.coordinates[1]![0]![0]).toBeCloseTo(holed.coordinates[1]![0]![0]! + 0.002, 6);
    expect(moved.coordinates[0]![0]![1]).toBeCloseTo(holed.coordinates[0]![0]![1]! + 0.001, 6);
    const d = moveShapeTo(draftFromGeometry(poly), ll(1000, 1000));
    expect(f.toXY(d.points[0]!)[0]).toBeCloseTo(950, 0);
  });
});

describe('saving the new shape on my save', () => {
  it('updates the geometry and the representative point, in the shared document too (synced like other fields)', async () => {
    const SQL = await initSqlJs();
    let n = 0;
    const store = DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:test-owner', actor: 'cc'.repeat(16), newId: () => `id${++n}` });
    const id = store.putSave({ place: { id: 'local:myzone0001', name: 'Walk', kind: 'zone', geometry: poly } });
    const before = store.repo.getPlace(id)!;
    const d = moveShapeTo(draftFromGeometry(poly), ll(500, 500));
    const g = geometryWithDraft(poly, 0, d)!;
    store.updateSave(id, { geometry: g });
    const after = store.repo.getPlace(id)!;
    expect(after.geometry).toEqual(g);
    expect(f.toXY({ lat: after.lat, lon: after.lon })[0]).toBeGreaterThan(400);
    expect(after.lat).not.toBe(before.lat);
    // In the document (what sync sends): a copy merged elsewhere has the new shape.
    const other = DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:test-owner', actor: 'dd'.repeat(16), newId: () => `x${++n}` });
    other.merge(store.exportDoc());
    expect(other.repo.getPlace(id)!.geometry).toEqual(g);
  });
});
