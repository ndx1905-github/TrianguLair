import type { Page } from '@playwright/test';
import { demo, expect, jump, openMap, openPin, test } from './helpers';

/** The pin of a demo place, after centering the map on it (zoom 16: no clusters). */
async function pinAt(page: Page, n: number, lat: number, lon: number) {
  await jump(page, lat, lon, 16);
  const pin = page.locator(`[data-pin-id="${demo(n)}"]`);
  await expect(pin).toBeAttached();
  return pin;
}

test('first launch shows the demo map', async ({ page }) => {
  await openMap(page);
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

test('filter by tag', async ({ page }) => {
  await openMap(page);
  await page.getByTestId('filter-tag-Bar').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ of \d+ places$/);
  // Le Baron Rouge is a bar; Du Pain et des Idées is not.
  await expect(await pinAt(page, 6, 48.8496, 2.3782)).not.toHaveAttribute('data-greyed', '1');
  await expect(await pinAt(page, 1, 48.8713, 2.3633)).toHaveAttribute('data-greyed', '1');
  await page.getByTestId('filter-clear').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ places?$/);
  await expect(page.locator(`[data-pin-id="${demo(1)}"]`)).not.toHaveAttribute('data-greyed', '1');
});

test('with a filter, coloured cluster bubbles count only the matching places', async ({ page }) => {
  await openMap(page);
  await page.getByTestId('filter-tag-Bar').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ of \d+ places$/);
  // Zoomed out over Paris: every demo place in view, grouped.
  await jump(page, 48.865, 2.358, 11);
  const [matching, total] = ((await page.getByTestId('filter-count').textContent()) ?? '').match(/\d+/g)!.map(Number);
  expect(matching).toBeLessThan(total!);
  await expect(page.locator('[data-cluster-id]').first()).toBeAttached();
  const counts = await page.evaluate(() => {
    const n = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].reduce((s, e) => s + Number(e.textContent), 0);
    return {
      coloured: n('[data-cluster-id][data-match="1"]'),
      faded: n('[data-cluster-id][data-match="0"]'),
      pins: document.querySelectorAll('[data-pin-id]:not([data-greyed])').length,
      greyedPins: document.querySelectorAll('[data-pin-id][data-greyed]').length,
    };
  });
  // What the coloured bubbles and pins say is what matches; the greyed places are counted apart.
  expect(counts.coloured + counts.pins).toBe(matching);
  expect(counts.coloured + counts.pins + counts.faded + counts.greyedPins).toBe(total);
});

test('with a filter, matching pins and bubbles are drawn above the greyed ones', async ({ page }) => {
  await openMap(page);
  await page.getByTestId('filter-tag-Bar').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ of \d+ places$/);
  /** The stacking (computed z-index) of the matching and greyed markers drawn. */
  const stacking = () =>
    page.evaluate(() => {
      const z = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].map((e) => Number(getComputedStyle(e).zIndex));
      return {
        matching: [...z('[data-cluster-id][data-match="1"]'), ...z('[data-pin-id]:not([data-greyed])')],
        greyed: [...z('[data-cluster-id][data-match="0"]'), ...z('[data-pin-id][data-greyed]')],
      };
    });
  for (const zoom of [11, 13, 14.5]) {
    await jump(page, 48.865, 2.358, zoom);
    await expect(page.locator('[data-pin-id], [data-cluster-id]').first()).toBeAttached();
    const { matching, greyed } = await stacking();
    expect(matching.length).toBeGreaterThan(0);
    expect(greyed.length).toBeGreaterThan(0);
    expect(matching.every(Number.isFinite) && greyed.every(Number.isFinite)).toBe(true);
    expect(Math.min(...matching)).toBeGreaterThan(Math.max(...greyed));
  }
  // The selected place above all: a greyed one, opened from its pin.
  await openPin(page, demo(1), 48.8713, 2.3633);
  // Zoomed out, the card still open: the others around (the selected one is never in a bubble).
  await jump(page, 48.865, 2.358, 13);
  await expect(page.getByTestId('place-card')).toBeVisible();
  const selected = page.locator(`[data-pin-id="${demo(1)}"]`);
  await expect(selected).toBeAttached();
  const top = Number(await selected.evaluate((e) => getComputedStyle(e).zIndex));
  const others = await page.evaluate(
    (id) => [...document.querySelectorAll<HTMLElement>('[data-pin-id], [data-cluster-id]')].filter((e) => e.dataset.pinId !== id).map((e) => Number(getComputedStyle(e).zIndex)),
    demo(1),
  );
  await expect(selected).toHaveAttribute('data-greyed', '1');
  expect(others.length).toBeGreaterThan(0);
  expect(top).toBeGreaterThan(Math.max(...others));
});

test('filter by "open now"', async ({ page }) => {
  await openMap(page);
  await page.getByTestId('filter-criterion-openNow').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ of \d+ places$/);
  // Friday 18:30: New Morning opens at 19:30, Du Pain et des Idées closes at 19:30.
  await expect(await pinAt(page, 8, 48.8723, 2.3532)).toHaveAttribute('data-greyed', '1');
  await expect(await pinAt(page, 1, 48.8713, 2.3633)).not.toHaveAttribute('data-greyed', '1');
});
