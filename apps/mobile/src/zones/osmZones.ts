/**
 * Areas by name for a list's zone filter (city, region, country), through the
 * app's single OSM client (shared rate limits, cache and fixture mode):
 * Nominatim with a server-side simplified polygon (`polygon_threshold`),
 * simplified again here so even a country stays light (spec "Zones, by name").
 *
 * Parsing and query building are pure and unit-tested.
 */
import type { MultiPolygon, Polygon, Position } from 'geojson';
import type { OsmClient, OsmType } from '@triangulair/osm';

import type { LatLon } from '../components/map/types';
import { centroidOf, localFrame } from './geo';
import { countPositions, simplifyRing, toAreaGeometry, type PlanarPolygon } from './simplify';

export interface OsmArea {
  osmType: OsmType;
  osmId: number;
  name: string;
  /** `place=quarter`, `boundary=administrative`… */
  category: string | null;
  /** Human description (Nominatim display name, or the place kind). */
  description?: string;
  geometry: Polygon | MultiPolygon;
}

// ------------------------------------------------------------------ Nominatim

export interface NominatimArea {
  osm_type?: string;
  osm_id?: number;
  name?: string;
  display_name?: string;
  category?: string;
  class?: string;
  type?: string;
  boundingbox?: string[];
  geojson?: { type: string; coordinates: unknown };
}

const OSM_TYPES: Record<string, OsmType> = { node: 'node', way: 'way', relation: 'relation', N: 'node', W: 'way', R: 'relation' };

/**
 * Simplifies an area so that it stays under about `maxPositions` points: the
 * tolerance grows with the size of the shape (a country keeps its outline at
 * the scale it is seen at, a neighbourhood keeps its streets).
 */
export function lightenArea(g: Polygon | MultiPolygon, maxPositions = 1500): Polygon | MultiPolygon | null {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const all = polys.flat(2).map(([lon, lat]) => ({ lat: lat as number, lon: lon as number }));
  if (all.length === 0) return null;
  const frame = localFrame(centroidOf(all));
  const xy = (r: Position[]) => r.slice(0, -1).map(([lon, lat]) => frame.toXY({ lat: lat as number, lon: lon as number }));
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of all) {
    const [x, y] = frame.toXY(p);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const size = Math.max(maxX - minX, maxY - minY);
  let tol = Math.max(1, size / 4000);
  let result: Polygon | MultiPolygon | null = g;
  for (let pass = 0; pass < 8; pass++) {
    const planar: PlanarPolygon[] = polys
      .map((p) => p.map((r) => simplifyRing(xy(r), tol)).filter((r, i) => i > 0 || r.length >= 3))
      .filter((p) => p.length > 0 && p[0]!.length >= 3)
      // Drop specks (islets) smaller than the tolerance squared.
      .filter((p) => {
        let s = 0;
        const r = p[0]!;
        for (let i = 0; i < r.length; i++) s += r[i]![0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * r[i]![1];
        return Math.abs(s / 2) > tol * tol * 4;
      });
    result = toAreaGeometry(planar, frame);
    if (!result || countPositions(result) <= maxPositions) break;
    tol *= 2;
  }
  return result;
}

export function parseNominatimAreas(list: readonly NominatimArea[]): OsmArea[] {
  const out: OsmArea[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    const type = OSM_TYPES[r.osm_type ?? ''];
    const g = r.geojson;
    if (!type || !r.osm_id || !g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) continue;
    const k = `${type}/${r.osm_id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const light = lightenArea(g as Polygon | MultiPolygon);
    if (!light) continue;
    const cls = r.category ?? r.class;
    out.push({
      osmType: type,
      osmId: r.osm_id,
      name: r.name || r.display_name?.split(',')[0] || k,
      category: cls && r.type ? `${cls}=${r.type}` : null,
      ...(r.display_name ? { description: r.display_name } : {}),
      geometry: light,
    });
  }
  return out;
}

export function nominatimAreaUrl(baseUrl: string, q: string, lang?: string): string {
  const p = new URLSearchParams({
    q: q.trim(),
    format: 'jsonv2',
    polygon_geojson: '1',
    // Server-side simplification (degrees): ~10 m, light enough for a neighbourhood.
    polygon_threshold: '0.0001',
    limit: '8',
  });
  if (lang) p.set('accept-language', lang);
  return `${baseUrl}/search?${p}`;
}

// ------------------------------------------------------------------ client calls

/** Areas by name. Nominatim's policy forbids search-as-you-type: call this on submit only. */
export async function searchAreas(osm: OsmClient, q: string, lang?: string, signal?: AbortSignal): Promise<OsmArea[]> {
  if (!q.trim()) return [];
  const list = await osm.http.getJson<NominatimArea[]>(
    { service: 'nominatim', url: nominatimAreaUrl(osm.endpoints.nominatim, q, lang), ttlMs: 7 * 24 * 3600_000 },
    signal ? { signal } : {},
  );
  return parseNominatimAreas(Array.isArray(list) ? list : []);
}

export type { LatLon };
