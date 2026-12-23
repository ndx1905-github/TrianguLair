/**
 * Zooming inside one of my zones does not open it (tapDeferral.ts): a double-tap, a one-finger
 * zoom (tap, then hold and slide) or a desktop double-click inside a zone zooms the map and shows
 * no zone card; a single tap still opens it, once the double-tap window has passed.
 */
import type { CDPSession, Page } from '@playwright/test';

import { collapseFilters, expect, jump, mapPoint, openMap, tapMap, test } from './helpers';

const zoomOf = (page: Page) => page.evaluate(() => (window as unknown as { __tlMap: { getZoom(): number } }).__tlMap.getZoom());
const idle = (page: Page) =>
  expect.poll(() => page.evaluate(() => (window as unknown as { __tlMap: { isMoving(): boolean } }).__tlMap.isMoving())).toBe(false);

/** One finger: down at (x, y), then each move, then up, with pauses (ms) between steps. */
async function finger(cdp: CDPSession, page: Page, steps: ({ x: number; y: number; wait?: number } | 'up')[]) {
  let down = false;
  for (const s of steps) {
    if (s === 'up') {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      down = false;
      continue;
    }
    await cdp.send('Input.dispatchTouchEvent', { type: down ? 'touchMove' : 'touchStart', touchPoints: [{ x: s.x, y: s.y }] });
    down = true;
    if (s.wait) await page.waitForTimeout(s.wait);
  }
}

const CENTER: [number, number] = [48.858, 2.35675];
/** A spot inside the zone, away from its badge. */
const INSIDE: [number, number] = [48.8586, 2.3556];

test.describe('touch screens', () => {
  test.use({ hasTouch: true });

  test('inside a zone: double-tap, one-finger zoom and double-click zoom without opening it; a single tap opens it', async ({ page }) => {
    await openMap(page);
    // A large zone of mine (drawn by points; the drawing map takes every tap as a corner, at once).
    await page.getByTestId('open-add').click();
    await page.getByTestId('open-new-zone').click();
    await expect(page.getByTestId('zone-panel')).toBeVisible();
    await jump(page, 48.8572, 2.3567, 15.4);
    const corners: [number, number][] = [
      [48.8592, 2.3543],
      [48.8592, 2.3592],
      [48.8569, 2.3592],
      [48.8569, 2.3543],
    ];
    for (const [lat, lon] of [...corners, corners[0]!]) await tapMap(page, lat, lon);
    await page.getByTestId('zone-next').click();
    await page.getByTestId('zone-name').fill('Quick zoom zone');
    await page.getByTestId('zone-save').click();
    const card = page.getByTestId('zone-card');
    await expect(card).toBeVisible();
    await page.getByTestId('card-close').click();
    await expect(card).toBeHidden();
    await collapseFilters(page);
    const cdp = await page.context().newCDPSession(page);

    const at = async () => {
      await jump(page, CENTER[0], CENTER[1], 16);
      await idle(page);
      await page.waitForTimeout(600);
      return mapPoint(page, INSIDE[0], INSIDE[1]);
    };

    // Double-tap: zooms in, no zone card.
    let p = await at();
    await finger(cdp, page, [{ ...p, wait: 50 }, 'up']);
    await page.waitForTimeout(120);
    await finger(cdp, page, [{ ...p, wait: 50 }, 'up']);
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(16.5);
    await page.waitForTimeout(900);
    await expect(card).toBeHidden();

    // One-finger zoom (tap, then the finger back down, held and slid up): zooms in, no zone card.
    p = await at();
    await finger(cdp, page, [{ ...p, wait: 50 }, 'up']);
    await page.waitForTimeout(120);
    await finger(cdp, page, [...Array.from({ length: 12 }, (_, i) => ({ x: p.x, y: p.y - 8 * i, wait: i === 0 ? 150 : 30 })), 'up']);
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(16.2);
    await page.waitForTimeout(900);
    await expect(card).toBeHidden();

    // Desktop double-click: zooms in, no zone card.
    p = await at();
    await page.mouse.dblclick(p.x, p.y);
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(16.5);
    await page.waitForTimeout(900);
    await expect(card).toBeHidden();

    // A single tap: the zone, once the double-tap window has passed; the zoom unchanged.
    p = await at();
    await finger(cdp, page, [{ ...p, wait: 50 }, 'up']);
    await expect(card).toBeVisible();
    await expect(card).toContainText('Quick zoom zone');
    expect(await zoomOf(page)).toBeCloseTo(16, 1);
  });
});
