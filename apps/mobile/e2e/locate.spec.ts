/** "Center on me" on web (expo-location: the browser's geolocation); Android uses modules/tl-location. */
import { expect, openMap, test } from './helpers';

const LYON = { latitude: 45.76404, longitude: 4.83566 };

async function center(page: import('@playwright/test').Page): Promise<[number, number]> {
  return page.evaluate(() => {
    const c = (window as unknown as { __tlMap: { getCenter(): { lat: number; lng: number } } }).__tlMap.getCenter();
    return [Math.round(c.lat * 1000) / 1000, Math.round(c.lng * 1000) / 1000] as [number, number];
  });
}

test.describe('allowed', () => {
  test.use({ geolocation: LYON, permissions: ['geolocation'] });

  test('center on me moves the map to the position', async ({ page }) => {
    await openMap(page);
    expect(await center(page)).not.toEqual([45.764, 4.836]);
    await page.getByTestId('locate-me').click();
    await expect.poll(() => center(page), { timeout: 20_000 }).toEqual([45.764, 4.836]);
    // The first request comes with one line on what the position is for; no help needed.
    await expect(page.getByTestId('locate-notice')).toContainText('only to center the map');
    await expect(page.getByTestId('location-help')).toHaveCount(0);
  });
});

test.describe('refused', () => {
  test.use({ permissions: [] });

  test('center on me explains when the position may not be used: this browser\'s steps, « Try again »', async ({ page }) => {
    await openMap(page);
    const before = await center(page);
    await page.getByTestId('locate-me').click();
    const help = page.getByTestId('location-help');
    await expect(help).toBeVisible({ timeout: 20_000 });
    // A desktop browser: the site information icon, nothing about phones.
    await expect(help).toHaveAttribute('data-help', 'desktop');
    await expect(page.getByTestId('location-help-1')).toContainText('site information');
    expect(await center(page)).toEqual(before);
    // It stays until « Try again » or « Close ».
    await page.waitForTimeout(7000);
    await expect(help).toBeVisible();
    await page.getByTestId('location-help-retry').click();
    await expect(help).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('location-help-close').click();
    await expect(help).toHaveCount(0);
  });
});

test.describe('refused on an iPhone', () => {
  test.use({
    permissions: [],
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  });

  test('the steps of Safari on an iPhone only', async ({ page }) => {
    await openMap(page);
    await page.getByTestId('locate-me').click();
    const help = page.getByTestId('location-help');
    await expect(help).toHaveAttribute('data-help', 'ios-safari', { timeout: 20_000 });
    await expect(help).toContainText('Location Services');
    await expect(help).not.toContainText('Chrome');
  });
});
