import { expression } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';

import { EMPHASIS_FILL, SHAPE_LAYERS, shapeBeforeId, shapeLayers, shapesToGeoJSON, ZONE_FILL_STOPS, type MapShape, type ShapeStyle } from './shapes';

type Paint = Record<string, unknown>;
const layer = (layers: ReturnType<typeof shapeLayers>, id: string) => layers.find((l) => l.id === id)!;

/** Evaluates a layer's paint property for one shape at a zoom (and hover state), as MapLibre would. */
function paintOf(layers: ReturnType<typeof shapeLayers>, id: string, prop: string, s: Partial<MapShape> & { style: ShapeStyle }, zoom = 14, hover = false): number {
  const l = layer(layers, id);
  const spec = { type: 'number', expression: { interpolated: true, parameters: ['zoom', 'feature', 'feature-state'] }, 'property-type': 'data-driven' };
  const parsed = expression.createExpression((l.paint as Paint)[prop], spec as never);
  if (parsed.result !== 'success') throw new Error(JSON.stringify(parsed.value));
  const shape: MapShape = { id: 'z', geometry: { type: 'Polygon', coordinates: [] }, color: '#123456', ...s };
  const f = shapesToGeoJSON([shape]).features[0]!;
  const feature = { type: 'Polygon', properties: f.properties, id: f.id } as never;
  return parsed.value.evaluate({ zoom }, feature, { hover });
}

const light = shapeLayers(false);
const dark = shapeLayers(true);
const web = shapeLayers(false, true);

describe('zone layers: subtle by default', () => {
  it('same layers, in the same order, in both themes and on the web', () => {
    const ids = SHAPE_LAYERS.map((l) => l.id);
    expect(dark.map((l) => l.id)).toEqual(ids);
    expect(web.map((l) => l.id)).toEqual(ids);
    expect(ids[0]).toBe('tl-fill');
  });

  it('a faint fill that fades out when zoomed in close, a little denser in dark mode', () => {
    expect(paintOf(light, 'tl-fill', 'fill-opacity', { style: 'zone' }, 10)).toBeCloseTo(0.08);
    expect(paintOf(light, 'tl-fill', 'fill-opacity', { style: 'zone' }, 15)).toBeCloseTo(0.06);
    expect(paintOf(light, 'tl-fill', 'fill-opacity', { style: 'zone' }, 18)).toBeCloseTo(0.03);
    expect(paintOf(dark, 'tl-fill', 'fill-opacity', { style: 'zone' }, 10)).toBeCloseTo(0.1);
    expect(paintOf(dark, 'tl-fill', 'fill-opacity', { style: 'zone' }, 18)).toBeCloseTo(0.04);
    expect(ZONE_FILL_STOPS.light[0]).toBeLessThan(ZONE_FILL_STOPS.dark[0]);
    // Painted zones a little lighter still; greyed (outside the filter) fades further.
    expect(paintOf(light, 'tl-fill', 'fill-opacity', { style: 'blurred' }, 10)).toBeCloseTo(0.064);
    expect(paintOf(light, 'tl-fill', 'fill-opacity', { style: 'zone', greyed: true }, 10)).toBeCloseTo(0.032);
  });

  it('a thin, half-opaque outline; streets as thin lines', () => {
    expect(paintOf(light, 'tl-outline', 'line-width', { style: 'zone' })).toBe(1.25);
    expect(paintOf(light, 'tl-outline', 'line-opacity', { style: 'zone' })).toBeCloseTo(0.5);
    expect(paintOf(light, 'tl-street-center', 'line-width', { style: 'street' })).toBe(2);
    expect(paintOf(light, 'tl-street-center', 'line-opacity', { style: 'street' })).toBeCloseTo(0.6);
    expect(paintOf(light, 'tl-street-wide', 'line-opacity', { style: 'street' })).toBeCloseTo(0.08);
    expect(paintOf(light, 'tl-blur-inner', 'line-opacity', { style: 'blurred' })).toBeCloseTo(0.16);
  });

  it('the selected zone gets the stronger look, also when zoomed in', () => {
    expect(paintOf(light, 'tl-fill', 'fill-opacity', { style: 'zone', selected: true }, 18)).toBeCloseTo(0.03 + EMPHASIS_FILL.light);
    expect(paintOf(dark, 'tl-fill', 'fill-opacity', { style: 'zone', selected: true }, 10)).toBeCloseTo(0.1 + EMPHASIS_FILL.dark);
    expect(paintOf(light, 'tl-outline', 'line-width', { style: 'zone', selected: true })).toBe(2.5);
    expect(paintOf(light, 'tl-outline', 'line-opacity', { style: 'zone', selected: true })).toBeCloseTo(0.9);
    expect(paintOf(light, 'tl-street-center', 'line-opacity', { style: 'street', selected: true })).toBeCloseTo(1);
  });

  it('on the web, the hovered zone too (feature-state); not in the native layers', () => {
    expect(paintOf(web, 'tl-outline', 'line-width', { style: 'zone' }, 14, true)).toBe(2.5);
    expect(paintOf(web, 'tl-outline', 'line-width', { style: 'zone' }, 14, false)).toBe(1.25);
    expect(JSON.stringify(light)).not.toContain('feature-state');
  });

  it('the editor shapes keep their look', () => {
    expect(paintOf(light, 'tl-fill', 'fill-opacity', { style: 'draft' }, 18)).toBeCloseTo(0.22);
    expect(paintOf(light, 'tl-outline-dash', 'line-width', { style: 'draft' })).toBe(2.5);
    expect(paintOf(light, 'tl-street-center', 'line-opacity', { style: 'draft' })).toBe(1);
    expect(paintOf(light, 'tl-street-wide', 'line-opacity', { style: 'candidate' })).toBeCloseTo(0.16);
  });

  it('the fill goes under the base map’s names and places, the other layers on top', () => {
    expect(shapeBeforeId('tl-fill', 'poi-label')).toBe('poi-label');
    expect(shapeBeforeId('tl-fill', null)).toBeUndefined();
    expect(shapeBeforeId('tl-outline', 'poi-label')).toBeUndefined();
  });
});
