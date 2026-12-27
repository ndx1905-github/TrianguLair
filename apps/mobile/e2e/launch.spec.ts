/**
 * Opening the app lands on the map (src/nav/launch.ts): a reload, or a web app relaunched from the
 * Home Screen or the Dock, on Settings or What's new shows the map; links that target something
 * (an invitation, a notification tap) are kept, and so is an address followed in a browser tab.
 */
import type { Page } from '@playwright/test';

import { autostart, expect, test } from './helpers';

const onMap = (page: Page) => expect(page.getByTestId('filter-toggle').filter({ visible: true })).toBeVisible({ timeout: 30_000 });
const path = (page: Page) => new URL(page.url()).pathname;

test('a reload on Settings or What\'s new opens on the map', async ({ browser }) => {
  // Without the tests' fixed clock: it stands in for `performance`, which tells a reload apart.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
  await ctx.route('https://tiles.openfreemap.org/**', (r) => r.fulfill({ status: 404 }));
  const page = await ctx.newPage();
  await page.goto(autostart('/'));
  await onMap(page);
  await page.goto('/settings');
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.reload();
  await onMap(page);
  expect(path(page)).toBe('/');
  await page.goto('/whatsnew');
  await expect(page.getByTestId('whatsnew')).toBeVisible();
  await page.reload();
  await onMap(page);
  // A notification tap targets What's new: kept.
  await page.goto('/whatsnew?open=notification');
  await page.reload();
  await expect(page.getByTestId('whatsnew')).toBeVisible();
  await ctx.close();
});

test('an installed web app relaunched on Settings opens on the map; links still open', async ({ page }) => {
  await page.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => (q.includes('display-mode: standalone') ? ({ ...mm(q), matches: true, media: q } as MediaQueryList) : mm(q));
  });
  await page.goto(autostart('/'));
  await onMap(page);
  await page.goto('/settings/account');
  await onMap(page);
  expect(path(page)).toBe('/');
  await page.goto('/lists');
  await onMap(page);
  // Links that target something.
  await page.goto('/whatsnew?open=notification');
  await expect(page.getByTestId('whatsnew')).toBeVisible();
  // An invitation address (here without its secret: the « I have a link » screen).
  await page.goto('/i');
  await expect(page.getByTestId('open-screen')).toBeVisible({ timeout: 30_000 });
  expect(path(page)).not.toBe('/');
});
