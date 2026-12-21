import { autostart, expect, openMap, test } from './helpers';

/** Boxes of two elements overlap (null: one is not on screen). */
async function overlap(a: { boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> }, b: typeof a): Promise<boolean> {
  const p = await a.boundingBox();
  const q = await b.boundingBox();
  if (!p || !q) return false;
  return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
}

test('a What\'s new entry about my place opens my place\'s card, never "Add to my places"', async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId('closure-notice')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('closure-notice-later').click();
  await page.getByTestId('open-whatsnew').click();
  await page.getByTestId('whatsnew-item-closure').click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toContainText('Chez Paulette');
  await expect(card).toContainText('In my places');
  await expect(card.getByTestId('add-to-mine')).toHaveCount(0);
  // Its existence is in doubt: plain links to check it before answering.
  await expect(card.getByTestId('card-check-google')).toBeVisible();
  await expect(card.getByTestId('card-check-osm')).toBeVisible();
});

test('a place of the base map that is already one of my places opens my card ("In my places")', async ({ page }) => {
  await openMap(page);
  const q = new URLSearchParams({ poi: '1', name: 'Trattoria Da Lucia', lat: '48.8591004', lon: '2.3621507', cat: 'amenity=restaurant', osm: 'node/9123456702' });
  await page.goto(autostart(`/add?${q.toString()}`));
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toContainText('Trattoria Da Lucia');
  await expect(card).toContainText('In my places');
  await expect(card.getByTestId('add-to-mine')).toHaveCount(0);
  await expect(page.getByTestId('add-form')).toHaveCount(0);
});

for (const vp of [{ width: 390, height: 844 }, { width: 375, height: 667 }]) {
  test(`iPhone ${vp.width}×${vp.height}, dark: the floating buttons never cover What's new, a sheet open or not`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize(vp);
    await openMap(page);
    await expect(page.getByTestId('closure-notice')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('closure-notice-later').click();
    const news = page.getByTestId('open-whatsnew').filter({ visible: true });
    await expect(news).toBeVisible();
    const controls = ['locate-me', 'open-list', 'open-add', 'open-new-zone', 'open-lists'];
    const check = async () => {
      for (const id of controls) {
        const el = page.getByTestId(id).filter({ visible: true }).first();
        if ((await el.count()) === 0) continue;
        const shown = await el.evaluate((n) => {
          for (let e: Element | null = n; e; e = e.parentElement) if (getComputedStyle(e).opacity === '0') return false;
          return true;
        });
        if (shown) expect(await overlap(el, news), `${id} over What's new`).toBe(false);
      }
    };
    await check();
    // A place sheet open: the buttons rise above it, still clear of What's new.
    await page.getByTestId('filter-toggle').filter({ visible: true }).click();
    await page.locator('[data-pin-id]').first().click({ force: true });
    await expect(page.getByTestId('place-card').filter({ visible: true })).toBeVisible();
    await page.waitForTimeout(500); // the sheet's slide-in
    await check();
  });
}
