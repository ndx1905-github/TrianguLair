import { describe, expect, it } from 'vitest';

import { MARKER_Z, clusterZIndex, orderedMarkers, pinZIndex } from './markerOrder';
import type { MapCluster, MapPin } from './types';

const pin = (id: string, greyed: boolean): MapPin => ({ id, lat: 48.86, lon: 2.35, label: id, colors: ['#EF4444'], iconPath: 'M0 0', faded: false, greyed });
const cluster = (id: string, color: string | null): MapCluster => ({ id, lat: 48.86, lon: 2.35, count: 3, color, label: id });

describe('stacking order of the markers', () => {
  it('selected, then matching (bubbles, pins), then greyed (bubbles, pins); never 0', () => {
    const z = [
      pinZIndex(pin('s', true), true),
      clusterZIndex(cluster('c', '#EF4444')),
      pinZIndex(pin('p', false), false),
      clusterZIndex(cluster('g', null)),
      pinZIndex(pin('q', true), false),
    ];
    expect(z).toEqual([...z].sort((a, b) => b - a));
    expect(new Set(z).size).toBe(z.length);
    expect(Math.min(...Object.values(MARKER_Z))).toBeGreaterThan(0);
    // The screenshot's case: a grey bubble under a coloured pin.
    expect(clusterZIndex(cluster('g', null))).toBeLessThan(pinZIndex(pin('p', false), false));
  });

  it('lists the markers bottom first, stable within a tier', () => {
    const order = orderedMarkers(
      [pin('a', false), pin('b', true), pin('sel', true), pin('c', false)],
      [cluster('grey', null), cluster('red', '#EF4444'), cluster('grey2', null)],
      'sel',
    ).map((m) => (m.kind === 'pin' ? m.pin.id : m.cluster.id));
    expect(order).toEqual(['b', 'grey', 'grey2', 'a', 'c', 'red', 'sel']);
  });
});
