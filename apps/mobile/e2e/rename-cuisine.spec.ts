/**
 * My name for a place (the card's manage mode): an OpenStreetMap place keeps its OSM name and shows
 * mine wherever I see it (card, list, search), back to the OSM name in one tap; my own point is
 * renamed itself. And the cuisine OpenStreetMap gives a restaurant, offered as sub-tags of my
 * "Restaurant" tag with a check box each, nothing ticked, added only when I tick and tap, never twice.
 */
import { autostart, expect, manageCard, openMap, openPin, savedOnDevice, test } from './helpers';

// The fixture place saved in fixture mode (src/data/demo.ts): cuisine=italian;pizza, my tags Pizza (a sub-tag of Restaurant) and Restaurant.
const LUCIA = { id: 'osm:node/9123456702', name: 'Trattoria Da Lucia', lat: 48.8591004, lon: 2.3621507 };
const BARON = { id: 'local:demoplace06', name: 'Le Baron Rouge', lat: 48.8496, lon: 2.3782 };

test('rename an OpenStreetMap place (my name shown everywhere, the OSM name kept), and my own point', async ({ page }) => {
  await openMap(page);
  await openPin(page, LUCIA.id, LUCIA.lat, LUCIA.lon);
  const card = page.getByTestId('place-card');
  await manageCard(card);
  const input = card.getByTestId('name-input');
  await expect(input).toHaveValue(LUCIA.name);
  await expect(card.getByTestId('name-osm')).toContainText('instead of the OpenStreetMap name');
  await input.fill('Chez Lucia');
  await input.press('Enter');
  await expect(card.getByTestId('name-osm')).toHaveText(`OpenStreetMap name: ${LUCIA.name}`);
  await card.getByTestId('card-done').click();
  await expect(card).toContainText('Chez Lucia');

  // The list and its search show my name, and find the place by either name. The rename is
  // saved on the device (debounced) before the page is left.
  await savedOnDevice(page);
  await page.goto(autostart('/list'));
  await expect(page.getByTestId('row-Chez Lucia')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId(`row-${LUCIA.name}`)).toHaveCount(0);
  await page.getByTestId('list-search').fill('trattoria');
  await expect(page.getByTestId('row-Chez Lucia')).toBeVisible();

  // Back to the OpenStreetMap name.
  await openMap(page);
  await openPin(page, LUCIA.id, LUCIA.lat, LUCIA.lon);
  await manageCard(card);
  await card.getByTestId('name-reset').click();
  await expect(card.getByTestId('name-input')).toHaveValue(LUCIA.name);
  await expect(card.getByTestId('name-reset')).toHaveCount(0);

  // My own point: renamed itself (no OpenStreetMap name to keep).
  await card.getByTestId('card-close').click();
  await openPin(page, BARON.id, BARON.lat, BARON.lon);
  await manageCard(card);
  await expect(card.getByTestId('name-osm')).toHaveCount(0);
  await card.getByTestId('name-input').fill('Baron Rouge (oysters)');
  await card.getByTestId('name-input').press('Enter');
  await card.getByTestId('card-done').click();
  await expect(card).toContainText('Baron Rouge (oysters)');
});

test('the cuisine OpenStreetMap gives: offered as sub-tags of my Restaurant tag, added on a tap, not offered again', async ({ page }) => {
  await openMap(page);
  await openPin(page, LUCIA.id, LUCIA.lat, LUCIA.lon);
  const card = page.getByTestId('place-card');
  await manageCard(card);
  // Pizza is already one of its sub-tags: only Italian is offered, as a new sub-tag, not ticked.
  const offer = card.getByTestId('cuisine-offer');
  await expect(offer).toContainText('OpenStreetMap gives its cuisine. Tick the sub-tags to add under “Restaurant”:');
  const italian = offer.getByRole('checkbox', { name: 'Italian (new)' });
  await expect(italian).toHaveAttribute('aria-checked', 'false');
  await expect(card.getByTestId('cuisine-add')).toBeDisabled();
  await italian.click();
  await expect(card.getByTestId('cuisine-add')).toHaveText('Add the sub-tag');
  await card.getByTestId('cuisine-add').click();
  await expect(card.getByTestId('cuisine-done')).toHaveText('Added under “Restaurant”: Italian.');
  await card.getByTestId('card-done').click();
  await expect(card.getByTestId('card-tag-Italian')).toBeVisible();
  await expect(card.getByTestId('card-tag-Italian')).toContainText('Restaurant');

  // Nothing left to add.
  await manageCard(card);
  await expect(card.getByTestId('save-editor')).toBeVisible();
  await expect(card.getByTestId('cuisine-offer')).toHaveCount(0);
});

test('a cuisine sub-tag made under “Café” (earlier versions): offered once to move under Restaurant, undone', async ({ page }) => {
  await page.goto(autostart('/tags'));
  await page.getByTestId('tag-addsub-Café').click();
  await page.getByTestId('tag-name').fill('Spanish');
  await page.getByTestId('tag-save').click();
  await expect(page.getByTestId('tag-row-Spanish')).toBeVisible();

  const offer = page.getByTestId('cuisine-cleanup');
  await expect(offer).toContainText('1 cuisine sub-tag is under another tag than “Restaurant”');
  await expect(offer.getByTestId('cuisine-cleanup-Café-Spanish')).toHaveText('Café › Spanish → Restaurant › Spanish');
  await page.getByTestId('cuisine-cleanup-apply').click();
  await expect(page.getByTestId('cuisine-cleanup-done')).toContainText('1 cuisine sub-tag moved under your restaurant tag.');
  await expect(offer).toHaveCount(0);
  await page.getByTestId('tag-row-Spanish').click();
  await expect(page.getByTestId('tag-preview')).toHaveText('Restaurant › Spanish');
  await page.getByTestId('tag-cancel').click();

  // Undo: back under Café (and offered again).
  await page.getByTestId('cuisine-cleanup-undo').click();
  await page.getByTestId('tag-row-Spanish').click();
  await expect(page.getByTestId('tag-preview')).toHaveText('Café › Spanish');
  await page.getByTestId('tag-cancel').click();
  await expect(offer).toBeVisible();
  // "Not now": not offered again.
  await page.getByTestId('cuisine-cleanup-dismiss').click();
  await expect(offer).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('tag-row-Spanish')).toBeVisible({ timeout: 30_000 });
  await expect(offer).toHaveCount(0);
});
