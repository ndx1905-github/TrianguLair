/**
 * The navigation ("Option B" of the UX audit): a bottom tab bar (Map, Places, Friends & lists,
 * What's new, Settings) on the five tab routes, an uncluttered map (a search field that also opens
 * the filters, locate, and a "+" offering "Add a place" or "Draw a zone"), and the settings home in
 * six sections. Old addresses keep working.
 */
import { autostart, expect, openMap, test } from './helpers';

const TABS = ['tab-map', 'tab-places', 'tab-friends', 'tab-whatsnew', 'tab-settings'];

test('the tab bar moves between the five tabs, with labels, and keeps their addresses', async ({ page }) => {
  await openMap(page);
  for (const id of TABS) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId('tab-map')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('tab-places')).toContainText('Places');

  await page.getByTestId('tab-places').click();
  await expect(page.getByTestId('place-list')).toBeVisible();
  await expect(page).toHaveURL(/\/list$/);
  await expect(page.getByTestId('tab-places')).toHaveAttribute('aria-selected', 'true');

  await page.getByTestId('tab-friends').click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByTestId('friends-section')).toBeVisible();
  await expect(page.getByTestId('community-section')).toBeVisible();
  await expect(page.getByTestId('new-list')).toBeVisible();

  await page.getByTestId('tab-whatsnew').click();
  await expect(page).toHaveURL(/\/whatsnew$/);
  await expect(page.getByTestId('whatsnew')).toBeVisible();

  await page.getByTestId('tab-settings').click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId('settings')).toBeVisible();

  // Back to the map: the same map, under the other tabs (its pins are still there).
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('filter-bar')).toBeVisible();
  await expect(page.locator('[data-pin-id]').first()).toBeAttached();

  // A screen that is not a tab has no tab bar.
  await page.goto(autostart('/settings/storage'));
  await expect(page.getByTestId('settings-page-storage')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('tab-bar')).toHaveCount(0);
});

test('the map: search field with Filters, locate and +, no theme or list buttons; filters closed by default', async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId('open-search')).toContainText('Search');
  await expect(page.getByTestId('locate-me')).toBeVisible();
  await expect(page.getByTestId('open-add')).toBeVisible();
  for (const gone of ['theme-toggle', 'open-settings', 'open-list', 'open-lists', 'open-whatsnew', 'open-new-zone']) {
    await expect(page.getByTestId(gone)).toHaveCount(0);
  }
  // Filters: closed at first, opened from the search bar, with the count of active filters.
  const toggle = page.getByTestId('filter-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toHaveText(/^Filters/);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ places$/);
  await page.locator('[data-testid^="filter-category-"]').first().click();
  await expect(toggle).toContainText('Filters (1)');
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ of \d+ places$/);
  await page.getByTestId('filter-clear').click();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  // The search field opens the search.
  await page.getByTestId('open-search').click();
  await expect(page.getByTestId('map-search-input')).toBeVisible();
});

test('"+" offers "Add a place" or "Draw a zone"', async ({ page }) => {
  await openMap(page);
  await page.getByTestId('open-add').click();
  await expect(page.getByTestId('add-menu')).toBeVisible();
  await expect(page.getByTestId('add-place')).toContainText('Add a place');
  await expect(page.getByTestId('open-new-zone')).toContainText('Draw a zone');
  // A tap outside closes it.
  await page.getByTestId('add-menu-backdrop').click({ position: { x: 20, y: 300 } });
  await expect(page.getByTestId('add-menu')).toHaveCount(0);

  await page.getByTestId('open-add').click();
  await page.getByTestId('open-new-zone').click();
  await expect(page).toHaveURL(/\/zone\/new/);
  await page.goBack();

  await page.getByTestId('open-add').click();
  await page.getByTestId('add-place').click();
  await expect(page.getByTestId('candidates')).toBeVisible({ timeout: 30_000 });
});

test('settings: six sections on one screen, each opening its page (French too)', async ({ page }) => {
  await page.goto(autostart('/settings?lang=fr'));
  await expect(page.getByTestId('settings')).toBeVisible({ timeout: 30_000 });
  const sections: [string, string, string][] = [
    ['account', 'Mon compte', 'settings-devices'],
    ['storage', 'Stockage', 'settings-storage'],
    ['sharing', 'Partage et amis', 'settings-invite'],
    ['display', 'Carte et affichage', 'settings-theme'],
    ['translation', 'Traduction', 'settings-translation'],
    ['advanced', 'Avancé', 'settings-my-content'],
  ];
  await expect(page.locator('[data-testid^="settings-section-"]')).toHaveCount(6);
  for (const [id, title] of sections) {
    await expect(page.getByTestId(`settings-section-${id}`)).toContainText(title);
  }
  // The six fit on one iPhone screen (above the tab bar).
  const last = await page.getByTestId('settings-section-advanced').boundingBox();
  const bar = await page.getByTestId('tab-bar').boundingBox();
  expect(last!.y + last!.height).toBeLessThanOrEqual(bar!.y);
  for (const [id, , inside] of sections) {
    await page.getByTestId(`settings-section-${id}`).click();
    await expect(page.getByTestId(`settings-page-${id}`)).toBeVisible();
    await expect(page.getByTestId(inside).first()).toBeAttached();
    await page.getByTestId('back').click();
    await expect(page.getByTestId('settings')).toBeVisible();
  }
  // Moved, not deleted: import and export, spreadsheet and tags are in Advanced.
  await page.getByTestId('settings-section-advanced').click();
  for (const id of ['settings-import', 'settings-sheet', 'settings-tags', 'settings-owner', 'settings-version']) {
    await expect(page.getByTestId(id)).toBeAttached();
  }
});

test('the recovery kit has one name, and this browser a default name', async ({ page }) => {
  await page.goto(autostart('/settings/account?lang=fr'));
  await expect(page.getByTestId('settings-page-account')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('settings-page-account')).toContainText('Kit de récupération');
  await expect(page.getByTestId('settings-page-account')).not.toContainText('kit de secours');
  // A known browser is named by itself and its system, in no language ("Chrome (Linux)").
  await expect(page.getByTestId('settings-device-name')).toContainText('Chrome');
});
