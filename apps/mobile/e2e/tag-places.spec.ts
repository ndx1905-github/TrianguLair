/**
 * The places of a tag, from tag management: the "n places" of a tag row opens them (sub-tags
 * labelled, OSM category marked), a place opens its card on the map, and "Show on the map" filters
 * the map on the tag.
 */
import { autostart, demo, expect, openFilters, test } from './helpers';

test('tag row → its places → a tap opens the card on the map', async ({ page }) => {
  await page.goto(autostart('/tags'));
  await page.getByTestId('tag-places-open-Restaurant').click();
  const list = page.getByTestId('tag-places');
  await expect(page.getByTestId('tag-places-count')).toContainText(/Restaurant · \d+ places/);
  // Demo: Le Comptoir du Relais, an OSM restaurant tagged Restaurant; the list is sorted by name.
  const relais = list.getByTestId(`tag-place-${demo(2)}`);
  await expect(relais).toContainText('Le Comptoir du Relais');
  const names = await list.locator('[data-testid^="tag-place-"]').allInnerTexts();
  const sorted = [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  expect(names).toEqual(sorted);

  await relais.click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toContainText('Le Comptoir du Relais');
});

test('"Show on the map" filters the map on the tag; the row itself still edits the tag', async ({ page }) => {
  await page.goto(autostart('/tags'));
  await page.getByTestId('tag-row-Bar').click();
  await expect(page.getByTestId('tag-editor')).toBeVisible();
  await page.getByTestId('tag-cancel').click();

  await page.getByTestId('tag-places-open-Bar').click();
  await expect(page.getByTestId(`tag-place-${demo(6)}`)).toContainText('Le Baron Rouge');
  await page.getByTestId('tag-places-map').click();
  await openFilters(page);
  await expect(page.getByTestId('filter-tag-Bar').filter({ visible: true })).toHaveAttribute('aria-checked', 'true');
});
