/**
 * The navigation: a floating dock (Map, Friends & lists, Settings) on the tab routes, an uncluttered
 * map, the only view of my places (a search field with Filters, a bell only while something is
 * unread, locate, a "+" offering "Add a place" or "Draw a zone", and the attribution line at the very
 * bottom, under the dock), and the settings home in seven sections. Old addresses keep working
 * (/list opens the map, /whatsnew What's new).
 */
import type { Locator } from '@playwright/test';
import { autostart, expect, openMap, openWhatsNew, test } from './helpers';

const TABS = ['tab-map', 'tab-friends', 'tab-settings'];

/** Boxes of two elements overlap (false when one is not on screen: a folded slot, the dock stepping aside). */
async function overlap(a: Locator, b: Locator): Promise<boolean> {
  if ((await a.count()) === 0 || (await b.count()) === 0) return false;
  const p = await a.boundingBox();
  const q = await b.boundingBox();
  if (!p || !q) return false;
  return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
}

test('the dock moves between the three tabs, with labels, and keeps their addresses', async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId('tab-bar')).toHaveCount(0);
  for (const id of TABS) await expect(page.getByTestId(id)).toBeVisible();
  for (const gone of ['tab-places', 'tab-whatsnew']) await expect(page.getByTestId(gone)).toHaveCount(0);
  await expect(page.getByTestId('tab-map')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('tab-map')).toContainText('Map');
  await expect(page.getByTestId('tab-friends')).toContainText('Friends & lists');
  await expect(page.getByTestId('tab-settings')).toContainText('Settings');

  await page.getByTestId('tab-friends').click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByTestId('tab-friends')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('friends-section')).toBeVisible();
  await expect(page.getByTestId('community-section')).toBeVisible();
  await expect(page.getByTestId('new-list')).toBeVisible();

  await page.getByTestId('tab-settings').click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId('settings')).toBeVisible();

  // Back to the map: the same map, under the other tabs (its pins are still there).
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('filter-bar')).toBeVisible();
  await expect(page.locator('[data-pin-id]').first()).toBeAttached();

  // A screen that is not a tab has no dock.
  await page.goto(autostart('/settings/storage'));
  await expect(page.getByTestId('settings-page-storage')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('dock')).toHaveCount(0);
});

for (const vp of [{ width: 390, height: 844, wide: false }, { width: 1280, height: 800, wide: true }]) {
  test(`the dock floats, centered and as wide as its tabs, clear of locate and +; attribution bottom right (${vp.width}px)`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await openMap(page);
    const dock = page.getByTestId('dock');
    const box = (await dock.boundingBox())!;
    // Centered, narrower than the window, off the bottom edge.
    expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThanOrEqual(2);
    expect(box.width).toBeLessThan(vp.width - 80);
    expect(box.y + box.height).toBeLessThan(vp.height - 4);
    expect(await dock.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius))).toBeGreaterThanOrEqual(18);
    // Label under the icon on a phone, beside it when wide.
    const map = (await page.getByTestId('tab-map').boundingBox())!;
    if (vp.wide) expect(map.width).toBeGreaterThan(map.height);
    else expect(map.height).toBeGreaterThanOrEqual(44);
    // The active tab is tinted.
    const bg = await page.getByTestId('tab-map').evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(bg).not.toBe('rgba(0, 0, 0, 0)');
    // + at the bottom right, locate at the bottom left, neither under the dock.
    const add = page.getByTestId('open-add');
    const locate = page.getByTestId('locate-me');
    expect(await overlap(add, dock)).toBe(false);
    expect(await overlap(locate, dock)).toBe(false);
    const a = (await add.boundingBox())!;
    const l = (await locate.boundingBox())!;
    expect(a.x).toBeGreaterThan(vp.width / 2);
    expect(l.x).toBeLessThan(vp.width / 2);
    // The attribution line: at the very bottom right, under + (right edges lined up) and under the
    // dock, overlapped by nothing, readable and clickable.
    const attribution = page.getByTestId('map-attribution');
    const at = (await attribution.boundingBox())!;
    expect(at.y).toBeGreaterThanOrEqual(box.y + box.height);
    expect(at.y).toBeGreaterThanOrEqual(a.y + a.height);
    expect(at.y + at.height).toBeLessThanOrEqual(vp.height);
    expect(Math.abs(at.x + at.width - (a.x + a.width))).toBeLessThanOrEqual(2);
    expect(at.x + at.width / 2).toBeGreaterThan(vp.width / 2);
    for (const other of [dock, add, locate]) expect(await overlap(attribution, other)).toBe(false);
    const report = page.getByTestId('map-report-error');
    expect(await report.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(10);
    const r = (await report.boundingBox())!;
    const topmost = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('[data-testid="map-report-error"]') !== null, [r.x + r.width / 2, r.y + r.height / 2]);
    expect(topmost).toBe(true);
  });
}

test('Friends & lists: each section lists its items, with compact actions; one "I have a link"', async ({ page }) => {
  await page.goto(autostart('/lists'));
  await expect(page.getByTestId('friends-section')).toBeVisible({ timeout: 30_000 });
  // The example friend is listed inline (no separate "My friends" or "Community maps" buttons).
  await expect(page.getByTestId('friends-section').getByTestId('contact-example')).toBeVisible();
  for (const gone of ['open-friends', 'friends-community', 'lists-followed', 'lists-follow', 'lists-open-link']) {
    await expect(page.getByTestId(gone)).toHaveCount(0);
  }
  // Empty sections: one sentence, the action in the header.
  await expect(page.getByTestId('community-section-empty')).toBeVisible();
  await expect(page.getByTestId('followed-section-empty')).toBeVisible();
  await expect(page.getByTestId('friends-community-new')).toHaveText('Create');
  await expect(page.getByTestId('friends-community-open')).toHaveText('Follow by link');
  await page.getByTestId('friends-community-new').click();
  await expect(page).toHaveURL(/\/community(\?|$)/);
  await page.goBack();
  await page.getByTestId('friends-community-open').click();
  await expect(page).toHaveURL(/\/community\/open/);
  await page.goBack();
  // One action for every link received (invitation, list, community map, device).
  await page.getByTestId('friends-open-link').click();
  await expect(page).toHaveURL(/\/open/);
});

test('the map is the only view: no "Map / List"; /list opens the map; the Filters panel only filters', async ({ page }) => {
  await openMap(page);
  for (const gone of ['view-toggle', 'view-list', 'view-map', 'place-list']) await expect(page.getByTestId(gone)).toHaveCount(0);
  // The Filters panel: no list, bulk edit or tag management (Friends & lists, Settings).
  await page.getByTestId('filter-toggle').click();
  await expect(page.getByTestId('filter-panel')).toBeVisible();
  for (const gone of ['shown-create-list', 'shown-edit', 'filter-manage-tags']) await expect(page.getByTestId(gone)).toHaveCount(0);
  // Bulk edit: Settings › Advanced › "Edit several places".
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('settings-section-advanced').click();
  await page.getByTestId('settings-bulk-edit').click();
  await expect(page.getByTestId('selection-screen')).toBeVisible();
  await expect(page.getByTestId('bulk-bar')).toBeVisible();
  await page.goBack();

  // The old address opens the map.
  await page.goto(autostart('/list'));
  await expect(page.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/(\?[^/]*)?$/);
  await expect(page.getByTestId('dock')).toBeVisible();
  await expect(page.getByTestId('tab-map')).toHaveAttribute('aria-selected', 'true');
});

test('What\'s new: a bell only while something is unread; the full history from Friends & lists', async ({ page }) => {
  await openMap(page);
  // The fixtures' Chez Paulette may be closed: one unread entry, the bell with its count.
  await expect(page.getByTestId('closure-notice')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('closure-notice-later').click();
  await expect(page.getByTestId('whatsnew-badge')).toHaveText(/^[1-9]/);
  await page.getByTestId('whatsnew-bell').click();
  await expect(page).toHaveURL(/\/whatsnew$/);
  await expect(page.getByTestId('whatsnew')).toBeVisible();
  await expect(page.getByTestId('dock')).toHaveCount(0);
  await page.getByTestId('back').click();
  // Seen is not handled: the closure flag keeps the bell until answered or ignored.
  await expect(page.getByTestId('filter-bar')).toBeVisible();
  await expect(page.getByTestId('whatsnew-badge')).toHaveText(/^[1-9]/);
  await page.getByTestId('whatsnew-bell').click();
  await expect(page.getByTestId('whatsnew-todo').getByTestId('whatsnew-item-closure')).toBeVisible();
  await page.getByTestId('whatsnew-ignore').first().click();
  await expect(page.getByTestId('whatsnew-todo')).toHaveCount(0);
  await expect(page.getByTestId('whatsnew-item-closure').first()).toBeVisible();
  await page.getByTestId('back').click();
  await expect(page.getByTestId('filter-bar')).toBeVisible();
  await expect(page.getByTestId('whatsnew-bell')).toHaveCount(0);
  await openWhatsNew(page);
  await expect(page).toHaveURL(/\/whatsnew$/);
});

test('What\'s new stays reachable from Friends & lists: a row with a count, "To handle" until handled, then the history', async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId('closure-notice')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('closure-notice-later').click();
  await expect(page.getByTestId('whatsnew-badge')).toHaveText(/^[1-9]/);
  // Something waits: the row carries the count too.
  await page.getByTestId('tab-friends').click();
  const row = page.getByTestId('friends-whatsnew');
  await expect(row).toBeVisible();
  await expect(page.getByTestId('friends-whatsnew-badge')).toHaveText(/^[1-9]/);
  await row.click();
  await expect(page).toHaveURL(/\/whatsnew$/);
  const todo = page.getByTestId('whatsnew-todo');
  await expect(todo.getByTestId('whatsnew-item-closure')).toBeVisible();
  // Back where it was opened from; seen, but not handled: still listed and counted.
  await page.getByTestId('back').click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByTestId('friends-whatsnew-badge')).toHaveText(/^[1-9]/);
  await row.click();
  await expect(todo.getByTestId('whatsnew-item-closure')).toBeVisible();
  await page.getByTestId('whatsnew-ignore').first().click();
  await expect(todo).toHaveCount(0);
  // The history: the ignored flag stays there, without its dot.
  await expect(page.getByTestId('whatsnew-item-closure').first()).toBeVisible();
  await expect(page.getByTestId('whatsnew-unseen')).toHaveCount(0);
  await expect(page.getByTestId('whatsnew-empty')).toHaveCount(0);
  await page.getByTestId('back').click();
  await expect(page).toHaveURL(/\/lists$/);
  // Nothing waits: no badge, the row stays; no bell on the map.
  await expect(row).toBeVisible();
  await expect(page.getByTestId('friends-whatsnew-badge')).toHaveCount(0);
  await row.click();
  await expect(page.getByTestId('whatsnew-item-closure').first()).toBeVisible();
  await page.getByTestId('back').click();
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('filter-bar')).toBeVisible();
  await expect(page.getByTestId('whatsnew-bell')).toHaveCount(0);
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

test('settings: seven sections on one screen, each opening its page (French too)', async ({ page }) => {
  await page.goto(autostart('/settings?lang=fr'));
  await expect(page.getByTestId('settings')).toBeVisible({ timeout: 30_000 });
  const sections: [string, string, string][] = [
    ['account', 'Mon compte', 'settings-devices'],
    ['storage', 'Stockage', 'settings-storage'],
    ['sharing', 'Partage et amis', 'settings-invite'],
    ['display', 'Carte et affichage', 'settings-theme'],
    ['tags', 'Tags', 'settings-tags'],
    ['translation', 'Traduction', 'settings-translation'],
    ['advanced', 'Avancé', 'settings-my-content'],
  ];
  await expect(page.locator('[data-testid^="settings-section-"]')).toHaveCount(7);
  for (const [id, title] of sections) {
    await expect(page.getByTestId(`settings-section-${id}`)).toContainText(title);
  }
  // The seven fit on one iPhone screen (above the dock).
  const last = await page.getByTestId('settings-section-advanced').boundingBox();
  const dock = await page.getByTestId('dock').boundingBox();
  expect(last!.y + last!.height).toBeLessThanOrEqual(dock!.y);
  for (const [id, , inside] of sections) {
    await page.getByTestId(`settings-section-${id}`).click();
    await expect(page.getByTestId(`settings-page-${id}`)).toBeVisible();
    await expect(page.getByTestId(inside).first()).toBeAttached();
    await page.getByTestId('back').click();
    await expect(page.getByTestId('settings')).toBeVisible();
  }
  // Tags: the editor and "Ranger mes tags", out of Advanced.
  await page.getByTestId('settings-section-tags').click();
  await expect(page.getByTestId('settings-tags-tidy')).toContainText('Ranger mes tags');
  await page.getByTestId('settings-tags-tidy').click();
  await expect(page).toHaveURL(/\/tags-tidy/);
  await page.goto(autostart('/settings/advanced?lang=fr'));
  await expect(page.getByTestId('settings-page-advanced')).toBeVisible({ timeout: 30_000 });
  for (const id of ['settings-import', 'settings-sheet', 'settings-owner', 'settings-version']) {
    await expect(page.getByTestId(id)).toBeAttached();
  }
  await expect(page.getByTestId('settings-tags')).toHaveCount(0);
  // What's new, in full, under My account.
  await page.goto(autostart('/settings/account?lang=fr'));
  await expect(page.getByTestId('settings-whatsnew')).toContainText('Nouveautés', { timeout: 30_000 });
  // Friends' news need a Nextcloud storage: one line, no switch, without one.
  await expect(page.getByTestId('notify-friends-unavailable')).toHaveText('Être prévenu des nouveautés de vos amis est disponible avec un stockage Nextcloud.');
  await expect(page.getByTestId('notify-friends-default')).toHaveCount(0);
});

test('the recovery kit has one name, and this browser a French default name (browser and system)', async ({ page }) => {
  await page.goto(autostart('/settings/account?lang=fr'));
  await expect(page.getByTestId('settings-page-account')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('settings-page-account')).toContainText('Kit de récupération');
  await expect(page.getByTestId('settings-page-account')).not.toContainText('kit de secours');
  await expect(page.getByTestId('settings-device-name')).toContainText('Chrome sur Windows');
});
