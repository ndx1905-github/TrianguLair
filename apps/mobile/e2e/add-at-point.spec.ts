import type { CDPSession, Page } from '@playwright/test';
import { collapseFilters, expect, jump, longPressMap, mapPoint, openMap, test } from './helpers';

const NAME = 'Le Comptoir des Archives';

/** Current zoom of the map. */
const zoomOf = (page: Page) => page.evaluate(() => (window as unknown as { __tlMap: { getZoom(): number } }).__tlMap.getZoom());

test('a single tap on the map adds nothing; a double click zooms in', async ({ page }) => {
  await openMap(page);
  await collapseFilters(page);
  await jump(page, 48.8594, 2.3624, 16);
  const { x, y } = await mapPoint(page, 48.8597, 2.3618);
  await page.mouse.click(x, y);
  await page.waitForTimeout(800);
  await expect(page).not.toHaveURL(/\/add/);
  await expect(page.getByTestId('drop-point')).toHaveCount(0);

  await page.mouse.dblclick(x, y);
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(16.5);
  await page.waitForTimeout(500);
  await expect(page).not.toHaveURL(/\/add/);
});

test('a right click on the map adds a place there too', async ({ page }) => {
  await openMap(page);
  await collapseFilters(page);
  await jump(page, 48.8594, 2.3624, 17);
  const { x, y } = await mapPoint(page, 48.8597, 2.3618);
  await page.mouse.click(x, y, { button: 'right' });
  await expect(page.getByTestId('drop-point')).toHaveText('Create a point here');
});

test('a long press on the map: the places around that spot, by distance and category, or a new point', async ({ page }) => {
  await openMap(page);
  await collapseFilters(page);
  await jump(page, 48.8594, 2.3624, 17);
  // A long press on an empty spot lists the places around it.
  await longPressMap(page, 48.8597, 2.3618);

  // The list comes first, with "Create a point here" on top; no form yet.
  await expect(page.getByTestId('drop-point')).toHaveText('Create a point here');
  await expect(page.getByTestId('manual-name')).toHaveCount(0);
  const list = page.getByTestId('candidates');
  await expect(list.getByTestId(`candidate-${NAME}`)).toBeVisible();

  // Nearest first.
  const dists = await list.locator('[data-testid^="candidate-"]').evaluateAll((rows) =>
    rows.map((r) => {
      const t = (r.textContent ?? '').match(/(\d+(?:[.,]\d+)?)\s*(k?m)\b/);
      return t ? Number(t[1]!.replace(',', '.')) * (t[2] === 'km' ? 1000 : 1) : NaN;
    }),
  );
  const known = dists.filter((d) => !Number.isNaN(d));
  expect(known.length).toBeGreaterThan(1);
  expect([...known].sort((a, b) => a - b)).toEqual(known);

  // Filter by category: only that category is left; "All" brings everything back.
  const chips = page.getByTestId('nearby-categories').locator('[data-testid^="nearby-category-"]');
  await expect(chips.first()).toBeVisible();
  const total = await list.locator('[data-testid^="candidate-"]').count();
  await chips.nth(1).click();
  const filtered = await list.locator('[data-testid^="candidate-"]').count();
  expect(filtered).toBeGreaterThan(0);
  expect(filtered).toBeLessThan(total);
  await page.getByTestId('nearby-category-all').click();
  await expect(list.locator('[data-testid^="candidate-"]')).toHaveCount(total);

  // Picking an existing place opens its form (or its card when already mine); back returns to the list.
  await page.getByTestId('drop-point').click();
  await expect(page.getByTestId('manual-name')).toBeVisible();
  await page.getByTestId('back').first().click();
  await expect(page.getByTestId('drop-point')).toBeVisible();
});

test.describe('touch screens', () => {
  test.use({ hasTouch: true });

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

  test('a finger held still adds a place; tap then hold and slide zooms (one-finger zoom: up zooms in, down zooms out)', async ({ page }) => {
    await openMap(page);
    await collapseFilters(page);
    await jump(page, 48.8594, 2.3624, 16);
    const { x, y } = await mapPoint(page, 48.8597, 2.3618);
    const cdp = await page.context().newCDPSession(page);

    // Tap, then the finger back down, held and slid UP: zooms in, adds nothing.
    const slide = async (dy: number) => {
      await finger(cdp, page, [{ x, y, wait: 60 }, 'up']);
      await page.waitForTimeout(120);
      const steps = Array.from({ length: 12 }, (_, i) => ({ x, y: y + dy * i, wait: i === 0 ? 650 : 30 }));
      await finger(cdp, page, [...steps, 'up']);
    };
    await slide(-10);
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(16.3);
    await page.waitForTimeout(600);
    await expect(page.getByTestId('drop-point')).toHaveCount(0);
    // Slid DOWN: zooms out.
    const before = await zoomOf(page);
    await page.waitForTimeout(400);
    await slide(10);
    await expect.poll(() => zoomOf(page)).toBeLessThan(before - 0.3);
    await page.waitForTimeout(600);
    await expect(page.getByTestId('drop-point')).toHaveCount(0);

    // A finger held still (once the zoom has settled): the places around that spot.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __tlMap: { isMoving(): boolean; isZooming(): boolean } }).__tlMap.isMoving()))
      .toBe(false);
    await page.waitForTimeout(600);
    await finger(cdp, page, [{ x, y, wait: 900 }, 'up']);
    await expect(page.getByTestId('drop-point')).toHaveText('Create a point here');
  });
});
