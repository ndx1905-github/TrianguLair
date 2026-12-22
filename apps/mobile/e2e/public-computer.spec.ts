/**
 * A public or shared computer ("Keys kept in Nextcloud", src/session/memoryOnly.ts): a memory-only
 * session writes nothing to the browser (no IndexedDB database, no localStorage value, no service
 * worker), shows its bar with "Log out", and ends after inactivity. Fixture builds start it with
 * `?publicComputer=1` (`&lockAfter=<ms>` shortens the inactivity delay); on the Nextcloud app the
 * unlock screen's "Yes, public or shared" does the same.
 */
import { expect, openMap, test } from './helpers';

const stored = (page: import('@playwright/test').Page) =>
  page.evaluate(async () => ({
    databases: ((await indexedDB.databases?.()) ?? []).map((d) => d.name).filter((n) => n?.startsWith('triangulair')),
    local: Object.keys(localStorage).filter((k) => k.startsWith('triangulair:')),
    workers: (await navigator.serviceWorker?.getRegistrations?.())?.length ?? 0,
    mark: sessionStorage.getItem('triangulair:public-session'),
  }));

test('memory-only session: nothing kept in the browser, full editing, "Log out" leaves', async ({ page }) => {
  await openMap(page, '/?publicComputer=1');
  const bar = page.getByTestId('public-session');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('Public computer: nothing is kept in this browser');
  await expect(page.getByTestId('public-logout')).toHaveText('Log out');

  // An edit works (in memory, and to the storage when there is one).
  await page.getByTestId('tab-places').click();
  const row = page.locator('[data-testid^="row-"]').filter({ hasNotText: 'Favorite' }).first();
  await row.click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toBeVisible();
  await page.waitForTimeout(1500); // past the database's save delay

  expect(await stored(page)).toEqual({ databases: [], local: [], workers: 0, mark: '1' });

  // "Log out": memory dropped by leaving the page (the Nextcloud app goes to Nextcloud's logout).
  await page.getByTestId('public-logout').click();
  await page.waitForURL((u) => !u.search.includes('publicComputer'));
});

test('memory-only session ends after inactivity', async ({ page }) => {
  await openMap(page, '/?publicComputer=1&lockAfter=8000');
  await expect(page.getByTestId('public-session')).toContainText('Ends after 1 min without activity');
  // Activity keeps it open…
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Shift');
    await page.waitForTimeout(2000);
  }
  await page.keyboard.press('Shift');
  const since = Date.now();
  expect(page.url()).toContain('publicComputer');
  // …then, without activity, the session ends and the page is left.
  await page.waitForURL((u) => !u.search.includes('publicComputer'), { timeout: 20_000 });
  expect(Date.now() - since).toBeGreaterThan(6000);
});
