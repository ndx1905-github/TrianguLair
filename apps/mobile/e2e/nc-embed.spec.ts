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

import { expect, preparePage, test } from './helpers';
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
  // A brand-new, empty account: the map offers to import a file or to try the example places.
  await expect(app.getByTestId('empty-import')).toHaveText('Importer depuis Mapstr, Google…', { timeout: 30_000 });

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

test('a new browser of an existing account (keys kept in Nextcloud): its places, never the import or example offer', async ({ page, context, browser }) => {
  // Browser A: the account's first launch, one place added, published to the Nextcloud folder.
  const nc = await mockNextcloud(context, dav, { lang: 'en', keys: { admin: true, enabled: true } });
  await page.goto(`${NC}/index.php/apps/triangulair/`);
  const a = page.frameLocator('#tl');
  await a.getByTestId('welcome-nc-continue').click({ timeout: 60_000 });
  await expect(a.getByTestId('empty-import-offer')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => !!nc.keys.blob, { timeout: 30_000 }).toBe(true);
  const indexBefore = () => [...dav.files].find(([k]) => k.endsWith('/TrianguLair/index.json'))?.[1].etag ?? null;
  await expect.poll(indexBefore, { timeout: 30_000 }).not.toBeNull();
  const first = indexBefore();
  // A manual point (OpenStreetMap services left out: this build has no fixtures).
  await context.route(/overpass|photon|nominatim/, (r) => r.fulfill({ status: 503, body: '' }));
  await page.mouse.click(640, 520, { button: 'right' });
  await expect(async () => {
    await a.getByTestId('drop-point').click({ timeout: 2_000 });
    await expect(a.getByTestId('manual-name')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await a.getByTestId('manual-name').fill('Atelier du Canal');
  await a.getByTestId('save-place').click();
  await expect(a.getByTestId('empty-import-offer')).toHaveCount(0);
  await expect(a.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await expect.poll(indexBefore, { timeout: 60_000 }).not.toBe(first);

  // Browser B: nothing of TrianguLair in it; the copy kept in Nextcloud restores it as a new device.
  const other = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const pageB = await other.newPage();
  const errors = await preparePage(pageB);
  await mockNextcloud(other, dav, { lang: 'en', keys: { ...nc.keys } });
  // Whatever the map shows while the places come, never the empty-account offer.
  const offers: string[] = [];
  await pageB.exposeFunction('tlOfferSeen', (id: string) => offers.push(id));
  await pageB.addInitScript(() => {
    const seen = new Set<string>();
    new MutationObserver(() => {
      for (const id of ['empty-import-offer', 'empty-examples']) {
        if (!seen.has(id) && document.querySelector(`[data-testid="${id}"]`)) {
          seen.add(id);
          (window as unknown as { tlOfferSeen?: (s: string) => void }).tlOfferSeen?.(id);
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await pageB.goto(`${NC}/index.php/apps/triangulair/`);
  const b = pageB.frameLocator('#tl');
  await b.getByTestId('nc-keys-private').click({ timeout: 60_000 });
  await expect(b.getByTestId('open-add')).toBeVisible({ timeout: 60_000 });
  await expect(b.getByTestId('welcome-nc')).toHaveCount(0);
  await expect(b.locator('[data-pin-id]').first()).toBeAttached({ timeout: 60_000 });
  await expect(b.getByTestId('empty-loading')).toHaveCount(0);
  await expect(b.getByTestId('empty-import-offer')).toHaveCount(0);
  await b.getByTestId('tab-settings').click();
  await b.getByTestId('settings-section-advanced').click();
  await expect(b.getByTestId('settings-data-tools')).toBeVisible();
  await expect(b.getByTestId('empty-import-offer')).toHaveCount(0);
  expect(offers).toEqual([]);
  expect(errors).toEqual([]);
  await other.close();
});
