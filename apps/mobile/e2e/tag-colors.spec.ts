/**
 * Tag colours and icons: "Suggest colors" in tag management (preview with ticks, apply in one change,
 * undo), the default colour of a new sub-tag (a shade of its parent), and the new icons (lotus for
 * spa and massage, washing machine for laundries) in the icon picker.
 */
import { autostart, expect, test } from './helpers';

test('"Suggest colors": only the ticked tags change, in one change that one undo reverts', async ({ page }) => {
  await page.goto(autostart('/tags'));
  // Demo data: "Pizza" is a sub-tag of "Restaurant" (red) in orange, a palette colour.
  await page.getByTestId('tag-row-Pizza').click();
  await expect(page.getByTestId('tag-color-orange')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('tag-cancel').click();

  await page.getByTestId('tag-suggest').click();
  const panel = page.getByTestId('suggest-colors');
  await expect(panel).toBeVisible();
  // Pizza is offered a shade of Restaurant's red, ticked.
  const pizza = panel.getByTestId('suggest-row-Pizza');
  await expect(pizza).toHaveAttribute('aria-checked', 'true');
  await expect(pizza).toHaveAttribute('aria-label', /^Pizza: new color #[0-9A-F]{6}$/);

  // Untick everything, then tick Pizza only.
  await panel.getByTestId('suggest-none').click();
  await expect(pizza).toHaveAttribute('aria-checked', 'false');
  await expect(panel.getByTestId('suggest-apply')).toHaveText('Apply');
  await pizza.click();
  await expect(pizza).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByTestId('suggest-apply')).toHaveText('Apply to 1 tag');
  await panel.getByTestId('suggest-apply').click();

  await expect(page.getByTestId('suggest-applied')).toHaveText('New colors applied to 1 tag.');
  // Pizza now has a shade (outside the palette); the unticked tags kept theirs.
  await page.getByTestId('tag-row-Pizza').click();
  await expect(page.getByTestId('tag-color-custom')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('tag-color-orange')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('tag-cancel').click();
  await page.getByTestId('tag-row-Bar').click();
  await expect(page.getByTestId('tag-color-violet')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('tag-cancel').click();

  // One undo puts it back.
  await page.getByTestId('suggest-undo').click();
  await expect(page.getByTestId('suggest-applied')).toHaveCount(0);
  await page.getByTestId('tag-row-Pizza').click();
  await expect(page.getByTestId('tag-color-orange')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('tag-color-custom')).toHaveCount(0);
});

test('"Suggest colors" can be cancelled without changing anything', async ({ page }) => {
  await page.goto(autostart('/tags'));
  await page.getByTestId('tag-suggest').click();
  await expect(page.getByTestId('suggest-colors')).toBeVisible();
  await page.getByTestId('suggest-cancel').click();
  await expect(page.getByTestId('suggest-colors')).toHaveCount(0);
  await expect(page.getByTestId('suggest-applied')).toHaveCount(0);
  await page.getByTestId('tag-row-Pizza').click();
  await expect(page.getByTestId('tag-color-orange')).toHaveAttribute('aria-checked', 'true');
});

test('a new sub-tag gets a shade of its parent; the picker has the lotus and laundry icons', async ({ page }) => {
  await page.goto(autostart('/tags'));
  await page.getByTestId('tag-addsub-Restaurant').click();
  await expect(page.getByTestId('tag-editor')).toBeVisible();
  // The default colour: a shade of Restaurant's red, offered and selected next to the palette.
  await expect(page.getByTestId('tag-color-shade')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('tag-cancel').click();

  await page.getByTestId('tag-new').click();
  await expect(page.getByTestId('tag-icon-lotus')).toBeVisible();
  await expect(page.getByTestId('tag-icon-laundry')).toBeVisible();
  for (const icon of ['cake', 'steak', 'mountain', 'pharmacy', 'airplane', 'friends']) await expect(page.getByTestId(`tag-icon-${icon}`)).toBeVisible();
  // The name suggests the icon: lotus for a spa, the washing machine for a laundry.
  await page.getByTestId('tag-name').fill('Spa & massages');
  await expect(page.getByTestId('tag-icon-lotus')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('tag-name').fill('Laveries');
  await expect(page.getByTestId('tag-icon-laundry')).toHaveAttribute('aria-checked', 'true');
  // A French name: its French label; the app is in English, so it reads "Laundry" (the dictionary).
  await expect(page.getByTestId('tag-name-other')).toHaveValue('Laveries');
  await page.getByTestId('tag-save').click();
  await expect(page.getByTestId('tag-row-Laundry')).toBeVisible();
});
