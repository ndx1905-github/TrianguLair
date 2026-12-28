import type { Locator } from '@playwright/test';

import { autostart, expect, openMap, openWhatsNew, test } from './helpers';

/** Boxes of two elements overlap (false when one is not on screen: a folded slot, the dock stepping aside). */
async function overlap(a: Locator, b: Locator): Promise<boolean> {
  if ((await a.count()) === 0 || (await b.count()) === 0) return false;
  const p = await a.boundingBox();
  const q = await b.boundingBox();
  if (!p || !q) return false;
  return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
}

test('a What\'s new entry about my place opens my place\'s card, never "Add to my places"', async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId('closure-notice')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('closure-notice-later').click();
  await openWhatsNew(page);
  await page.getByTestId('whatsnew-item-closure').click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toContainText('Chez Paulette');
  await expect(card).toContainText('In my places');
  await expect(card.getByTestId('add-to-mine')).toHaveCount(0);
  // Its existence is in doubt: plain links to check it before answering.
  await expect(card.getByTestId('card-check-google')).toBeVisible();
  await expect(card.getByTestId('card-check-osm')).toBeVisible();
  // One Google link, not two: no discreet one beside Directions then.
  await expect(card.getByTestId('card-google-discreet')).toHaveCount(0);
});

test('a place in doubt: one question, two answers and « Later », the checks on one small line, nothing repeated below', async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId('closure-notice')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('closure-notice-later').click();
  await openWhatsNew(page);
  await page.getByTestId('whatsnew-item-closure').click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toContainText('Chez Paulette');
  const box = card.getByTestId('closure-maybe');
  await expect(box).toBeVisible();
  await expect(box.getByTestId('closure-question')).toHaveText('Is it closed? Nothing is removed without you.');
  await expect(box.getByTestId('closure-confirm')).toHaveText('It is closed');
  await expect(box.getByTestId('closure-still-open')).toHaveText('It is open');
  await expect(box.getByTestId('closure-later')).toHaveText('Later');
  await expect(box.getByRole('button')).toHaveCount(3);
  // « Check: OpenStreetMap – Google Maps », one line, inside the box.
  await expect(box.getByTestId('card-check-links')).toHaveText(/^Check:\s*OpenStreetMap\s*–\s*Google Maps$/);
  await expect(box.getByTestId('card-check-osm')).toHaveAttribute('role', 'link');
  await expect(box.getByTestId('card-check-google')).toHaveAttribute('role', 'link');
  // Nothing repeated under it: no « Closed or gone », no « I saw it open », no second set of links, no « Got it ».
  await expect(card.getByTestId('card-existence-section')).toHaveCount(0);
  await expect(card.getByTestId('card-saw-open')).toHaveCount(0);
  await expect(card.getByTestId('card-check-links')).toHaveCount(1);
  await expect(card.getByTestId('closure-ack')).toHaveCount(0);
  await expect(card).not.toContainText('Still open');
  await expect(card).not.toContainText('Closed or gone');
  // « Later » only folds the question: the place stays in doubt, the checks stay.
  await box.getByTestId('closure-later').click();
  await expect(box.getByTestId('closure-question')).toHaveCount(0);
  await expect(box.getByTestId('closure-confirm')).toHaveCount(0);
  await expect(box.getByTestId('card-check-links')).toBeVisible();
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
  // Linked to OpenStreetMap: one small Google Maps link all the same, beside "Exists (on
  // OpenStreetMap)" when that line shows, else beside Directions.
  await expect(card.locator('[data-testid="card-google-discreet"], [data-testid="card-existence-google"]')).toHaveCount(1);
});

for (const vp of [{ width: 390, height: 844 }, { width: 375, height: 667 }]) {
  test(`iPhone ${vp.width}×${vp.height}, dark: stacked notices never hide or cover locate and +, a sheet open or not`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize(vp);
    await openMap(page);
    // Several notices at once (closure check, examples, fixtures…) stack in the slot under the search bar.
    await expect(page.getByTestId('closure-notice')).toBeVisible({ timeout: 30_000 });
    const banners = page.getByTestId('map-banners').filter({ visible: true });
    const tabs = page.getByTestId('dock');
    const check = async () => {
      for (const id of ['locate-me', 'open-add']) {
        const el = page.getByTestId(id).filter({ visible: true }).first();
        await expect(el, `${id} shown`).toBeVisible();
        expect(await overlap(el, banners), `${id} under the notices`).toBe(false);
        expect(await overlap(el, tabs), `${id} under the tab bar`).toBe(false);
      }
    };
    await check();
    // A place sheet open: the buttons rise above it, the notices scroll in less room.
    // A pin clear of the notices and of the buttons (a forced click there would press a notice).
    const top = (await banners.boundingBox())!;
    const add = (await page.getByTestId('open-add').boundingBox())!;
    const pins = await page.locator('[data-pin-id]').all();
    let pin = pins[0]!;
    for (const p of pins) {
      const b = await p.boundingBox();
      if (b && b.y > top.y + top.height + 4 && b.y + b.height < add.y - 4) {
        pin = p;
        break;
      }
    }
    await pin.click({ force: true });
    await expect(page.getByTestId('place-card').filter({ visible: true })).toBeVisible();
    // Once the sheet has slid in, the notices fold away if there is no room left for them.
    await expect(check).toPass({ timeout: 10_000 });
  });
}
