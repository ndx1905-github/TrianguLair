import { readFile, writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { autostart, demo, expect, jump, manageCard, openFilters, openMap, savedOnDevice, test } from './helpers';

const MUSEUM = 'Musée d’Orsay';
const BAKERY = 'Du Pain et des Idées';
const BAR = 'Le Baron Rouge';

async function openRow(page: Page, name: string) {
  await page.getByTestId(`row-${name}`).click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toHaveCount(1);
  return card;
}

test('simple form: the essentials, "More details", "Not tested yet" on the card, the pin and the filter', async ({ page }) => {
  await openMap(page);
  // The example museum is "to try": "Not tested yet", a small badge on its pin.
  await jump(page, 48.86, 2.3266, 15);
  await expect(page.locator(`[data-pin-id="${demo(3)}"]`)).toHaveAttribute('data-not-tested', '1');

  await page.getByTestId('tab-places').click();
  await openFilters(page);
  await expect(page.getByTestId('filter-status-to_try').filter({ visible: true })).toContainText('Not tested yet');
  const card = await openRow(page, MUSEUM);
  await expect(card.getByTestId('card-not-tested')).toHaveText('Not tested yet');
  await manageCard(card);
  // Always there: tags, ♥, "Not tested yet", comment, sharing. Empty rating, price and status: hidden.
  await expect(card.getByTestId('favorite-toggle')).toHaveAttribute('aria-checked', 'false');
  await expect(card.getByTestId('not-tested-toggle')).toHaveAttribute('aria-checked', 'true');
  await expect(card.getByTestId('comment')).toBeVisible();
  await expect(card.getByTestId('sharing')).toBeVisible();
  await expect(card.getByTestId('rating')).toHaveCount(0);
  await expect(card.getByTestId('price')).toHaveCount(0);
  await expect(card.getByTestId('status')).toHaveCount(0);
  await card.getByTestId('more-details').click();
  await expect(card.getByTestId('rating')).toBeVisible();
  await expect(card.getByTestId('price')).toBeVisible();
  await expect(card.getByTestId('status')).toBeVisible();
  await expect(card.getByTestId('more-details')).toHaveCount(0);

  // ♥ turns "Not tested yet" off (a favourite has been tested).
  await card.getByTestId('favorite-toggle').click();
  await expect(card.getByTestId('favorite-toggle')).toHaveAttribute('aria-checked', 'true');
  await expect(card.getByTestId('not-tested-toggle')).toHaveAttribute('aria-checked', 'false');
  await card.getByTestId('card-done').click();
  await expect(card.getByTestId('card-favorite')).toContainText('♥');
  await expect(card.getByTestId('card-not-tested')).toHaveCount(0);
  await savedOnDevice(page);

  // The detailed form (Settings): every field, without "More details".
  await page.goto(autostart('/settings/display'));
  await page.getByTestId('settings-form-detailed').click();
  await expect(page.getByTestId('settings-form-detailed')).toHaveAttribute('aria-checked', 'true');
  await page.goto(autostart('/list'));
  const again = await openRow(page, MUSEUM);
  await manageCard(again);
  await expect(again.getByTestId('price')).toBeVisible();
  await expect(again.getByTestId('more-details')).toHaveCount(0);
});

/** The worksheet XML of an exported .xlsx, and a way to write it back. */
function sheetOf(bytes: Uint8Array) {
  const files = unzipSync(bytes);
  const xml = strFromU8(files['xl/worksheets/sheet1.xml']!);
  return {
    xml,
    write: (next: string) => zipSync({ ...files, 'xl/worksheets/sheet1.xml': strToU8(next) }),
  };
}

test('spreadsheet: export, edit comments in the file, re-import with a preview, apply, undo', async ({ page }, testInfo) => {
  await openMap(page);
  await page.getByTestId('tab-places').click();
  await page.getByTestId('open-import').click();
  await page.getByTestId('open-sheet').click();
  await expect(page.getByTestId('sheet-screen')).toBeVisible();

  // "Only those without a comment": the commented examples are not in that file.
  await page.getByTestId('sheet-no-comment').click();
  let download = page.waitForEvent('download');
  await page.getByTestId('sheet-export-xlsx').click();
  const noComment = sheetOf(new Uint8Array(await readFile(await (await download).path())));
  expect(noComment.xml).toContain(MUSEUM);
  expect(noComment.xml).not.toContain('Escargot pistache-chocolat.');
  await page.getByTestId('sheet-no-comment').click();

  download = page.waitForEvent('download');
  await page.getByTestId('sheet-export-xlsx').click();
  const dl = await download;
  expect(dl.suggestedFilename()).toMatch(/^triangulair-places-\d{4}-\d\d-\d\d\.xlsx$/);
  const sheet = sheetOf(new Uint8Array(await readFile(await dl.path())));
  expect(sheet.xml).toContain('>id<');
  expect(sheet.xml).toContain('Escargot pistache-chocolat.');
  // Two comments edited in the file, as a spreadsheet application would.
  const edited = sheet.write(
    sheet.xml.replace('Escargot pistache-chocolat.', 'Escargot pistache, ask for it warm.').replace('Oysters on Sunday morning.', 'Oysters on Sunday, natural wine.'),
  );
  const file = testInfo.outputPath('edited.xlsx');
  await writeFile(file, edited);

  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('sheet-pick').click();
  await (await chooser).setFiles(file);
  const preview = page.getByTestId('sheet-preview');
  await expect(preview).toBeVisible();
  await expect(page.getByTestId('sheet-preview-counts')).toContainText('Changed: 2');
  const bakery = page.getByTestId(`sheet-row-${BAKERY}`);
  await expect(bakery).toContainText('Comment: Escargot pistache-chocolat. → Escargot pistache, ask for it warm.');
  await expect(bakery.getByTestId('sheet-change-comment')).toHaveCount(1);
  await expect(bakery.locator('[data-testid^="sheet-change-"]')).toHaveCount(1);
  // Only the bakery: the bar's row is unticked.
  await page.getByTestId(`sheet-row-${BAR}`).click();
  await expect(page.getByTestId(`sheet-row-${BAR}`)).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('sheet-apply')).toHaveText('Apply to 1 place');
  await page.getByTestId('sheet-apply').click();
  await expect(page.getByTestId('sheet-message')).toHaveText('1 place updated.');
  await savedOnDevice(page);

  await page.goto(autostart('/list'));
  let card = await openRow(page, BAKERY);
  await expect(card.getByTestId('card-my-comment')).toContainText('Escargot pistache, ask for it warm.');
  await page.goto(autostart('/list'));
  card = await openRow(page, BAR);
  await expect(card.getByTestId('card-my-comment')).toContainText('Oysters on Sunday morning.');

  // Undo the whole import.
  await page.goto(autostart('/sheet'));
  await page.getByTestId('sheet-undo').click();
  await expect(page.getByTestId('sheet-message')).toHaveText('The import was undone.');
  await savedOnDevice(page);
  await page.goto(autostart('/list'));
  card = await openRow(page, BAKERY);
  await expect(card.getByTestId('card-my-comment')).toContainText('Escargot pistache-chocolat.');
});

test('spreadsheet: comment language and versions in other languages, possibly outdated versions, invalid codes', async ({ page }, testInfo) => {
  await page.goto(autostart('/sheet'));
  await expect(page.getByTestId('sheet-screen')).toBeVisible();
  // The language column and one column per app language, to fill.
  const download = page.waitForEvent('download');
  await page.getByTestId('sheet-export-xlsx').click();
  const sheet = sheetOf(new Uint8Array(await readFile(await (await download).path())));
  for (const h of ['comment_lang', 'comment (en)', 'comment (fr)']) expect(sheet.xml).toContain(`>${h}<`);

  const reimport = async (name: string, csv: string) => {
    const file = testInfo.outputPath(name);
    await writeFile(file, csv);
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('sheet-pick').click();
    await (await chooser).setFiles(file);
    await expect(page.getByTestId('sheet-preview')).toBeVisible();
  };

  // French headers, a version in English, an invalid column and an invalid code.
  await reimport(
    'langs.csv',
    `id,comment,langue du commentaire,commentaire (en),comment (english)\n${demo(1)},Escargot pistache-chocolat.,fr,Pistachio-chocolate escargot.,x\n${demo(6)},Oysters on Sunday morning.,not a code,,\n`,
  );
  await expect(page.getByTestId('sheet-preview-counts')).toContainText('Changed: 1');
  const warnings = page.getByTestId('sheet-warnings');
  await expect(warnings).toContainText('Column "comment (english)" ignored');
  await expect(warnings).toContainText('Row 3: language "not a code" ignored');
  const bakery = page.getByTestId(`sheet-row-${BAKERY}`);
  await expect(bakery.getByTestId('sheet-change-commentLang')).toHaveText('Comment language: (empty) → fr');
  await expect(bakery.getByTestId('sheet-change-translation-en')).toHaveText('Comment (en): (empty) → Pistachio-chocolate escargot.');
  await page.getByTestId('sheet-apply').click();
  await expect(page.getByTestId('sheet-message')).toHaveText('1 place updated.');

  // The comment changes in the file, not its English version: marked possibly outdated.
  await reimport('outdated.csv', `id,comment,comment (en)\n${demo(1)},"Escargot pistache-chocolat, servi tiède.",Pistachio-chocolate escargot.\n`);
  await expect(bakery.getByTestId('sheet-change-comment')).toBeVisible();
  await expect(bakery.getByTestId('sheet-change-translation-en')).toHaveText('Comment (en): possibly outdated, the comment changed but not this version');
  await page.getByTestId('sheet-apply').click();
  await expect(page.getByTestId('sheet-message')).toHaveText('1 place updated.');
  await savedOnDevice(page);

  // Exported again: the language and the version are in the file.
  const csvDownload = page.waitForEvent('download');
  await page.getByTestId('sheet-export-csv').click();
  const csv = await readFile(await (await csvDownload).path(), 'utf8');
  expect(csv).toContain('comment_lang,comment (en),comment (fr)');
  expect(csv).toContain('"Escargot pistache-chocolat, servi tiède.",fr,Pistachio-chocolate escargot.,');
});
