/**
 * Links on an iPhone (links/iosLinks.ts): iOS opens links in Safari, never in the web app installed
 * on the home screen, and Safari has its own storage. Emulated here with an iPhone Safari user agent
 * (and `navigator.standalone` for the installed app).
 */
import type { Page } from '@playwright/test';

import { autostart, expect, openMap, test } from './helpers';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const b64 = (bytes: number[]) => Buffer.from(Uint8Array.from(bytes)).toString('base64url');
const fill = (n: number) => Array.from({ length: n }, () => 7);
const LIST = b64([1, 1, ...fill(60), ...new TextEncoder().encode('https://friends.example.net/pub/')]);

test.use({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 }, locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });

/** The installed home-screen app: Safari's `navigator.standalone`, and a clipboard that needs a tap. */
async function installedApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = ((d: PermissionDescriptor) =>
      (d.name as string) === 'clipboard-read' ? Promise.resolve({ state: 'prompt' } as PermissionStatus) : query(d)) as typeof navigator.permissions.query;
  });
}

test('in iPhone Safari, an action link first says to paste it into the installed app', async ({ page }) => {
  await page.goto(`/l#${LIST}`);
  const card = page.getByTestId('ios-link-warning');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('Already installed TrianguLair on your home screen?');
  await expect(card).toContainText('paste it in “I have a link”');
  // The secret part of the link is no longer in the address bar while the card is shown.
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('');
  expect(page.url()).not.toContain(LIST);

  await page.getByTestId('ios-link-copy').click();
  await expect(page.getByTestId('ios-link-copied')).toBeVisible();
  const origin = new URL(page.url()).origin;
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${origin}/l#${LIST}`);

  // No app yet: continue here, with the usual first-launch guidance.
  await page.getByTestId('ios-link-continue').click();
  await expect(page.getByTestId('ios-link-warning')).toHaveCount(0);
  await expect(page.getByTestId('open-notice-setup-first')).toBeVisible({ timeout: 30_000 });
});

test('in iPhone Safari, the card is in French too', async ({ browser }) => {
  const ctx = await browser.newContext({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  const page = await ctx.newPage();
  await page.goto(`/l#${LIST}`);
  await expect(page.getByTestId('ios-link-warning')).toContainText('Vous avez déjà installé TrianguLair sur l’écran d’accueil ?', { timeout: 30_000 });
  await expect(page.getByTestId('ios-link-copy')).toHaveText('Copier le lien');
  await expect(page.getByTestId('ios-link-continue')).toHaveText('Je n’ai pas encore l’app — continuer ici');
  await ctx.close();
});

test('in the installed app, links open directly; "Copied a link?" never on the map, only where a link is expected', async ({ page }) => {
  await installedApp(page);
  await page.goto(`/l#${LIST}`);
  await expect(page.getByTestId('open-notice-setup-first')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('ios-link-warning')).toHaveCount(0);

  // The plain map never asks (it did at every opening before).
  await openMap(page);
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('clipboard-ios-ask')).toHaveCount(0);
  // "I have a link" in Friends & lists is always there.
  await page.getByTestId('tab-friends').click();
  await page.getByTestId('friends-open-link').click();
  await expect(page.getByTestId('open-screen')).toBeVisible();

  // Settings › I have a link (reached in the app: a relaunch on Settings opens on the map).
  await openMap(page);
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('settings-section-sharing').click();
  await page.getByTestId('settings-open-link').click();
  await expect(page.getByTestId('open-screen')).toBeVisible();
});

test('in the installed app, a fresh install’s first screen offers to paste a copied link', async ({ page }) => {
  await installedApp(page);
  await page.goto('/?demoSeed=0');
  const ask = page.getByTestId('clipboard-ios-ask');
  await expect(ask).toContainText('Copied a TrianguLair link?', { timeout: 30_000 });
  await page.evaluate((t) => navigator.clipboard.writeText(`Follow my list: ${t}`), `https://friends.example.net/l#${LIST}`);
  await page.getByTestId('clipboard-ios-paste').click();
  await expect(page.getByTestId('open-notice-setup-first')).toBeVisible({ timeout: 30_000 });
});
