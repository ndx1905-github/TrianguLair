import { describe, expect, it } from 'vitest';

import { resolveTap } from './tapPriority';

const poi = { name: 'Chez Paul' };

describe('resolveTap: my places, then base-map places, then my zones', () => {
  it('a restaurant of the base map inside my zone: the restaurant', () => {
    expect(resolveTap({ shape: 'zone-1', onShapeEdge: false, poi })).toEqual({ kind: 'poi', poi });
  });
  it('an empty spot inside my zone: the zone', () => {
    expect(resolveTap({ shape: 'zone-1', onShapeEdge: false, poi: null })).toEqual({ kind: 'shape', id: 'zone-1' });
  });
  it('the zone outline wins over a base-map place beside it', () => {
    expect(resolveTap({ shape: 'zone-1', onShapeEdge: true, poi })).toEqual({ kind: 'shape', id: 'zone-1' });
  });
  it('a line zone (street) with a shop along it: the shop; elsewhere on the line: the line', () => {
    expect(resolveTap({ shape: 'street-1', onShapeEdge: false, poi })).toEqual({ kind: 'poi', poi });
    expect(resolveTap({ shape: 'street-1', onShapeEdge: false, poi: null })).toEqual({ kind: 'shape', id: 'street-1' });
  });
  it('outside any zone: the place, else the map', () => {
    expect(resolveTap({ shape: null, onShapeEdge: false, poi })).toEqual({ kind: 'poi', poi });
    expect(resolveTap({ shape: null, onShapeEdge: false, poi: null })).toEqual({ kind: 'map' });
  });
});
