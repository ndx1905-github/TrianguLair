/**
 * The web build keeps its database in IndexedDB: a save that fails is shown (with Retry and a
 * download of the changes kept in memory), and saved places that cannot be read are never replaced
 * by an empty database (an error with Retry instead).
 */
import { autostart, expect, manageCard, openMap, test } from './helpers';

test('a failed save is shown, the changes are kept, Retry saves them', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __tlFailPut?: boolean };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (w.__tlFailPut && this.name === 'files') throw new DOMException('Simulated full storage', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await openMap(page);
  await page.getByTestId('open-list').click();
  const row = page.locator('[data-testid^="row-"]').filter({ hasNotText: 'Favorite' }).first();
  const name = (await row.getAttribute('data-testid'))!.slice('row-'.length);
  await row.click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await manageCard(card);
  await page.waitForTimeout(1500); // what opening the card wrote is saved
  await page.evaluate(() => {
    (window as unknown as { __tlFailPut?: boolean }).__tlFailPut = true;
  });
  await card.getByTestId('status').getByRole('radio', { name: 'Favorite' }).click();

  const prompt = page.getByTestId('save-failed');
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('Your latest changes could not be saved in this browser');
  const download = page.waitForEvent('download');
  await page.getByTestId('save-failed-download').click();
  expect((await download).suggestedFilename()).toMatch(/^triangulair-unsaved-.*\.sqlite$/);

  // Storage works again: Retry saves, the prompt goes, the change survives a reload.
  await page.evaluate(() => {
    (window as unknown as { __tlFailPut?: boolean }).__tlFailPut = false;
  });
  await page.getByTestId('save-failed-retry').click();
  await expect(prompt).toHaveCount(0);
  await page.goto(autostart('/list'));
  await expect(page.getByTestId(`row-${name}`)).toContainText('Favorite');
});

test('saved places that cannot be read are not replaced: an error, and Retry opens them', async ({ page }) => {
  await openMap(page);
  await page.waitForTimeout(1500);
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) {
      if (this.name === 'files' && !sessionStorage.getItem('tl-read-ok')) throw new DOMException('Simulated read failure', 'UnknownError');
      return get.apply(this, args);
    };
  });
  await page.goto(autostart('/list'));
  const gate = page.getByTestId('data-gate');
  await expect(gate).toContainText('Your places could not be opened on this device. Nothing was replaced');
  await page.evaluate(() => sessionStorage.setItem('tl-read-ok', '1'));
  await page.getByTestId('data-retry').click();
  await expect(page.getByTestId('place-list')).toBeVisible();
  await expect(page.locator('[data-testid^="row-"]').first()).toBeVisible();
});
