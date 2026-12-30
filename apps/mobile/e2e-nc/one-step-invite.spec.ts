/**
 * One-step hosted friend invitations against a real Nextcloud (docs/SPEC.md "Pre-accepted links";
 * nextcloud/tests/cross-origin.sh sets the servers up): the host, a Nextcloud account logged in,
 * makes "Add a friend" with « Host my guest on my Nextcloud » on; the friend opens the link in
 * another browser: ONE screen (their first name, prefilled, and « Continue »), then the map with the
 * host's places. The host taps nothing: the friend becomes their friend with their places; both
 * sides read « Verified by the link »; the friend's recovery kit is asked gently (Settings, What's
 * new), then on the map once they have a place; the host's hosting screen lists the new guest with
 * their credits; the same link opened again says it was used.
 *
 * Environment (cross-origin.sh): TL_NC_PUBLIC, TL_HOST_USER and TL_HOST_PASS (a throwaway account
 * made for this test). OpenStreetMap is answered empty here (the places are kept as manual points).
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const NC = process.env['TL_NC_PUBLIC'] ?? '';
const USER = process.env['TL_HOST_USER'] ?? '';
const PASS = process.env['TL_HOST_PASS'] ?? '';
const NC_WEB = `${NC}/index.php/apps/triangulair/web`;
/** A friend's row in Friends & lists (contacts/ContactRow.tsx). */
const FRIEND_ROW = /^contact-[A-Za-z0-9_-]{8}$/;

function places(file: string, names: [string, number, number][]): string {
  const features = names.map(([name, lon, lat]) => ({ type: 'Feature', properties: { name, notes: `${name} test` }, geometry: { type: 'Point', coordinates: [lon, lat] } }));
  writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features }));
  return file;
}

/** OpenStreetMap answered empty, the base map's errors ignored: nothing here depends on the Internet. */
async function offlineOsm(ctx: BrowserContext): Promise<void> {
  await ctx.route(/\/api\/interpreter/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"version":0.6,"elements":[]}' }));
  await ctx.route(/nominatim|photon\.komoot/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
}

function watch(page: Page, who: string): void {
  page.on('console', (m) => {
    if ((m.type() === 'warning' || m.type() === 'error') && !/openfreemap|ERR_NAME_NOT_RESOLVED|GL Driver|Service ?Worker|status of 404/.test(m.text())) console.log(`[${who}] ${m.type()}: ${m.text().slice(0, 300)}`);
  });
}

async function importPlaces(page: Page, file: string, count: number): Promise<void> {
  await page.goto(`${NC_WEB}/settings/advanced`);
  await page.getByTestId('settings-import').click({ timeout: 120_000 });
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('import-pick').click();
  await (await chooser).setFiles(file);
  await page.getByTestId('import-confirm').click({ timeout: 120_000 });
  await expect(page.getByTestId('import-done')).toContainText(`${count} places imported`, { timeout: 120_000 });
}

/** The map's search finds `name` (mine or a friend's). */
async function findOnMap(page: Page, query: string, name: string): Promise<void> {
  await page.goto(`${NC_WEB}/`);
  const input = page.getByTestId('map-search-input').filter({ visible: true });
  if (!(await input.isVisible().catch(() => false))) await page.getByTestId('open-search').filter({ visible: true }).click({ timeout: 120_000 });
  await input.fill(query);
  await expect(page.getByTestId(`search-mine-${name}`).first()).toBeVisible({ timeout: 30_000 });
}

test('one step: a hosted invitation is pre-accepted, friends both ways with no tap, verified by the link, the kit later; on an iPhone, installed first', async ({ browser }) => {
  test.skip(!NC || !USER || !PASS, 'nextcloud/tests/cross-origin.sh sets the servers up');
  const dir = mkdtempSync(join(tmpdir(), 'tl-one-step-'));

  // The host: logged in to their Nextcloud, the app's first launch there, two places.
  const host = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US' });
  await offlineOsm(host);
  const h = await host.newPage();
  watch(h, 'host');
  await h.goto(`${NC}/index.php/login?redirect_url=${encodeURIComponent('/index.php/apps/triangulair/')}`);
  await h.locator('input[name="user"]').fill(USER, { timeout: 120_000 });
  await h.locator('input[name="password"]').fill(PASS);
  await h.locator('input[name="password"]').press('Enter');
  await h.waitForURL(/\/apps\/triangulair\/?$/, { timeout: 120_000 });
  try {
    await h.frameLocator('#tl').getByTestId('welcome-nc-continue').click({ timeout: 120_000 });
  } catch (e) {
    // What the page shows, for the job's log (its screenshots may not be reachable).
    console.log(`[host] at ${h.url()}:\n${(await h.locator('body').innerText().catch(() => '')).slice(0, 1500)}`);
    console.log(`[host] frame:\n${(await h.frameLocator('#tl').locator('body').innerText({ timeout: 5000 }).catch(() => '(no frame)')).slice(0, 1500)}`);
    throw e;
  }
  await expect(h.frameLocator('#tl').getByTestId('open-add')).toBeVisible({ timeout: 120_000 });
  await importPlaces(h, places(join(dir, 'host.geojson'), [['Librairie Hôte Test', 2.3612, 48.8594], ['Atelier Hôte Test', 2.3497, 48.8571]]), 2);

  // "Add a friend": the switch on by default, single use, the friend's first name typed.
  await h.goto(`${NC_WEB}/invite`);
  await expect(h.getByTestId('invite-ready')).toBeVisible({ timeout: 120_000 });
  await expect(h.getByTestId('invite-host')).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
  await expect(h.getByTestId('invite-single-use')).toBeVisible({ timeout: 60_000 });
  await h.getByTestId('invite-guest-name').fill('Sam');
  // Saved into the sealed host file once typing stops.
  await h.waitForTimeout(3000);
  const link = (await h.getByTestId('invite-link').textContent())!;
  expect(link).toContain('/i#');

  // The friend, on another browser: one screen, then the map with the host's places.
  const friend = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
  await offlineOsm(friend);
  const f = await friend.newPage();
  watch(f, 'friend');
  await f.goto(link);
  await expect(f.getByTestId('welcome-invite-ok')).toBeVisible({ timeout: 120_000 });
  await expect(f.getByTestId('welcome-invite-name')).toHaveValue('Sam');
  await expect(f.getByTestId('invite-continue')).toHaveText('Continue');
  await f.getByTestId('invite-continue').click();
  await expect(f.getByTestId('open-add').filter({ visible: true })).toBeVisible({ timeout: 180_000 });
  await expect(f.getByTestId('kit-words')).toHaveCount(0);
  await expect(async () => findOnMap(f, 'Librairie', 'Librairie Hôte Test')).toPass({ timeout: 180_000, intervals: [3000] });
  // No reminder on the map yet: Settings and What's new ask, with the one line on why.
  await expect(f.getByTestId('guest-kit-banner')).toHaveCount(0);
  await f.goto(`${NC_WEB}/settings`);
  await expect(f.getByTestId('settings-kit-reminder')).toContainText('if this browser is cleared', { timeout: 60_000 });
  await f.goto(`${NC_WEB}/whatsnew`);
  await expect(f.getByTestId('whatsnew-kit-save')).toContainText('Save your recovery phrase', { timeout: 60_000 });
  // The host, verified by the link (the safety code still there, optional).
  await f.goto(`${NC_WEB}/contacts`);
  await f.getByTestId(FRIEND_ROW).first().click({ timeout: 60_000 });
  await expect(f.getByTestId('contact-badge')).toHaveText('✓ Verified by the link', { timeout: 60_000 });
  await expect(f.getByTestId('contact-verify')).toBeVisible();
  // A place of the friend's: something to lose, the map now asks for the kit too.
  await importPlaces(f, places(join(dir, 'friend.geojson'), [['Chez Sam Test', 2.3522, 48.8566]]), 1);
  await f.goto(`${NC_WEB}/`);
  await expect(f.getByTestId('guest-kit-banner')).toBeVisible({ timeout: 60_000 });

  // The host taps nothing: the friend is there, verified by the link, with their place.
  await expect(async () => {
    await h.goto(`${NC_WEB}/contacts`);
    await expect(h.getByTestId(FRIEND_ROW)).toHaveCount(1, { timeout: 20_000 });
  }).toPass({ timeout: 240_000, intervals: [3000] });
  await expect(h.getByTestId('friend-request')).toHaveCount(0);
  await expect(h.getByTestId('notice-joined')).toContainText('Sam joined with your link');
  await h.getByTestId(FRIEND_ROW).first().click();
  await expect(h.getByTestId('contact-badge')).toHaveText('✓ Verified by the link', { timeout: 60_000 });
  await expect(async () => findOnMap(h, 'Chez Sam', 'Chez Sam Test')).toPass({ timeout: 240_000, intervals: [5000] });
  await h.goto(`${NC_WEB}/whatsnew`);
  await expect(h.getByTestId('whatsnew-item-joined')).toContainText('Sam joined with your link', { timeout: 60_000 });
  await expect(h.getByTestId('whatsnew-friend-requests')).toHaveCount(0);
  // The hosting screen: the new guest, with the credits for their own friends.
  await h.goto(`${NC_WEB}/hosting`);
  const card = h.locator('[data-testid^="hosting-guest-"]').filter({ hasText: 'Sam' });
  await expect(card).toHaveCount(1, { timeout: 60_000 });
  await expect(card.locator('[data-testid^="hosting-credits-"]')).toContainText('Invitations with storage');

  // The same link on a third browser: it was used, nothing is made.
  const late = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
  const l = await late.newPage();
  await l.goto(link);
  await expect(l.getByTestId('welcome-invite-problem')).toContainText('already used', { timeout: 120_000 });
  await expect(l.getByTestId('invite-continue')).toHaveCount(0);

  await late.close();

  // iPhone: the next friend opens a new link in Safari: only the install screen; the real server
  // carries the invitation into the installed app (handoff, manifest start_url), where it connects.
  await h.goto(`${NC_WEB}/invite`);
  await expect(h.getByTestId('invite-ready')).toBeVisible({ timeout: 120_000 });
  const link2 = (await h.getByTestId('invite-link').textContent())!;
  expect(link2).not.toBe(link);
  const safari = await browser.newContext({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 }, locale: 'en-US' });
  const s = await safari.newPage();
  await s.goto(link2);
  await expect(s.getByTestId('install-first')).toBeVisible({ timeout: 120_000 });
  await expect.poll(() => new URL(s.url()).search, { timeout: 60_000 }).toMatch(/^\?h=[A-Za-z0-9]{40}&k=[A-Za-z0-9_-]{43}$/);
  const start = s.url();
  // The manifest the Home Screen app is added with starts on that address.
  const href = (await s.locator('link[rel="manifest"]').getAttribute('href'))!;
  const manifest = (await (await safari.request.get(new URL(href, start).href)).json()) as { start_url: string };
  expect(new URL(manifest.start_url, start).href).toBe(start);

  const installed = await browser.newContext({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 }, locale: 'en-US' });
  await installed.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
  await offlineOsm(installed);
  const a = await installed.newPage();
  watch(a, 'installed');
  await a.goto(start);
  await expect(a.getByTestId('welcome-invite-ok')).toBeVisible({ timeout: 120_000 });
  await a.getByTestId('welcome-invite-name').fill('Lou');
  await a.getByTestId('invite-continue').click();
  await expect(a.getByTestId('open-add').filter({ visible: true })).toBeVisible({ timeout: 180_000 });
  // Taken once: the same start address in another browser finds nothing.
  const again = await browser.newContext({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 }, locale: 'en-US' });
  await again.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
  const g = await again.newPage();
  await g.goto(start);
  await expect(g.getByTestId('paste-invitation-go')).toBeVisible({ timeout: 120_000 });
  await again.close();
  await installed.close();
  await safari.close();
  await friend.close();
  await host.close();
});
