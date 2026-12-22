/**
 * The first launch after the UX audit (journey A): welcome → first name → "Where to keep your
 * places?" → map. No lock, location or import screen; import is offered under the empty list and
 * in Settings. Nextcloud is the main path: one address, Login Flow v2 (mocked: e2e/ncmock.ts),
 * then the folder, its public link, the test and the certificate by themselves.
 */
import type { Page } from '@playwright/test';

import { expect, test } from './helpers';
import { startMiniDav, type MiniDav } from './minidav';
import { NC, mockNextcloud } from './ncmock';

let dav: MiniDav;
test.beforeEach(async () => {
  dav = await startMiniDav();
});
test.afterEach(async () => {
  await dav.close();
});

const REMOVED = ['welcome-lock', 'welcome-location', 'welcome-import'];

/** The screens shown, by their testID, until the map. */
async function screen(page: Page, id: string, seen: string[]): Promise<void> {
  await expect(page.getByTestId(id)).toBeVisible({ timeout: 30_000 });
  seen.push(id);
  for (const r of REMOVED) await expect(page.getByTestId(r)).toHaveCount(0);
}

test('first launch: 3 screens to the map, storage offered, nothing else asked', async ({ page }) => {
  const seen: string[] = [];
  await page.goto('/?demoSeed=0');
  await screen(page, 'welcome', seen);
  await page.getByTestId('welcome-start').click();
  await screen(page, 'welcome-profile', seen);
  await expect(page.getByTestId('welcome-profile')).toContainText('Step 1 of 2');
  await page.getByTestId('profile-name').fill('Sam');
  await page.getByTestId('profile-continue').click();
  await screen(page, 'welcome-storage', seen);
  await expect(page.getByTestId('welcome-storage')).toContainText('Step 2 of 2');
  await expect(page.getByTestId('welcome-storage')).toContainText('Where to keep your places?');
  await expect(page.getByTestId('nc-quick-server')).toBeVisible();
  await expect(page.getByTestId('storage-step-other')).toHaveText('Other storage (advanced)');
  await page.getByTestId('storage-step-later').click();
  await expect(page.getByTestId('open-add')).toBeVisible({ timeout: 30_000 });
  seen.push('map');
  expect(seen).toEqual(['welcome', 'welcome-profile', 'welcome-storage', 'map']);

  // Import, offered when useful: under the empty list, and in Settings › Advanced.
  await page.getByTestId('tab-places').click();
  await expect(page.getByTestId('empty-import')).toHaveText('Import from Mapstr, Google…');
  await page.getByTestId('empty-import').click();
  await expect(page).toHaveURL(/\/import/);
  await page.goto('/settings/advanced');
  await expect(page.getByTestId('settings-import')).toBeVisible({ timeout: 30_000 });
  // The app lock is off, in Advanced (no longer offered at the first launch).
  await expect(page.getByTestId('settings-lock')).toHaveAttribute('aria-checked', 'false');
});

test('first launch: "Other storage (advanced)" opens the full wizard after the map', async ({ page }) => {
  await page.goto('/?demoSeed=0');
  await page.getByTestId('welcome-start').click({ timeout: 30_000 });
  await page.getByTestId('profile-name').fill('Sam');
  await page.getByTestId('profile-continue').click();
  await page.getByTestId('storage-step-other').click();
  await expect(page.getByTestId('storage-setup')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('storage-setup')).toContainText('Other storage (advanced)');
  await expect(page.getByTestId('choice-webdav')).toBeVisible();
});

test('first launch with Nextcloud: one address, allow access, connected by itself (mocked Nextcloud)', async ({ page, context }) => {
  const nc = await mockNextcloud(context, dav, { approveAfter: 1 });
  await page.goto('/?demoSeed=0');
  await page.getByTestId('welcome-start').click({ timeout: 30_000 });
  await page.getByTestId('profile-name').fill('Sam');
  await page.getByTestId('profile-continue').click();
  await expect(page.getByTestId('welcome-storage')).toBeVisible();
  // A bare domain is fine.
  await page.getByTestId('nc-quick-server').fill('cloud.triangulair.test');
  await page.getByTestId('nc-quick-connect').click();
  await expect.poll(() => nc.seen.includes('GET /login/v2/flow/flowtoken')).toBe(true);
  // Folder, public link, test, certificate: no button, no detail when all is well.
  await expect(page.getByTestId('nc-quick-ok')).toHaveText('✓ Connected to cloud.triangulair.test', { timeout: 60_000 });
  await expect(page.getByTestId('test-results')).toHaveCount(0);
  expect(nc.seen).toContain('MKCOL /remote.php/dav/files/alice/TrianguLair/');
  expect(nc.seen).toContain('POST /ocs/v2.php/apps/files_sharing/api/v1/shares');
  await page.getByTestId('storage-step-continue').click();
  await expect(page.getByTestId('open-add')).toBeVisible({ timeout: 30_000 });

  // The storage is the Nextcloud folder, read by friends through the public link.
  await page.goto('/settings/storage');
  await expect(page.getByTestId('settings-storage-current')).toContainText('Nextcloud', { timeout: 30_000 });
  await expect(page.getByText(`${NC}/public.php/dav/files/Ab12Cd34Ef/`)).toBeVisible();
  await page.screenshot({ path: 'test-results/onboarding-nextcloud.png' });
});

test('first launch with Nextcloud: a refused public link says why, "Later" still works', async ({ page, context }) => {
  await mockNextcloud(context, dav, { approveAfter: 0 });
  // The administrator forbids public links.
  await context.route(
    (u) => u.href.startsWith(`${NC}/ocs/v2.php/apps/files_sharing/api/v1/shares`),
    (r) =>
      r.request().method() === 'POST'
      ? r.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ ocs: { meta: { status: 'failure', statuscode: 403, message: 'Public link sharing is disabled by the administrator' }, data: [] } }) })
      : r.fallback(),
  );
  await page.goto('/?demoSeed=0');
  await page.getByTestId('welcome-start').click({ timeout: 30_000 });
  await page.getByTestId('profile-name').fill('Sam');
  await page.getByTestId('profile-continue').click();
  await page.getByTestId('nc-quick-server').fill(NC);
  await page.getByTestId('nc-quick-connect').click();
  await expect(page.getByTestId('nc-quick-problem')).toContainText('does not allow public links', { timeout: 30_000 });
  await page.getByTestId('storage-step-later').click();
  await expect(page.getByTestId('open-add')).toBeVisible({ timeout: 30_000 });
});
