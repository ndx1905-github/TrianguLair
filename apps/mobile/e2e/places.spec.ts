import { autostart, expect, jump, findMine, manageCard, openCardBySearch, openMap, openWhatsNew, test } from './helpers';

const NAME = 'Le Comptoir des Archives';

test('add a place from the nearby list, find it in the list, edit, trash and undo', async ({ page }) => {
  await openMap(page);
  await jump(page, 48.8594, 2.3624, 16);

  // Add screen: nearby OSM places (fixtures) around the map center.
  await page.getByTestId('open-add').click();
  await page.getByTestId('add-place').click();
  await expect(page.getByTestId('badge-mine').first()).toBeVisible();
  await page.getByTestId(`candidate-${NAME}`).click();
  const form = page.getByTestId('add-form');
  await expect(form).toBeVisible();
  // Tags: Bar (main) and Restaurant, whatever was suggested.
  for (const sel of await form.locator('[data-testid^="tag-selected-"]').all()) await sel.click();
  await expect(form.locator('[data-testid^="tag-selected-"]')).toHaveCount(0);
  await form.getByTestId('tag-option-Bar').click();
  await form.getByTestId('tag-option-Restaurant').click();
  await expect(form.getByTestId('tag-selected-Bar')).toBeVisible();
  await expect(form.getByTestId('tag-selected-Restaurant')).toBeVisible();
  // The simple form's order: the name, the comment (editable at once), the switches, then the tags.
  const y = async (id: string) => (await form.getByTestId(id).boundingBox())!.y;
  expect(await y('comment')).toBeLessThan(await y('quick-toggles'));
  expect(await y('quick-toggles')).toBeLessThan(await y('tag-picker'));
  await expect(form.getByTestId('comment')).toBeEditable();
  // "Not tested yet" (a place is tested by default).
  await form.getByTestId('not-tested-toggle').click();
  // "⚠ Read first" (Read before going) between "Not tested yet" and ♥, in the same group.
  const order = ['not-tested-toggle', 'warning-toggle', 'favorite-toggle'];
  await expect(form.getByTestId('quick-toggles').locator('[data-testid$="-toggle"]')).toHaveCount(3);
  for (const [i, id] of order.entries()) await expect(form.getByTestId('quick-toggles').locator('[data-testid$="-toggle"]').nth(i)).toHaveAttribute('data-testid', id);
  await expect(form.getByTestId('warning-toggle')).toHaveCount(1);
  await expect(form.getByTestId('warning-toggle')).toContainText('⚠ Read first');
  await expect(form.getByTestId('warning-toggle')).toContainText('Read before going');
  await form.getByTestId('warning-toggle').click();
  await expect(form.getByTestId('warning-toggle')).toHaveAttribute('aria-checked', 'true');
  await form.getByTestId('comment').fill('Terrace in the courtyard, ask for the cider.');
  await page.getByTestId('save-place').click();

  // Back on the map with the new place's card.
  const card = page.getByTestId('place-card');
  await expect(card).toBeVisible();
  await expect(card.getByText(NAME, { exact: true }).first()).toBeVisible();
  await page.getByTestId('card-close').click();

  // The map's search (the only list of my places): the comment is searchable.
  const hit = await findMine(page, 'cider', NAME, null);
  await expect(hit).toBeVisible();
  await expect(page.locator('[data-testid^="search-mine-"]')).toHaveCount(1);

  // Edit the status from its card (saved immediately).
  await hit.click();
  const page2 = page.getByTestId('place-card').filter({ visible: true });
  await expect(page2.getByTestId('card-my-comment')).toContainText('Terrace in the courtyard, ask for the cider.');
  await expect(page2.getByTestId('card-warning')).toHaveText('⚠ Read before going');
  await expect(page2).toBeVisible();
  await expect(page2.getByTestId('card-not-tested')).toHaveText('Not tested yet');
  // Read mode first: only this place's tags, no tag picker; "Edit" opens everything.
  await expect(page2.getByTestId('card-tags')).toContainText('Bar');
  await expect(page2.getByTestId('card-tag-Restaurant')).toBeVisible();
  await expect(page2.getByTestId('save-editor')).toHaveCount(0);
  await expect(page2.getByTestId('dir-directions')).toBeVisible();
  await manageCard(page2);
  // The editor: the same switch, in the same place, on.
  await expect(page2.getByTestId('quick-toggles').locator('[data-testid$="-toggle"]').nth(1)).toHaveAttribute('data-testid', 'warning-toggle');
  await expect(page2.getByTestId('warning-toggle')).toHaveAttribute('aria-checked', 'true');
  await page2.getByTestId('warning-toggle').click();
  await expect(page2.getByTestId('warning-toggle')).toHaveAttribute('aria-checked', 'false');
  await page2.getByTestId('favorite-toggle').click();
  await expect(page2.getByTestId('favorite-toggle')).toHaveAttribute('aria-checked', 'true');
  await expect(page2.getByTestId('not-tested-toggle')).toHaveAttribute('aria-checked', 'false');
  // No rating yet: hidden in the simple form until "More details".
  await expect(page2.getByTestId('rating')).toHaveCount(0);
  await page2.getByTestId('more-details').click();
  // My rating: five stars; the same star again removes it.
  const stars = page2.getByTestId('rating');
  const star = (n: number) => stars.getByRole('radio', { name: n === 1 ? '1 star' : `${n} stars`, exact: true });
  await expect(stars.getByRole('radio')).toHaveCount(5);
  await star(4).click();
  await expect(star(4)).toBeChecked();
  await star(4).click();
  await expect(star(4)).not.toBeChecked();
  for (let n = 1; n <= 5; n++) await expect(star(n)).not.toBeChecked();
  await star(3).click();
  await expect(star(3)).toBeChecked();
  await page.getByTestId('card-close').filter({ visible: true }).click();
  await expect(page.getByTestId('place-card').filter({ visible: true })).toHaveCount(0);

  // Move to trash, then undo.
  const card2 = await openCardBySearch(page, NAME, 'cider', null);
  // Read mode: my status and rating on one line.
  await expect(card2.getByTestId('card-summary')).toContainText('Favorite');
  await expect(card2.getByTestId('card-my-rating')).toContainText('3');
  await manageCard(card2);
  await card2.getByTestId('delete').click();
  await card2.getByTestId('confirm-delete').click();
  await expect(page.getByTestId('trash-notice').filter({ visible: true })).toContainText(NAME);
  await expect(await findMine(page, 'cider', NAME, null)).toHaveCount(0);
  await page.getByTestId('map-search-close').click();
  await page.getByTestId('trash-undo').filter({ visible: true }).click();
  await expect(await findMine(page, 'cider', NAME, null)).toBeVisible();

  // Saved on this device (IndexedDB): still there after a reload.
  await page.waitForTimeout(1500); // the database file is written after a short debounce
  await page.reload();
  const card3 = await openCardBySearch(page, NAME, 'cider');
  await expect(card3.getByTestId('card-summary')).toContainText('Favorite');
  await expect(card3.getByTestId('card-my-rating')).toContainText('3');
});

test('a place of mine that may no longer exist shows up in What\'s new; its card asks', async ({ page }) => {
  // The closed-place check runs when the map opens: the fixtures' Chez Paulette is tagged disused.
  await openMap(page);
  await expect(page.getByTestId('closure-notice')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('closure-notice-later').click();
  // The bell next to the search field shows only while something is unread, with the count.
  await expect(page.getByTestId('whatsnew-badge')).toHaveText(/^[1-9]/);
  await page.getByTestId('whatsnew-bell').click();

  const item = page.getByTestId('whatsnew-item-closure');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('“Chez Paulette” may no longer exist according to OpenStreetMap');
  await expect(item.getByTestId('whatsnew-reason')).toContainText('Marked “no longer in use” in OpenStreetMap');
  await expect(item.getByTestId('whatsnew-closure-icon')).toBeVisible();
  await expect(item.getByTestId('whatsnew-unseen')).toBeVisible();
  // Its own type; the friends' types leave it out.
  await page.getByTestId('whatsnew-type-closures').click();
  await expect(item).toBeVisible();
  await page.getByTestId('whatsnew-type-comments').click();
  await expect(item).toHaveCount(0);
  await page.getByTestId('whatsnew-type-closures').click();

  // Tapping it opens the card, where I answer.
  await item.click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toContainText('Chez Paulette');
  await expect(card.getByTestId('closure-maybe')).toBeVisible();
  await card.getByTestId('closure-still-open').click();
  await expect(card.getByTestId('closure-maybe')).toHaveCount(0);

  // Seen: no badge nor dot any more, and no second entry for the same flag.
  await page.getByTestId('card-close').click();
  await expect(page.getByTestId('whatsnew-badge')).toHaveCount(0);
  await expect(page.getByTestId('whatsnew-bell')).toHaveCount(0);
  // The full history stays in Settings › My account › What's new.
  await openWhatsNew(page);
  await expect(item).toHaveCount(1);
  await expect(item.getByTestId('whatsnew-unseen')).toHaveCount(0);
});
