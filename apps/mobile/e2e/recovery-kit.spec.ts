/**
 * The recovery kit step, made quick: the 12 words shown at once, one « Save » (here as in Safari:
 * no password-manager API, so the whole kit is copied in one block) or « I wrote it down », then
 * « Continue » reaches the app. The word check is optional and light (2 words to tap); a reminder
 * stays in Settings and What's new until it is done.
 */
import type { Page } from '@playwright/test';

import { autostart, checkKit, expect, kitWords, openWhatsNew, test } from './helpers';

/** Safari-like: no `PasswordCredential`; what the clipboard receives is kept in `window.__copied`. */
async function likeSafari(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { PasswordCredential?: unknown; __copied: string[] };
    delete w.PasswordCredential;
    w.__copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void w.__copied.push(t) } });
  });
}

const onMap = (page: Page) => expect(page.getByTestId('filter-toggle').filter({ visible: true })).toBeVisible({ timeout: 30_000 });

test('hosted guest: « Save » then « Continue » opens the map; the check reminder stays until done', async ({ page }) => {
  test.setTimeout(120_000);
  await likeSafari(page);
  await page.goto(autostart('/welcome/guest-kit'));
  // The words at once (after the wait for the hosted space, none here), no « Show my phrase ».
  await expect(page.getByTestId('guest-kit-warning')).toBeVisible({ timeout: 30_000 });
  const words = await kitWords(page);
  await expect(page.getByTestId('kit')).toContainText('Make sure nobody can see your screen.');
  for (const gone of ['Show my phrase', 'Copy the address', 'Copy the notes', 'Sharing is not available']) await expect(page.getByText(gone)).toHaveCount(0);
  // « Continue » says why it waits.
  await expect(page.getByTestId('kit-next')).toBeDisabled();
  await expect(page.getByTestId('kit-next-hint')).toBeVisible();

  await page.getByTestId('kit-save').click();
  await expect(page.getByTestId('kit-message')).toHaveText('Copied — paste it into your notes or password manager.');
  // One block: the words without their numbers, and the notes.
  const copied = (await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).filter(Boolean);
  expect(copied).toHaveLength(1);
  expect(copied[0]).toContain(`Password: ${words.join(' ')}`);
  expect(copied[0]).toContain('Key fingerprint: ');
  await expect(page.getByTestId('kit-next-hint')).toHaveCount(0);
  await page.getByTestId('kit-next').click();
  await onMap(page);

  // Reminded in Settings and What's new; « Check later » keeps it.
  await page.goto(autostart('/settings'));
  await expect(page.getByTestId('settings-kit-verify')).toContainText('Check your recovery phrase');
  await page.goto(autostart('/'));
  await onMap(page);
  await openWhatsNew(page);
  await page.getByTestId('whatsnew-kit-verify').click();
  await expect(page.getByTestId('kit-check')).toBeVisible();
  await page.getByTestId('kit-later').click();
  await expect(page.getByTestId('whatsnew-kit-verify')).toBeVisible();

  // A wrong word says so; the right ones end it, and the reminder goes.
  await page.goto(autostart('/kit'));
  const q = page.getByTestId('kit-q-0');
  const at = Number((await q.getAttribute('aria-label'))!.replace('Word ', ''));
  await q.locator('[role="radio"]').filter({ hasNotText: new RegExp(`^${words[at - 1]}$`) }).first().click();
  await page.getByTestId('kit-q-1').locator('[role="radio"]').first().click();
  await page.getByTestId('kit-confirm').click();
  await expect(page.getByTestId('kit-wrong')).toBeVisible();
  await page.goto(autostart('/kit'));
  await checkKit(page, words);
  await page.goto(autostart('/settings'));
  await expect(page.getByTestId('settings')).toBeVisible();
  await expect(page.getByTestId('settings-kit-verify')).toHaveCount(0);
  await expect(page.getByTestId('settings-kit-reminder')).toHaveCount(0);
  await page.goto(autostart('/whatsnew'));
  await expect(page.getByTestId('whatsnew')).toBeVisible();
  await expect(page.getByTestId('whatsnew-kit-verify')).toHaveCount(0);
});

test('kit screen: « I wrote it down » then « Continue », nothing else asked', async ({ page }) => {
  await page.goto(autostart('/'));
  await onMap(page);
  await page.goto(autostart('/kit'));
  await kitWords(page);
  await page.getByTestId('kit-noted').click();
  await page.getByTestId('kit-next').click();
  await onMap(page);
  await page.goto(autostart('/settings/account'));
  await expect(page.getByTestId('settings-kit-unverified')).toContainText('Phrase not checked yet.');
});
