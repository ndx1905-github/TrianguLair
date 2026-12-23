/**
 * Settings › Advanced › "Edit several places" (beta feedback: delete or edit many places at once):
 * its own filter (the map's Filters components; here: the "Bar" tag) chooses my places, friends'
 * places are never in it; the trash gets them all, restorable (Undo, or the trash screen). The
 * map's Filters panel only filters what the map displays.
 */
import type { Page } from '@playwright/test';

import { autostart, expect, findMine, openCardBySearch, test } from './helpers';

// Sample places (src/data/demo.ts) tagged Bar: two of mine, two only my friend's.
const MY_BARS = ['Le Baron Rouge', 'New Morning'];
const THEIR_BAR = 'Le Perchoir';
// Tagged Museum: two of mine (Musée Rodin is only my friend's).
const MY_MUSEUMS = ['Musée d’Orsay', 'Shakespeare and Company'];

/** Settings › Advanced › "Edit several places", filtered by a tag. */
async function editShown(page: Page, tag: string, count: number): Promise<void> {
  await page.goto(autostart('/settings/advanced'));
  await page.getByTestId('settings-bulk-edit').click({ timeout: 30_000 });
  await expect(page.getByTestId('selection-screen')).toBeVisible();
  await expect(page.getByTestId('bulk-bar')).toBeVisible();
  // Its own filter, open at once; the map's filter is not changed.
  await page.getByTestId('selection-screen').getByTestId(`filter-tag-${tag}`).click();
  await expect(page.getByTestId('selection-screen').getByTestId('filter-count')).toHaveText(new RegExp(`^${count} of \\d+ places$`));
  await expect(page.getByTestId('selection-count')).toHaveText(`${count} places shown`);
}

test('Edit several places: delete mine (friends’ never in it), undo, delete again, restore from the trash', async ({ page }) => {
  await editShown(page, 'Bar', MY_BARS.length);
  for (const name of MY_BARS) await expect(page.getByTestId(`selection-name-${name}`)).toBeVisible();
  // Only my places: neither my friend's bar, nor what is not a bar.
  await expect(page.getByTestId(`selection-name-${THEIR_BAR}`)).toHaveCount(0);
  await expect(page.getByTestId('selection-name-Musée d’Orsay')).toHaveCount(0);

  await page.getByTestId('bulk-delete').click();
  const confirm = page.getByTestId('bulk-delete-confirm');
  await expect(confirm).toContainText('Move 2 places to the trash? You can restore them from the trash for 30 days.');
  // Friends' places are never in it: nothing to skip.
  await expect(confirm.getByTestId('bulk-skipped')).toHaveCount(0);
  await expect(page.getByTestId('bulk-delete')).toHaveText('Delete (2)');
  await page.getByTestId('bulk-delete-yes').click();

  await expect(page.getByTestId('trash-notice').filter({ visible: true })).toContainText('2 places moved to the trash.');
  for (const name of MY_BARS) await expect(page.getByTestId(`selection-name-${name}`)).toHaveCount(0);
  await expect(page.getByTestId('selection-none')).toBeVisible();

  // One undo brings both back.
  await page.getByTestId('trash-undo').filter({ visible: true }).click();
  for (const name of MY_BARS) await expect(page.getByTestId(`selection-name-${name}`)).toBeVisible();

  // Again, then from the trash screen.
  await page.getByTestId('bulk-delete').click();
  await page.getByTestId('bulk-delete-yes').click();
  for (const name of MY_BARS) await expect(page.getByTestId(`selection-name-${name}`)).toHaveCount(0);
  await page.waitForTimeout(1500); // the database file is written after a short debounce

  await page.goto(autostart('/trash'));
  await expect(page.getByTestId('trash-screen')).toBeVisible({ timeout: 30_000 });
  const items = page.locator('[data-testid^="trash-item-"]');
  await expect(items).toHaveCount(2);
  for (const name of MY_BARS) await items.filter({ hasText: name }).getByTestId('trash-restore').click();
  await expect(page.getByTestId('trash-empty')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(await findMine(page, 'Baron', MY_BARS[0])).toBeVisible({ timeout: 30_000 });
  await expect(await findMine(page, 'Morning', MY_BARS[1], null)).toBeVisible();
});

test('Edit several places: add a tag, remove it, set a status', async ({ page }) => {
  await editShown(page, 'Museum', 2);
  for (const name of MY_MUSEUMS) await expect(page.getByTestId(`selection-name-${name}`)).toBeVisible();

  await page.getByTestId('bulk-tag').click();
  await page.getByTestId('bulk-tag-Hotel').click();
  await expect(page.getByTestId('bulk-notice')).toHaveText('“Hotel” added to 2 places.');
  await page.getByTestId('bulk-tag').click();
  await page.getByTestId('bulk-tag-mode').getByText('Remove a tag').click();
  await page.getByTestId('bulk-tag-Hotel').click();
  await expect(page.getByTestId('bulk-notice')).toHaveText('“Hotel” removed from 2 places.');
  await page.getByTestId('bulk-tag').click();
  await page.getByTestId('bulk-tag-mode').getByText('Add a tag').click();
  await page.getByTestId('bulk-tag-Hotel').click();
  await expect(page.getByTestId('bulk-notice')).toHaveText('“Hotel” added to 2 places.');

  // The museum was "to try": "Tried" now.
  await page.getByTestId('bulk-status').click();
  await page.getByTestId('bulk-status-tried').click();
  await expect(page.getByTestId('bulk-notice')).toHaveText('2 places updated.');
  await page.waitForTimeout(1500);
  const card = await openCardBySearch(page, MY_MUSEUMS[0]!, 'Orsay');
  await expect(card.getByTestId('card-tag-Hotel')).toBeVisible();
  await expect(card.getByTestId('card-not-tested')).toHaveCount(0);
});

test('the map\'s Filters panel only filters: no list, bulk edit or tag management there', async ({ page }) => {
  await page.goto(autostart('/'));
  await expect(page.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await page.getByTestId('filter-toggle').click();
  await expect(page.getByTestId('filter-panel')).toBeVisible();
  for (const gone of ['shown-actions', 'shown-create-list', 'shown-edit', 'filter-manage-tags', 'filter-text', 'filter-status-none']) {
    await expect(page.getByTestId(gone)).toHaveCount(0);
  }
  const sharing = page.getByTestId('filter-row-sharing');
  if (await sharing.count()) await expect(sharing).toContainText(/^Visibility/i);
});

test('friends are managed from "Friends & lists", not from the map', async ({ page }) => {
  await page.goto(autostart('/'));
  await expect(page.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await expect(page.getByTestId('open-friends')).toHaveCount(0);
  await page.getByTestId('tab-friends').click();
  await expect(page.getByTestId('friends-section')).toBeVisible();
  await page.getByTestId('friends-invite').click();
  await expect(page).toHaveURL(/\/invite/);
});
