/**
 * The first launch inside the Nextcloud app (UX audit, journey C1: 2 screens). The web app built
 * for Nextcloud runs in the frame of the Nextcloud page, at a mocked Nextcloud origin
 * (e2e/ncmock.ts: the app's config and keys API, WebDAV in memory). One welcome screen with the
 * first name from the account and a short Nextcloud note, then the map: no storage step (the
 * folder is connected by itself), and no dialog about the keys over the map's buttons.
 *
 * Needs `npm run build:nextcloud` (the "nextcloud" project of playwright.config.ts).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from './helpers';
import { startMiniDav, type MiniDav } from './minidav';
import { NC, NC_BUILD, mockNextcloud } from './ncmock';

test.skip(!existsSync(join(NC_BUILD, 'index.html')) && process.env['E2E_NC'] !== '1', 'web app for Nextcloud not built');

let dav: MiniDav;
test.beforeEach(async () => {
  dav = await startMiniDav();
});
test.afterEach(async () => {
  await dav.close();
});

test('administrator, first launch in Nextcloud: welcome with the first name, then the map', async ({ page, context }) => {
  const nc = await mockNextcloud(context, dav, { lang: 'fr', keys: { admin: true, enabled: true } });
  await page.goto(`${NC}/index.php/apps/triangulair/`);
  const app = page.frameLocator('#tl');

  // Screen 1: the Nextcloud welcome (in French, the language of the Nextcloud page).
  const welcome = app.getByTestId('welcome-nc');
  await expect(welcome).toBeVisible({ timeout: 60_000 });
  await expect(welcome).toContainText('Bienvenue, Camille');
  await expect(app.getByTestId('profile-name')).toHaveValue('Camille');
  await expect(app.getByTestId('welcome-nc-storage')).toHaveText('Vos lieux sont gardés chiffrés dans Fichiers › TrianguLair.');
  await expect(app.getByTestId('welcome-nc-keys')).toContainText('depuis tout navigateur connecté à votre Nextcloud');
  await expect(app.getByTestId('welcome-start')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/nc-welcome.png' });
  await app.getByTestId('welcome-nc-continue').click();

  // Screen 2: the map. No storage step, no lock, location or import screen.
  await expect(app.getByTestId('open-add')).toBeVisible({ timeout: 30_000 });
  for (const id of ['welcome-storage', 'welcome-lock', 'welcome-location', 'welcome-import']) await expect(app.getByTestId(id)).toHaveCount(0);

  // The keys note was the explanation: seen, the copy kept, and no dialog over the map's buttons.
  await expect.poll(() => nc.keys.noticeSeen).toBe(true);
  await expect.poll(() => nc.keys.stored, { timeout: 30_000 }).toBe(true);
  await expect(app.getByTestId('nc-keys-notice-admin-on')).toHaveCount(0);
  await app.getByTestId('tab-settings').click();
  await app.getByTestId('settings-section-storage').click();
  await expect(app.getByTestId('settings-storage-current')).toContainText('Nextcloud', { timeout: 30_000 });

  // The folder was connected by itself (the certificate is written there).
  await expect.poll(() => [...dav.files.keys()].some((k) => k.startsWith('/TrianguLair/')), { timeout: 30_000 }).toBe(true);
  await page.screenshot({ path: 'test-results/nc-after-welcome.png' });
});

test('another user: the keys copy is a switch in the welcome screen, off unless chosen', async ({ page, context }) => {
  const nc = await mockNextcloud(context, dav, { lang: 'en', displayName: 'Ben', keys: { admin: false, enabled: false, mode: null } });
  await page.goto(`${NC}/index.php/apps/triangulair/`);
  const app = page.frameLocator('#tl');
  await expect(app.getByTestId('welcome-nc')).toContainText('Welcome, Ben', { timeout: 60_000 });
  const keysSwitch = app.getByTestId('welcome-nc-keys-switch');
  await expect(keysSwitch).toHaveAttribute('aria-checked', 'false');
  await app.getByTestId('welcome-nc-continue').click();
  await expect(app.getByTestId('open-add')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => nc.keys.noticeSeen).toBe(true);
  expect(nc.keys.enabled).toBe(false);
  expect(nc.keys.stored).toBe(false);
  await expect(app.getByTestId('nc-keys-notice-user-offer')).toHaveCount(0);
});
