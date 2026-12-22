import type { Locator } from '@playwright/test';
import { expect, mapStyleName as styleName, openMap, test } from './helpers';

const bg = (l: Locator) => l.evaluate((e) => getComputedStyle(e).backgroundColor);
const DARK_SURFACE = 'rgb(22, 27, 34)'; // colors.ts dark.surface #161B22
const LIGHT_SURFACE = 'rgb(255, 255, 255)';

test('switch to French', async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId('filter-toggle')).toContainText('Filters');
  // Web forces the language with ?lang= (the device language otherwise).
  await openMap(page, '/?lang=fr');
  await expect(page.getByTestId('filter-toggle')).toContainText('Filtres');
  await expect(page.getByTestId('open-search')).toContainText('Rechercher');
  await expect(page.getByTestId('tab-map')).toContainText('Carte');
  await expect(page.getByTestId('view-list')).toContainText('Liste');
  await expect(page.getByTestId('tab-friends')).toContainText('Amis et listes');
  await page.getByTestId('filter-toggle').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/\d+ lieux/);
  await page.getByTestId('filter-toggle').click();
  // The press can be cancelled by a banner moving the map's buttons (closure check): retry it.
  await expect(async () => {
    if (!(await page.getByTestId('candidates').isVisible())) {
      if (!(await page.getByTestId('add-place').isVisible())) await page.getByTestId('open-add').click();
      await page.getByTestId('add-place').click();
    }
    await expect(page.getByTestId('candidates')).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Ajouter un lieu' })).toBeVisible();
  await expect(page.getByText('Déjà dans mes lieux').first()).toBeVisible();
});

test.describe('dark mode', () => {
  test.use({ colorScheme: 'dark' });

  test('follows the system setting: dark UI and dark base map', async ({ page }) => {
    await openMap(page);
    await expect.poll(() => styleName(page)).toBe('triangulair-dark');
    await expect.poll(() => bg(page.getByTestId('filter-bar'))).toBe(DARK_SURFACE);
    await expect(page.locator('[data-pin-id]').first()).toBeAttached();
  });
});

test('the theme, in Settings › Map & display, switches light and dark', async ({ page }) => {
  await openMap(page);
  // No theme button on the map any more.
  await expect(page.getByTestId('theme-toggle')).toHaveCount(0);
  const bar = page.getByTestId('filter-bar');
  await expect.poll(() => bg(bar)).toBe(LIGHT_SURFACE);
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('settings-section-display').click();
  const theme = page.getByTestId('settings-theme');
  await theme.getByText('Dark', { exact: true }).click();
  await page.getByTestId('back').click();
  await page.getByTestId('tab-map').click();
  await expect.poll(() => bg(bar)).toBe(DARK_SURFACE);
  // The base map follows the app theme, not only the system one.
  await expect.poll(() => styleName(page)).toBe('triangulair-dark');
  // The browser's bars (iPhone status bar of a Home Screen app) follow the app theme too.
  await expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => (m as HTMLMetaElement).content)))
    .toEqual(expect.arrayContaining(['#0B0F14']));
  await expect(page.locator('[data-pin-id]').first()).toBeAttached();
});
