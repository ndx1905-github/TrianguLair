/**
 * "Tidy my tags" (Settings › Tags): on the fixture data plus a few messy tags made here (invented
 * names), the assistant proposes merging duplicates, renaming a name that means another concept
 * under its parent, and moving a tag to where it usually sits; a proposal can be rejected, the
 * batch applied, then undone. And a tag reads in the app language (one concept, two labels).
 */
import type { Page } from '@playwright/test';

import { autostart, expect, savedOnDevice, test } from './helpers';

/** A new tag; `shown`: how it reads in the app language (its row). */
async function newTag(page: Page, name: string, parent?: string, shown = name): Promise<void> {
  await page.getByTestId(parent ? `tag-addsub-${parent}` : 'tag-new').click();
  await page.getByTestId('tag-name').fill(name);
  await page.getByTestId('tag-save').click();
  await expect(page.getByTestId(`tag-row-${shown}`).first()).toBeVisible();
}

test('tidy my tags: merge, rename and move proposals with a preview; reject one, apply, undo', async ({ page }) => {
  // In French: "Market" and "Markets" (English) both read "Marché".
  await page.goto(autostart('/tags?lang=fr'));
  await expect(page.getByTestId('tag-row-Café')).toBeVisible({ timeout: 30_000 });
  await newTag(page, 'Market', undefined, 'Marché');
  await newTag(page, 'Markets', undefined, 'Marché');
  await expect(page.getByTestId('tag-row-Marché')).toHaveCount(2);
  await newTag(page, 'Snack');
  await newTag(page, 'Grec', 'Snack');
  await newTag(page, 'Brunch');

  await page.getByTestId('tag-tidy').click();
  await expect(page.getByTestId('tidy-screen')).toBeVisible();
  const merge = page.locator('[data-testid^="tidy-merge:"]').filter({ hasText: 'Markets' });
  await expect(merge).toContainText('Market');
  await expect(merge.locator('[data-testid^="tidy-to-"]')).toHaveText('→ Marché');
  const rename = page.locator('[data-testid^="tidy-rename:"]');
  await expect(rename).toContainText('Snack › Grec');
  await expect(rename.locator('[data-testid^="tidy-to-"]')).toHaveText('→ Snack › Kebab');
  const move = page.locator('[data-testid^="tidy-move:"]').filter({ hasText: 'Brunch' });
  await expect(move.locator('[data-testid^="tidy-to-"]')).toHaveText('→ Café › Brunch');

  // Reject the move; apply the rest.
  await move.locator('[data-testid^="tidy-toggle-"]').click();
  await expect(move.locator('[data-testid^="tidy-toggle-"]')).toHaveText('Accepter');
  await page.getByTestId('tidy-apply').click();
  await expect(page.getByTestId('tidy-done')).toContainText('appliqué');
  // Left to propose: the rejected move, not the merge.
  await expect(page.locator('[data-testid^="tidy-move:"]').filter({ hasText: 'Brunch' })).toBeVisible();
  await expect(page.locator('[data-testid^="tidy-merge:"]').filter({ hasText: 'Markets' })).toHaveCount(0);

  await savedOnDevice(page);
  await page.goto(autostart('/tags?lang=fr'));
  await expect(page.getByTestId('tag-row-Café')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('tag-row-Marché')).toHaveCount(1);
  await expect(page.getByTestId('tag-row-Kebab')).toBeVisible();
  await expect(page.getByTestId('tag-row-Grec')).toHaveCount(0);

  // Undo the whole batch (kept on the device).
  await page.getByTestId('tag-tidy').click();
  await page.getByTestId('tidy-undo').click();
  await expect(page.getByTestId('tidy-done')).toHaveCount(0);
  await savedOnDevice(page);
  await page.goto(autostart('/tags?lang=fr'));
  await expect(page.getByTestId('tag-row-Café')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('tag-row-Marché')).toHaveCount(2);
  await expect(page.getByTestId('tag-row-Grec')).toBeVisible();
});

test('one tag, two languages: a French name reads in English, its English label can be edited', async ({ page }) => {
  await page.goto(autostart('/tags'));
  await expect(page.getByTestId('tag-row-Café')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('tag-new').click();
  await page.getByTestId('tag-name').fill('Glaces');
  // Written in French: the English label comes from the dictionary.
  await page.getByTestId('tag-save').click();
  await expect(page.getByTestId('tag-row-Ice cream')).toBeVisible();
  await page.getByTestId('tag-row-Ice cream').click();
  await expect(page.getByTestId('tag-name-other')).toHaveValue('Glaces');
  await page.getByTestId('tag-name').fill('Gelato');
  await page.getByTestId('tag-save').click();
  await expect(page.getByTestId('tag-row-Gelato')).toBeVisible();
  // In French, the French label.
  await savedOnDevice(page);
  await page.goto(autostart('/tags?lang=fr'));
  await expect(page.getByTestId('tag-row-Glaces')).toBeVisible({ timeout: 30_000 });
});
