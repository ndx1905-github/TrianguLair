import { describe, expect, it } from 'vitest';

import { MARKER_Z, clusterZIndex, orderedMarkers, pinZIndex } from './markerOrder';
import type { MapCluster, MapPin } from './types';

const pin = (id: string, greyed = false): MapPin => ({ id, lat: 48.86, lon: 2.35, label: id, colors: ['#EF4444'], iconPath: 'M0 0', faded: false, greyed });
const cluster = (id: string): MapCluster => ({ id, lat: 48.86, lon: 2.35, count: 3, color: '#EF4444', label: id });

describe('stacking order of the markers', () => {
  it('selected (even greyed), then bubbles, then pins, then greyed pins (list previews); never 0', () => {
    const z = [pinZIndex(pin('s', true), true), clusterZIndex(), pinZIndex(pin('p'), false), pinZIndex(pin('q', true), false)];
    expect(z).toEqual([...z].sort((a, b) => b - a));
    expect(new Set(z).size).toBe(z.length);
    expect(Math.min(...Object.values(MARKER_Z))).toBeGreaterThan(0);
  });

  it('lists the markers bottom first, stable within a tier', () => {
    const order = orderedMarkers(
      [pin('a'), pin('out', true), pin('sel'), pin('c')],
      [cluster('red'), cluster('blue')],
      'sel',
    ).map((m) => (m.kind === 'pin' ? m.pin.id : m.cluster.id));
    expect(order).toEqual(['out', 'a', 'c', 'red', 'blue', 'sel']);
  });

  it('my favourites above the other pins, under the bubbles and the selected place', () => {
    const fav = { ...pin('fav'), favorite: true };
    expect(pinZIndex(fav, false)).toBeGreaterThan(pinZIndex(pin('p'), false));
    expect(pinZIndex(fav, false)).toBeLessThan(clusterZIndex());
    expect(pinZIndex({ ...fav, greyed: true }, false)).toBe(MARKER_Z.greyedPin);
    const order = orderedMarkers([fav, pin('a'), pin('sel')], [cluster('red')], 'sel').map((m) => (m.kind === 'pin' ? m.pin.id : m.cluster.id));
    expect(order).toEqual(['a', 'fav', 'red', 'sel']);
  });
});
