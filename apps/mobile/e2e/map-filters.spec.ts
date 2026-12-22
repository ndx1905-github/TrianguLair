import type { Page } from '@playwright/test';
import { demo, expect, jump, openFilters, openMap, openPin, test } from './helpers';

/** The pin of a demo place, after centering the map on it (zoom 16: no clusters). */
async function pinAt(page: Page, n: number, lat: number, lon: number) {
  await jump(page, lat, lon, 16);
  const pin = page.locator(`[data-pin-id="${demo(n)}"]`);
  await expect(pin).toBeAttached();
  return pin;
}

test('first launch shows the demo map', async ({ page }) => {
  await openMap(page);
  await openFilters(page);
  await expect(page.getByTestId('map')).toBeVisible();
  // The 15 demo places (plus the fixture-mode saves) are counted by the filter bar.
  await expect(page.getByTestId('filter-count')).toHaveText(/\b1[5-9] places\b/);
  // Zoomed in on the Marais: the demo pin of the Marché des Enfants Rouges is drawn.
  await expect(await pinAt(page, 12, 48.8628, 2.3618)).toBeVisible();
  // Spec "Base map": "OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors" and "Report an error".
  const attribution = page.getByTestId('map-attribution');
  await expect(attribution).toContainText('OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors');
  await expect(attribution.getByRole('link', { name: 'Report an error' })).toBeVisible();
  if (process.env['E2E_SHOTS']) await page.screenshot({ path: 'docs/phone-map-attribution.png' });
});

/**
 * Centers the map on a demo place outside the filter (zoom 16: no clusters): the filter bar
 * still counts it among the places in view, but its pin is not drawn.
 */
async function noPinAt(page: Page, n: number, lat: number, lon: number) {
  await jump(page, lat, lon, 16);
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ of [1-9]\d* places?$/);
  await expect(page.locator(`[data-pin-id="${demo(n)}"]`)).toHaveCount(0);
}

/** The places the filter bar counts: "13 of 1130 places". */
async function filterCount(page: Page): Promise<{ matching: number; total: number }> {
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ of \d+ places$/);
  const [matching, total] = ((await page.getByTestId('filter-count').textContent()) ?? '').match(/\d+/g)!.map(Number);
  return { matching: matching!, total: total! };
}

test('filter by tag: only the matching places are on the map', async ({ page }) => {
  await openMap(page);
  await openFilters(page);
  await page.getByTestId('filter-tag-Bar').click();
  await filterCount(page);
  // Le Baron Rouge is a bar; Du Pain et des Idées is not: it leaves the map.
  await expect(await pinAt(page, 6, 48.8496, 2.3782)).not.toHaveAttribute('data-greyed', '1');
  await noPinAt(page, 1, 48.8713, 2.3633);
  await expect(page.locator('[data-pin-id][data-greyed]')).toHaveCount(0);
  await page.getByTestId('filter-clear').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ places?$/);
  await expect(page.locator(`[data-pin-id="${demo(1)}"]`)).toBeAttached();
  await expect(page.locator(`[data-pin-id="${demo(1)}"]`)).not.toHaveAttribute('data-greyed', '1');
});

test('with a filter, the bubbles and pins drawn are exactly the matching places', async ({ page }) => {
  await openMap(page);
  await openFilters(page);
  await page.getByTestId('filter-tag-Bar').click();
  const { matching, total } = await filterCount(page);
  expect(matching).toBeGreaterThan(0);
  expect(matching).toBeLessThan(total);
  // Zoomed out over Paris: every demo place in view, grouped.
  for (const zoom of [11, 13]) {
    await jump(page, 48.865, 2.358, zoom);
    await expect(page.locator('[data-pin-id], [data-cluster-id]').first()).toBeAttached();
    const counts = await page.evaluate(() => ({
      bubbles: [...document.querySelectorAll<HTMLElement>('[data-cluster-id]')].reduce((s, e) => s + Number(e.textContent), 0),
      pins: document.querySelectorAll('[data-pin-id]').length,
      greyed: document.querySelectorAll('[data-pin-id][data-greyed]').length,
    }));
    expect(counts.greyed).toBe(0);
    expect(counts.bubbles + counts.pins).toBe(matching);
  }
});

test('with a filter, the open card’s place stays on the map, above the others', async ({ page }) => {
  await openMap(page);
  // Du Pain et des Idées (not a bar) opened first, then the "Bar" filter.
  await openPin(page, demo(1), 48.8713, 2.3633);
  // Zoomed out, the card still open (the filter bar offers the tags of the places in view).
  await jump(page, 48.865, 2.358, 13);
  const toggle = page.getByTestId('filter-toggle').filter({ visible: true });
  await toggle.click();
  await page.getByTestId('filter-tag-Bar').click();
  await filterCount(page);
  await toggle.click();
  await expect(page.getByTestId('place-card')).toBeVisible();
  // The bars around (the selected one is never in a bubble).
  const selected = page.locator(`[data-pin-id="${demo(1)}"]`);
  await expect(selected).toBeAttached();
  await expect(selected).toHaveAttribute('data-greyed', '1');
  await expect(page.locator('[data-pin-id][data-greyed]')).toHaveCount(1);
  const top = Number(await selected.evaluate((e) => getComputedStyle(e).zIndex));
  const others = await page.evaluate(
    (id) => [...document.querySelectorAll<HTMLElement>('[data-pin-id], [data-cluster-id]')].filter((e) => e.dataset.pinId !== id).map((e) => Number(getComputedStyle(e).zIndex)),
    demo(1),
  );
  expect(others.length).toBeGreaterThan(0);
  expect(others.every(Number.isFinite)).toBe(true);
  expect(top).toBeGreaterThan(Math.max(...others));
  // The card closed: it leaves the map too.
  await page.getByTestId('card-close').click();
  await expect(selected).toHaveCount(0);
});

test('filter by "open now"', async ({ page }) => {
  await openMap(page);
  await openFilters(page);
  await page.getByTestId('filter-criterion-openNow').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ of \d+ places$/);
  // Friday 18:30: New Morning opens at 19:30, Du Pain et des Idées closes at 19:30.
  await noPinAt(page, 8, 48.8723, 2.3532);
  await expect(await pinAt(page, 1, 48.8713, 2.3633)).not.toHaveAttribute('data-greyed', '1');
});
