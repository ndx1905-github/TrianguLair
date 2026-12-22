/**
 * Storage wizard, Nextcloud (T-202, UX audit journey A): Login Flow v2 (server address → the login
 * page opens → the app polls → app password), then the read-only public link (OCS Share API), the
 * connection test and the certificate, chained without a button. The Nextcloud endpoints are a
 * Playwright mock (e2e/ncmock.ts, no real Nextcloud here), with the CORS headers a reverse proxy
 * would add. Also: SFTP is explained as desktop only.
 */
import { autostart, expect, test } from './helpers';
import { startMiniDav, type MiniDav } from './minidav';
import { NC, mockNextcloud } from './ncmock';

let dav: MiniDav;
test.beforeEach(async () => {
  dav = await startMiniDav();
});
test.afterEach(async () => {
  await dav.close();
});

test('Nextcloud first: one address, allow access, then link, test and connection by themselves', async ({ page, context }) => {
  const nc = await mockNextcloud(context, dav, { approveAfter: 2 });
  await page.goto(autostart('/storage/setup'));
  // No storage yet: Nextcloud in one field, the others under "Other storage (advanced)".
  await expect(page.getByTestId('nc-quick-server')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('storage-setup')).toContainText('Other storage (advanced)');
  await page.getByTestId('nc-quick-server').fill('cloud.triangulair.test');
  await page.getByTestId('nc-quick-connect').click();
  // The Nextcloud login page was opened in the browser.
  await expect.poll(() => nc.seen.includes('GET /login/v2/flow/flowtoken')).toBe(true);
  await expect(page.getByTestId('nc-quick-waiting')).toBeVisible();
  await expect(page.getByTestId('storage-connected')).toBeVisible({ timeout: 60_000 });
  expect(nc.polls()).toBe(3);
  // The folder uses the account id, not the login name; the public link was made, then used.
  expect(nc.seen).toContain('MKCOL /remote.php/dav/files/alice/TrianguLair/');
  expect(nc.seen).toContain('POST /ocs/v2.php/apps/files_sharing/api/v1/shares');
  await page.getByTestId('storage-done').click();
  await page.screenshot({ path: 'test-results/storage-nextcloud-login-flow.png', fullPage: true });
});

test('Nextcloud set up by hand: Login Flow fills the form, the link and the test follow by themselves', async ({ page, context }) => {
  const nc = await mockNextcloud(context, dav, { approveAfter: 1 });
  await page.goto(autostart('/storage/setup'));
  await page.getByTestId('choice-nextcloud').click({ timeout: 30_000 });
  await expect(page.getByTestId('nc-login')).toBeVisible();
  await page.getByTestId('field-ncServer').fill('cloud.triangulair.test');
  await page.getByTestId('nc-login').click();
  // No "create the link" or "test" button to press: Login Flow, link, test and certificate in a row.
  await expect(page.getByTestId('storage-connected')).toBeVisible({ timeout: 60_000 });
  expect(nc.seen).toContain('MKCOL /remote.php/dav/files/alice/TrianguLair/');
  expect(nc.seen).toContain('POST /ocs/v2.php/apps/files_sharing/api/v1/shares');
  expect(nc.seen.some((x) => x.startsWith('PUT /remote.php/dav/files/alice/TrianguLair/'))).toBe(true);
});

test('Nextcloud: a server that cannot be reached leaves the manual form', async ({ page }) => {
  await page.route(`${NC}/**`, (r) => r.abort('connectionrefused'));
  await page.goto(autostart('/storage/setup'));
  await page.getByTestId('nc-quick-server').fill(NC);
  await page.getByTestId('nc-quick-connect').click();
  await expect(page.getByTestId('nc-quick-problem')).toContainText('could not be reached');
  await page.getByTestId('choice-nextcloud').click({ timeout: 30_000 });
  await page.getByTestId('field-ncServer').fill(NC);
  await page.getByTestId('nc-login').click();
  await expect(page.getByTestId('nc-login-error')).toContainText('fill in the fields by hand');
  await expect(page.getByTestId('field-ncPassword')).toBeVisible();
});

test('SFTP: explained as desktop only, with the HTTPS mode offered instead', async ({ page }) => {
  await page.goto(autostart('/storage/setup'));
  await page.getByTestId('choice-sftp').click({ timeout: 30_000 });
  await expect(page.getByTestId('sftp-desktop-only')).toContainText('only with the desktop app');
  await page.getByTestId('sftp-use-https').click();
  await expect(page.getByTestId('field-readUrl')).toBeVisible();
  await expect(page.getByTestId('field-ncServer')).toHaveCount(0);
});
