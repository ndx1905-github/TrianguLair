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
import { mockHosting } from './hostedmock';
import { NC, NC_BUILD, NC_WEB, mockNextcloud } from './ncmock';

test.skip(!existsSync(join(NC_BUILD, 'index.html')) && process.env['E2E_NC'] !== '1', 'web app for Nextcloud not built');

let dav: MiniDav;
/** A friend's row in Friends & lists (contacts/ContactRow.tsx). */
const FRIEND_ROW = /^contact-[A-Za-z0-9_-]{8}$/;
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
  // Always dismissable: « Plus tard » puts it away for good (Settings keeps Import and export).
  await expect(app.getByTestId('empty-later-note')).toHaveText('Vous pourrez importer plus tard dans Réglages › Importer.');
  await app.getByTestId('empty-later').click();
  await expect(app.getByTestId('empty-import-offer')).toHaveCount(0);

  // The keys note was the explanation: seen, the copy kept, and no dialog over the map's buttons.
  await expect.poll(() => nc.keys.noticeSeen).toBe(true);
  await expect.poll(() => nc.keys.stored, { timeout: 30_000 }).toBe(true);
  await expect(app.getByTestId('nc-keys-notice-admin-on')).toHaveCount(0);
  await app.getByTestId('tab-settings').click();
  await app.getByTestId('settings-section-storage').click();
  await expect(app.getByTestId('settings-storage-current')).toContainText('Nextcloud', { timeout: 30_000 });
  await page.goto(`${NC_WEB}/settings/advanced`);
  await expect(page.getByTestId('settings-data-tools')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('empty-import-offer')).toHaveCount(0);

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

test('a friend invitation with a space on my Nextcloud is pre-accepted: one screen, the map, friends both ways with no tap, verified by the link, the kit later', async ({ page, context, browser }) => {
  test.setTimeout(240_000);
  // Dominique: an account of this Nextcloud, hosting allowed (e2e/hostedmock.ts answers the hosting routes).
  await mockNextcloud(context, dav, { lang: 'en', displayName: 'Dominique', keys: { admin: true, enabled: true } });
  const other = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const pageB = await other.newPage();
  const errorsB = await preparePage(pageB);
  // Sam: a visitor without an account, on the address of Dominique's links.
  await mockNextcloud(other, dav, { lang: 'en', anonymous: true });
  // Someone else who got the link later (a third browser).
  const third = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await mockNextcloud(third, dav, { lang: 'en', anonymous: true });
  const hosting = await mockHosting([context, other, third]);

  await page.goto(`${NC}/index.php/apps/triangulair/`);
  const a = page.frameLocator('#tl');
  await a.getByTestId('welcome-nc-continue').click({ timeout: 60_000 });
  await expect(a.getByTestId('open-add')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => [...dav.files.keys()].some((k) => k.endsWith('/TrianguLair/index.json')), { timeout: 60_000 }).toBe(true);

  // "Add a friend": one switch, on by default; the space travels sealed next to the index.
  await page.goto(`${NC_WEB}/invite`);
  await expect(page.getByTestId('invite-ready')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('invite-host')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('invite-host')).toContainText('Host my guest on my Nextcloud');
  await expect.poll(() => [...dav.files.keys()].some((k) => /\/TrianguLair\/invites\/[^/]+\.host\.bin$/.test(k)), { timeout: 30_000 }).toBe(true);
  expect(hosting.open.size).toBe(1);
  // Pre-accepted: single use, and my friend's first name for their screen (optional).
  await expect(page.getByTestId('invite-single-use')).toContainText('Single-use link');
  await page.getByTestId('invite-guest-name').fill('Sam');
  const hostFile = () => [...dav.files.entries()].find(([k]) => /\/TrianguLair\/invites\/[^/]+\.host\.bin$/.test(k))?.[1];
  const hostBefore = hostFile();
  await expect.poll(() => hostFile() !== hostBefore, { timeout: 30_000 }).toBe(true);
  // The link itself is the usual one: the space is not in it.
  const link = (await page.getByTestId('invite-link').textContent())!;
  expect(link).toMatch(/\/i#[A-Za-z0-9_-]+(~[^/]*)?$/);

  // Whatever Sam's map shows, never the import or example offer.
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
  await pageB.goto(`${NC_WEB}/i#${link.split('#')[1]!}`);
  // One screen: « Dominique invites you », the first name Dominique typed, « Continue ».
  await expect(pageB.getByTestId('welcome-invite-ok')).toBeVisible({ timeout: 60_000 });
  await expect(pageB.getByTestId('welcome-invite-name')).toHaveValue('Sam');
  await expect(pageB.getByTestId('invite-continue')).toHaveText('Continue');
  await expect(pageB.getByTestId('welcome-invite-paste')).toHaveCount(0);
  await pageB.getByTestId('invite-continue').click();
  // Then the map: the space made and connected, the answer with Sam's places shared back, no kit step.
  await expect.poll(() => hosting.redeemed.length, { timeout: 120_000 }).toBe(1);
  const guest = [...hosting.guests.values()][0]!;
  await expect.poll(() => [...guest.files.keys()].some((k) => k.endsWith('index.json')), { timeout: 60_000 }).toBe(true);
  // The pre-accepted answer, in Sam's own space.
  await expect.poll(() => [...guest.files.keys()].some((k) => /^answers\/[A-Za-z0-9_-]+\.bin$/.test(k)), { timeout: 60_000 }).toBe(true);
  await expect(pageB).toHaveURL(new RegExp(`${NC_WEB.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?$`), { timeout: 60_000 });
  await expect(pageB.getByTestId('open-add')).toBeVisible({ timeout: 60_000 });
  await expect(pageB.getByTestId('kit-words')).toHaveCount(0);
  await expect(pageB.getByTestId('received-answered')).toHaveCount(0);
  await expect(pageB.getByTestId('empty-import-offer')).toHaveCount(0);
  // No reminder on the map yet; Settings and What's new ask gently, with the one line on why.
  await expect(pageB.getByTestId('guest-kit-banner')).toHaveCount(0);
  await pageB.goto(`${NC_WEB}/settings`);
  await expect(pageB.getByTestId('settings-kit-reminder')).toContainText('Save your recovery phrase', { timeout: 60_000 });
  await expect(pageB.getByTestId('settings-kit-reminder')).toContainText('if this browser is cleared');
  await pageB.goto(`${NC_WEB}/whatsnew`);
  await expect(pageB.getByTestId('whatsnew-kit-save')).toContainText('Save your recovery phrase', { timeout: 60_000 });
  // Sam's side: Dominique followed, verified by the link.
  await pageB.goto(`${NC_WEB}/contacts`);
  await pageB.getByTestId(FRIEND_ROW).first().click({ timeout: 60_000 });
  await expect(pageB.getByTestId('contact-badge')).toHaveText('✓ Verified by the link', { timeout: 30_000 });
  await pageB.goto(`${NC_WEB}/storage`);
  await expect(pageB.getByTestId('hosted-storage-host')).toContainText('Dominique', { timeout: 60_000 });

  // Dominique: nothing to tap. Her app finds the answer by itself (her server says who took the
  // space): Sam is a friend, verified by the link; no friend request; What's new says Sam joined.
  await expect(async () => {
    await page.goto(`${NC_WEB}/contacts`);
    await expect(page.getByTestId(FRIEND_ROW)).toHaveCount(1, { timeout: 15_000 });
  }).toPass({ timeout: 150_000, intervals: [2000] });
  await expect(page.getByTestId('notice-joined')).toContainText('Sam joined with your link');
  await expect(page.getByTestId('friend-request')).toHaveCount(0);
  await page.getByTestId(FRIEND_ROW).first().click();
  await expect(page.getByTestId('contact-badge')).toHaveText('✓ Verified by the link', { timeout: 30_000 });
  await expect(page.getByTestId('contact-via-link')).toBeVisible();
  await page.goto(`${NC_WEB}/whatsnew`);
  await expect(page.getByTestId('whatsnew-item-joined')).toContainText('Sam joined with your link', { timeout: 30_000 });
  await expect(page.getByTestId('whatsnew-friend-requests')).toHaveCount(0);
  // Single use: the link opened again in another browser says it was used, before anything is made.
  const pageC = await third.newPage();
  await preparePage(pageC);
  await pageC.goto(`${NC_WEB}/i#${link.split('#')[1]!}`);
  await expect(pageC.getByTestId('welcome-invite-problem')).toContainText('already used', { timeout: 60_000 });
  await expect(pageC.getByTestId('welcome-invite-used-you')).toBeVisible();
  await expect(pageC.getByTestId('invite-continue')).toHaveCount(0);
  expect(hosting.redeemed.length).toBe(1);
  await third.close();
  await page.goto(`${NC_WEB}/contacts`);
  await page.getByTestId(FRIEND_ROW).first().click();

  // A space offered to a friend who already has a storage: asked in What's new, never moved without consent.
  await page.getByTestId('offer-space-button').click();
  await expect(page.getByTestId('offer-space-sent')).toContainText('they choose', { timeout: 30_000 });
  await expect.poll(() => [...dav.files.keys()].some((k) => /\/TrianguLair\/offers\/[0-9a-f]{32}\.bin$/.test(k)), { timeout: 30_000 }).toBe(true);
  await pageB.goto(`${NC_WEB}/whatsnew`);
  await expect(pageB.getByTestId('whatsnew-host-offer')).toContainText('offers you a space on their Nextcloud', { timeout: 90_000 });
  const before = hosting.released.length;
  await pageB.getByTestId('whatsnew-host-offer-ignore').click();
  await expect(pageB.getByTestId('whatsnew-host-offer')).toHaveCount(0);
  await expect.poll(() => hosting.released.length).toBe(before + 1);
  expect(hosting.redeemed.length).toBe(1);
  expect(offers).toEqual([]);
  expect(errorsB).toEqual([]);
  await other.close();
});

test('a hosted guest adds a second device by pasting the codes (beta.64 report: « … (no answer) » on the new device)', async ({ page, context, browser }) => {
  test.setTimeout(300_000);
  await mockNextcloud(context, dav, { lang: 'en', displayName: 'Dominique', keys: { admin: true, enabled: true } });
  const other = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const pageB = await other.newPage();
  const errorsB = await preparePage(pageB);
  await mockNextcloud(other, dav, { lang: 'en', anonymous: true });
  // Sam's new device: another browser on the same address, no account, nothing stored.
  const third = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const pageC = await third.newPage();
  const errorsC = await preparePage(pageC);
  await mockNextcloud(third, dav, { lang: 'en', anonymous: true });
  const hosting = await mockHosting([context, other, third]);

  await page.goto(`${NC}/index.php/apps/triangulair/`);
  await page.frameLocator('#tl').getByTestId('welcome-nc-continue').click({ timeout: 60_000 });
  await expect.poll(() => [...dav.files.keys()].some((k) => k.endsWith('/TrianguLair/index.json')), { timeout: 60_000 }).toBe(true);
  await page.goto(`${NC_WEB}/invite`);
  await expect(page.getByTestId('invite-ready')).toBeVisible({ timeout: 60_000 });
  const link = (await page.getByTestId('invite-link').textContent())!;
  await pageB.goto(`${NC_WEB}/i#${link.split('#')[1]!}`);
  await pageB.getByTestId('welcome-invite-name').fill('Sam', { timeout: 60_000 });
  await pageB.getByTestId('invite-continue').click();
  // A pre-accepted link: the space taken, then the map (no kit step).
  await expect.poll(() => hosting.redeemed.length, { timeout: 120_000 }).toBe(1);
  const guest = [...hosting.guests.values()][0]!;
  await expect.poll(() => [...guest.files.keys()].some((k) => k === 'vault.bin'), { timeout: 60_000 }).toBe(true);
  await expect.poll(() => [...guest.files.keys()].some((k) => k.startsWith('answers/')), { timeout: 60_000 }).toBe(true);

  // The new device shows its code; the first one has no drop (hosted space) and takes it pasted.
  await pageC.goto(`${NC_WEB}/welcome/device`);
  await expect(pageC.getByTestId('device-qr-code')).toBeVisible({ timeout: 60_000 });
  const offer = await pageC.getByTestId('device-qr-code').getAttribute('data-qr-value');
  await pageB.goto(`${NC_WEB}/devices/add`);
  await pageB.getByTestId('add-qr-input').fill(offer!, { timeout: 60_000 });
  await pageB.getByTestId('add-qr-open').click();
  await expect(pageB.getByTestId('add-fingerprint')).toHaveText((await pageC.getByTestId('device-digits').textContent())!);
  await pageB.getByTestId('master-go').click();
  await expect(pageB.getByTestId('add-qr-reply')).toBeVisible({ timeout: 60_000 });
  const reply = await pageB.getByTestId('add-qr-reply').getAttribute('data-qr-value');
  // « Ou collez le code de votre autre appareil », then « Continuer ».
  await pageC.getByTestId('device-qr-answer').fill(reply!);
  await pageC.getByTestId('device-qr-open').click();
  await expect(pageC.getByTestId('device-qr-error')).toHaveCount(0, { timeout: 20_000 });
  await expect(pageC.getByTestId('open-add')).toBeVisible({ timeout: 90_000 });
  await expect(pageB.getByTestId('add-done')).toBeVisible({ timeout: 60_000 });
  expect(errorsB).toEqual([]);
  expect(errorsC).toEqual([]);
  await other.close();
  await third.close();
});

test('a space offered to a friend I already have, who has no storage: applied by itself, said in What\'s new', async ({ page, context, browser }) => {
  test.setTimeout(240_000);
  await mockNextcloud(context, dav, { lang: 'en', displayName: 'Dominique', keys: { admin: true, enabled: true } });
  const other = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const pageB = await other.newPage();
  const errorsB = await preparePage(pageB);
  await mockNextcloud(other, dav, { lang: 'en', anonymous: true });
  const hosting = await mockHosting([context, other]);
  await page.goto(`${NC}/index.php/apps/triangulair/`);
  await page.frameLocator('#tl').getByTestId('welcome-nc-continue').click({ timeout: 60_000 });
  await expect.poll(() => [...dav.files.keys()].some((k) => k.endsWith('/TrianguLair/index.json')), { timeout: 60_000 }).toBe(true);

  // An invitation without a space (switch off, remembered): Bob joins without storage.
  await page.goto(`${NC_WEB}/invite`);
  await expect(page.getByTestId('invite-host')).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
  await page.getByTestId('invite-host').click();
  await expect(page.getByTestId('invite-host')).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => hosting.released.length).toBe(1);
  const link = (await page.getByTestId('invite-link').textContent())!;
  await pageB.goto(`${NC_WEB}/i#${link.split('#')[1]!}`);
  await pageB.getByTestId('welcome-invite-name').fill('Bob', { timeout: 60_000 });
  await pageB.getByTestId('invite-continue').click();
  await expect(pageB.getByTestId('received-answered')).toBeVisible({ timeout: 120_000 });
  expect(hosting.redeemed).toEqual([]);
  const returnLink = (await pageB.getByTestId('received-return-link').textContent())!;
  await page.goto(`${NC_WEB}/r#${returnLink.split('#')[1]!}`);
  await page.getByTestId('answers-request-accept').click({ timeout: 60_000 });
  await page.getByTestId('answers-see-places').click({ timeout: 60_000 });
  await expect(page.getByTestId('contact-badge')).toHaveText('Cannot be checked', { timeout: 30_000 });
  const bobPage = page.url();

  // « Offer a space on my Nextcloud »: Bob's app takes it at its next pass, without a question.
  await page.getByTestId('offer-space-button').click();
  await expect(page.getByTestId('offer-space-sent')).toContainText('takes it', { timeout: 30_000 });
  await pageB.goto(`${NC_WEB}/`);
  await expect.poll(() => hosting.redeemed.length, { timeout: 120_000 }).toBe(1);
  const guest = [...hosting.guests.values()][0]!;
  await expect.poll(() => [...guest.files.keys()].some((k) => k.endsWith('index.json')), { timeout: 60_000 }).toBe(true);
  // Said in What's new once the space is the storage (after the switch's first pass).
  await expect(async () => {
    await pageB.goto(`${NC_WEB}/whatsnew`);
    await expect(pageB.getByTestId('whatsnew')).toContainText('hosts you on their Nextcloud', { timeout: 5_000 });
  }).toPass({ timeout: 90_000 });
  await pageB.goto(`${NC_WEB}/storage`);
  await expect(pageB.getByTestId('hosted-storage-host')).toContainText('Dominique', { timeout: 60_000 });
  // My app learns Bob's new address by itself (beta.67 report: it stayed « Offered… takes it at its next
  // update », « Cannot be checked », « nothing to read »): my server says the offer was taken, his index
  // there is verified for the key I accepted; his page says « Accepted », his places can be read.
  await expect(async () => {
    await page.goto(bobPage);
    await expect(page.getByTestId('offer-space-accepted')).toContainText('Accepted', { timeout: 10_000 });
  }).toPass({ timeout: 90_000 });
  await expect(page.getByTestId('contact-badge')).toHaveText('Not verified');
  await expect(page.getByTestId('contact-uncheckable')).toHaveCount(0);
  await expect(page.getByTestId('contact-follow')).toHaveAttribute('aria-checked', 'true');
  expect(errorsB).toEqual([]);
  await other.close();
});

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test('iPhone: the invitation in Safari only says to install; the installed app starts on it and connects everything', async ({ page, context, browser }) => {
  test.setTimeout(240_000);
  await mockNextcloud(context, dav, { lang: 'en', displayName: 'Dominique', keys: { admin: true, enabled: true } });
  // Sam's Safari tab, then the app added to the Home Screen: two storages (iOS gives the
  // installed web app its own), emulated by two contexts; the installed one has `navigator.standalone`.
  const safari = await browser.newContext({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
  const installed = await browser.newContext({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await installed.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
  for (const ctx of [safari, installed]) await mockNextcloud(ctx, dav, { lang: 'en', anonymous: true });
  const hosting = await mockHosting([context, safari, installed]);

  await page.goto(`${NC}/index.php/apps/triangulair/`);
  await page.frameLocator('#tl').getByTestId('welcome-nc-continue').click({ timeout: 60_000 });
  await expect.poll(() => [...dav.files.keys()].some((k) => k.endsWith('/TrianguLair/index.json')), { timeout: 60_000 }).toBe(true);
  await page.goto(`${NC_WEB}/invite`);
  await expect(page.getByTestId('invite-host')).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
  const link = (await page.getByTestId('invite-link').textContent())!;

  // Safari: one screen, the three steps; nothing made (no identity, no space).
  const s = await safari.newPage();
  await preparePage(s);
  await s.goto(`${NC_WEB}/i#${link.split('#')[1]!}`);
  await expect(s.getByTestId('install-first')).toContainText('First install TrianguLair on your Home Screen', { timeout: 60_000 });
  await expect(s.getByTestId('install-steps-1')).toContainText('Share');
  await expect(s.getByTestId('install-steps-2')).toContainText('Add to Home Screen');
  await expect(s.getByTestId('install-steps-3')).toContainText('Add');
  await expect(s.getByTestId('invite-continue')).toHaveCount(0);
  // The installed app will start on the invitation: the page's address and its manifest point at a handoff.
  await expect.poll(() => hosting.handoffs.size, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => new URL(s.url()).search, { timeout: 30_000 }).toMatch(/^\?h=[A-Za-z0-9]{40}&k=[A-Za-z0-9_-]{43}$/);
  const start = s.url();
  expect(start).not.toContain(link.split('#')[1]!.slice(0, 20));
  const manifest = await s.locator('link[rel="manifest"]').getAttribute('href');
  expect(manifest).toContain(`/invite.webmanifest${new URL(start).search}`);
  // The fallback: « Copy my invitation ».
  await s.getByTestId('install-copy').click();
  expect(await s.evaluate(() => navigator.clipboard.readText())).toContain('/i#');
  expect(hosting.redeemed).toEqual([]);
  expect(await s.evaluate(() => Object.keys(localStorage).filter((k) => /identity/i.test(k)).length)).toBe(0);

  // The installed app, opened from the Home Screen at its start address: one screen, then the map.
  const a = await installed.newPage();
  await preparePage(a);
  await a.goto(start);
  await expect(a.getByTestId('welcome-invite-ok')).toBeVisible({ timeout: 60_000 });
  await expect(a.getByTestId('install-first')).toHaveCount(0);
  await a.getByTestId('welcome-invite-name').fill('Sam');
  await a.getByTestId('invite-continue').click();
  await expect.poll(() => hosting.redeemed.length, { timeout: 120_000 }).toBe(1);
  await expect(a.getByTestId('open-add').filter({ visible: true })).toBeVisible({ timeout: 60_000 });
  // Single use: the handoff was taken; the address no longer holds it.
  expect(hosting.handoffs.size).toBe(0);
  expect(new URL(a.url()).search).toBe('');
  // Dominique taps nothing.
  await expect(async () => {
    await page.goto(`${NC_WEB}/contacts`);
    await expect(page.getByTestId(FRIEND_ROW)).toHaveCount(1, { timeout: 15_000 });
  }).toPass({ timeout: 150_000, intervals: [2000] });
  await safari.close();
  await installed.close();
});

test('iPhone: the installed app without a handoff offers « Paste my invitation »; a first launch in Safari says to install first', async ({ browser }) => {
  const installed = await browser.newContext({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
  await installed.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
  await mockNextcloud(installed, dav, { lang: 'en', anonymous: true });
  const a = await installed.newPage();
  await preparePage(a);
  await a.goto(`${NC_WEB}/welcome`);
  await expect(a.getByTestId('paste-invitation-go')).toHaveText('Paste my invitation', { timeout: 60_000 });
  await a.evaluate(() => navigator.clipboard.writeText('nothing to see'));
  await a.getByTestId('paste-invitation-go').click();
  await expect(a.getByTestId('paste-invitation-none')).toBeVisible();
  await a.getByTestId('paste-invitation-safari').click();
  await expect(a).toHaveURL(/\/welcome\/device/);
  await installed.close();

  // A first launch in Safari: install first, « Continue in Safari » (confirmed) goes on; the map then keeps the banner.
  const safari = await browser.newContext({ userAgent: IPHONE_SAFARI, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await mockNextcloud(safari, dav, { lang: 'en', anonymous: true });
  const s = await safari.newPage();
  await preparePage(s);
  await s.goto(`${NC_WEB}/welcome`);
  await expect(s.getByTestId('install-first')).toBeVisible({ timeout: 60_000 });
  await s.getByTestId('install-here').click();
  await expect(s.getByTestId('install-here')).toHaveCount(0);
  await s.getByTestId('install-here-yes').click();
  await expect(s.getByTestId('welcome-start')).toBeVisible();
  await safari.close();
});
