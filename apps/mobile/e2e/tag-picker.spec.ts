/**
 * The hierarchical tag picker: the top-level tags first, a tag's sub-tags behind its "n ›" button
 * (breadcrumb, back), a sub-tag chosen without its parent (the parent partly selected, the card
 * says "Restaurant › Italian"), a new sub-tag created at the level shown, the search over every
 * level, the keyboard on the web, and the same drill-down in the filter panel.
 */
import { autostart, demo, expect, manageCard, openFilters, openMap, openPin, test } from './helpers';

// Demo data: Le Comptoir du Relais is one of my restaurants; "Pizza" is a sub-tag of "Restaurant".
const RELAIS = { id: demo(2), lat: 48.8519, lon: 2.3388 };

test('choose Restaurant, then a new Italian sub-tag, on a place', async ({ page }) => {
  await openMap(page);
  await openPin(page, RELAIS.id, RELAIS.lat, RELAIS.lon);
  const card = page.getByTestId('place-card');
  await manageCard(card);
  const picker = card.getByTestId('tag-picker');

  // Top level only: Restaurant (selected) with its sub-tags behind "1 ›"; Pizza is one level down.
  await expect(picker.getByTestId('tag-option-Restaurant')).toHaveAttribute('aria-checked', 'true');
  await expect(picker.getByTestId('tag-option-Pizza')).toHaveCount(0);
  const open = picker.getByTestId('tag-picker-open-Restaurant');
  await expect(open).toHaveText('1 ›');
  await expect(open).toHaveAccessibleName('Restaurant, 1 sub-tag, open');

  // Untick Restaurant, open its sub-tags: breadcrumb and back button.
  await picker.getByTestId('tag-option-Restaurant').click();
  await expect(card.getByTestId('tag-selected-Restaurant')).toHaveCount(0);
  await open.click();
  await expect(picker.getByTestId('tag-picker-crumbs')).toContainText('All tags›Restaurant');
  await expect(picker.getByTestId('tag-option-Pizza')).toBeVisible();
  await expect(picker.getByTestId('tag-option-Bar')).toHaveCount(0);

  // A new sub-tag at this level: under Restaurant, in a shade of its red, and chosen.
  await picker.getByTestId('tag-picker-new').click();
  await picker.getByTestId('tag-picker-new-name').fill('Italian');
  await picker.getByTestId('tag-picker-new-save').click();
  await expect(picker.getByTestId('tag-option-Italian')).toHaveAttribute('aria-checked', 'true');
  await expect(card.getByTestId('tag-selected-Italian')).toHaveText('★ Restaurant › Italian');
  // The same name again only selects it.
  await picker.getByTestId('tag-picker-new').click();
  await picker.getByTestId('tag-picker-new-name').fill('pizza');
  await picker.getByTestId('tag-picker-new-save').click();
  await expect(picker.getByTestId('tag-option-Pizza')).toHaveAttribute('aria-checked', 'true');
  await picker.getByTestId('tag-option-Pizza').click();

  // Back to the top: Restaurant itself is not chosen, but partly (a sub-tag is).
  await picker.getByTestId('tag-picker-back').click();
  await expect(picker.getByTestId('tag-picker-crumbs')).toHaveCount(0);
  await expect(picker.getByTestId('tag-option-Restaurant')).toHaveAttribute('aria-checked', 'mixed');
  await expect(picker.getByTestId('tag-option-Restaurant')).toHaveAccessibleName('Restaurant, partly selected: 1 sub-tag');
  await expect(picker.getByTestId('tag-picker-open-Restaurant')).toHaveText('2 ›');

  // Read mode: the place has the sub-tag, shown with its parent.
  await card.getByTestId('card-done').click();
  await expect(card.getByTestId('card-tag-Italian')).toHaveText('Restaurant › Italian');
  await expect(card.getByTestId('card-tag-Restaurant')).toHaveCount(0);

  // The new sub-tag is in tag management, under Restaurant.
  await page.goto(autostart('/tags'));
  await page.getByTestId('tag-row-Italian').click();
  await expect(page.getByTestId('tag-preview')).toHaveText('Restaurant › Italian');
  await expect(page.getByTestId('tag-color-shade')).toHaveAttribute('aria-checked', 'true');
});

test('the search jumps to a sub-tag; the keyboard opens a level and goes back', async ({ page }) => {
  await openMap(page);
  await openPin(page, RELAIS.id, RELAIS.lat, RELAIS.lon);
  const card = page.getByTestId('place-card');
  await manageCard(card);
  const picker = card.getByTestId('tag-picker');

  await picker.getByTestId('tag-picker-search').fill('piz');
  // Every level searched, each match with its path.
  await expect(picker.getByTestId('tag-option-Pizza')).toHaveText('Restaurant › Pizza');
  await expect(picker.getByTestId('tag-option-Bar')).toHaveCount(0);
  await picker.getByTestId('tag-option-Pizza').click();
  await expect(card.getByTestId('tag-selected-Pizza')).toHaveText('Restaurant › Pizza');
  await picker.getByTestId('tag-picker-search').fill('nothing like it');
  await expect(picker.getByTestId('tag-picker-no-match')).toBeVisible();
  // Create it from the search, at the top level.
  await expect(picker.getByTestId('tag-picker-create-query')).toHaveText('+ Create “nothing like it”');
  await picker.getByTestId('tag-picker-search').fill('');
  await expect(picker.getByTestId('tag-option-Bar')).toBeVisible();

  // Keyboard: Tab to the sub-tags button, Enter opens the level; Enter on back returns.
  await picker.getByTestId('tag-picker-open-Restaurant').focus();
  await page.keyboard.press('Enter');
  await expect(picker.getByTestId('tag-picker-crumbs')).toBeVisible();
  await expect(picker.getByTestId('tag-option-Pizza')).toHaveAttribute('aria-checked', 'true');
  await picker.getByTestId('tag-picker-back').focus();
  await page.keyboard.press('Enter');
  await expect(picker.getByTestId('tag-picker-crumbs')).toHaveCount(0);
  await expect(picker.getByTestId('tag-option-Restaurant')).toHaveAttribute('aria-checked', 'true');
});

test('filters: drill down from Restaurant to Pizza; a parent still includes its sub-tags', async ({ page }) => {
  await openMap(page);
  await openFilters(page);
  const tags = page.getByTestId('filter-tags');
  await expect(tags.getByTestId('filter-tag-Pizza')).toHaveCount(0);

  // Restaurant: its places, Pizza ones included.
  await tags.getByTestId('filter-tag-Restaurant').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/^\d+ of \d+ places$/);
  const restaurants = Number(((await page.getByTestId('filter-count').textContent()) ?? '').match(/\d+/)![0]);
  expect(restaurants).toBeGreaterThan(1);
  await tags.getByTestId('filter-tag-Restaurant').click();

  // Its sub-tags, then Pizza only.
  await tags.getByTestId('filter-tags-open-Restaurant').click();
  await expect(tags.getByTestId('filter-tags-crumbs')).toContainText('Restaurant');
  await tags.getByTestId('filter-tag-Pizza').click();
  await expect(page.getByTestId('filter-count')).toHaveText(/^1 of \d+ places$/);
  await tags.getByTestId('filter-tags-crumb-root').click();
  await expect(tags.getByTestId('filter-tag-Restaurant')).toHaveAttribute('aria-checked', 'mixed');

  // Folded: the active filter says which tag.
  await page.getByTestId('filter-toggle').click();
  await expect(page.getByTestId('filter-summary')).toContainText('Pizza');
});
