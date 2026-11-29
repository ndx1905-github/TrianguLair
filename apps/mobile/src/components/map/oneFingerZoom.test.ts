import { describe, expect, it } from 'vitest';

import { ONE_FINGER_ZOOM_RATE, slideUpZoomsIn } from './oneFingerZoom';

describe('one-finger zoom direction (web)', () => {
  it('reverses maplibre-gl’s tap-drag zoom only (not the pinch)', () => {
    const rates: (number | undefined)[] = [];
    const pinch: (number | undefined)[] = [];
    const map = { touchZoomRotate: { _tapDragZoom: { setZoomRate: (r?: number) => rates.push(r) }, setZoomRate: (r?: number) => pinch.push(r) } };
    expect(slideUpZoomsIn(map)).toBe(true);
    expect(rates).toEqual([ONE_FINGER_ZOOM_RATE]);
    expect(ONE_FINGER_ZOOM_RATE).toBeLessThan(0);
    expect(pinch).toEqual([]);
  });

  it('says so when maplibre-gl no longer has that handler', () => {
    expect(slideUpZoomsIn({})).toBe(false);
    expect(slideUpZoomsIn({ touchZoomRotate: {} })).toBe(false);
  });

  it('maplibre-gl 6 still has it, with the formula this relies on', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync(require.resolve('maplibre-gl/dist/maplibre-gl-dev.mjs'), 'utf8'));
    expect(src).toContain('const dist = newSwipePoint.y - this._swipePoint.y;');
    expect(src).toContain('zoomDelta: dist / 128 * this._zoomRate');
    expect(src).toContain('this._tapDragZoom.setZoomRate(zoomRate);');
  });
});
