/**
 * Street zones (lines): their coordinates and length. Zones made of street
 * segments can no longer be created, but those saved earlier are still shown,
 * measured and used as list filters. Pure, unit-tested.
 */
import type { LineString, MultiLineString } from 'geojson';

import type { LatLon } from '../components/map/types';
import { dist, localFrame } from './geo';

/** Lines of a street zone geometry, as coordinates. */
export function linesOf(g: LineString | MultiLineString): LatLon[][] {
  const lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
  return lines.map((l) => l.map(([lon, lat]) => ({ lat: lat!, lon: lon! })));
}

/** Length of lines in metres. */
export function linesLengthM(lines: readonly (readonly LatLon[])[]): number {
  let total = 0;
  for (const l of lines) {
    if (l.length < 2) continue;
    const f = localFrame(l[0]!);
    for (let i = 0; i + 1 < l.length; i++) total += dist(f.toXY(l[i]!), f.toXY(l[i + 1]!));
  }
  return total;
}
