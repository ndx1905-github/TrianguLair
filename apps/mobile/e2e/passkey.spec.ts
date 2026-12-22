/**
 * Passkeys end to end (identity/passkey.ts) with Chrome's virtual authenticator (CDP WebAuthn
 * domain, `hasPrf`: CTAP2 hmac-secret) and an in-memory WebDAV storage (e2e/minidav.ts).
 *
 * Anna connects her storage and syncs (the vault and the phrase copy of her key go out), then in
 * Settings › Passkeys creates a passkey and removes it (its copy of the keys is deleted), creates
 * another and renames it. A new browser is simulated by wiping everything the app keeps in this
 * one (the authenticator stays, as a phone's passkey would): the first-launch screen offers "Sign
 * in with my passkey"; at a wrong address nothing is found; with the read address of her kit, the
 * app opens on her identity (same owner key).
 *
 * WebAuthn needs a valid RP ID: the page is opened at `localhost` (an IP address is not one).
 */
import type { Browser, CDPSession, Page } from '@playwright/test';

import { autostart, expect, preparePage, test } from './helpers';
import { startMiniDav, type MiniDav } from './minidav';

const FRIENDS = 'https://friends.triangulair.test';
const at = (path: string) => `http://localhost:${process.env['E2E_PORT']}${path}`;

let dav: MiniDav | null = null;
test.beforeAll(async () => {
  dav = await startMiniDav();
});
test.afterAll(async () => {
  await dav?.close();
});

const settle = (page: Page) => page.waitForTimeout(1200);

async function sync(page: Page, path: string): Promise<void> {
  await page.goto(at(path));
  const now = page.getByTestId('sync-now');
  await expect(now).toBeEnabled({ timeout: 60_000 });
  await now.click();
  await expect(now).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByTestId('sync-state')).toHaveText('Up to date', { timeout: 60_000 });
  await settle(page);
}

async function withAuthenticator(browser: Browser): Promise<{ page: Page; cdp: CDPSession; authenticatorId: string; errors: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: 'Europe/Paris' });
  const page = await ctx.newPage();
  const errors = await preparePage(page);
  await page.route(`${FRIENDS}/**`, async (route) => {
    const r = await route.fetch({ url: route.request().url().replace(FRIENDS, dav!.url), headers: {} });
    await route.fulfill({ response: r });
  });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('WebAuthn.enable', { enableUI: false });
  // `hasPrf` is newer than some protocol typings.
  const options = { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true };
  const { authenticatorId } = (await cdp.send('WebAuthn.addVirtualAuthenticator', { options } as never)) as { authenticatorId: string };
  return { page, cdp, authenticatorId, errors };
}

/** Everything the app keeps in this browser is wiped (a new browser, same passkey). */
async function wipe(page: Page): Promise<void> {
  await page.goto(at('/metadata.json'));
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    const dbs = await indexedDB.databases();
    await Promise.all(
      dbs.map(
        (d) =>
          new Promise<void>((resolve, reject) => {
            const r = indexedDB.deleteDatabase(d.name!);
            r.onsuccess = () => resolve();
            r.onerror = () => reject(r.error);
            r.onblocked = () => reject(new Error(`blocked: ${d.name}`));
          }),
      ),
    );
  });
}

test('passkey: created on a device with my keys, renamed, removed; another one brings my identity back in a new browser', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, cdp, authenticatorId, errors } = await withAuthenticator(browser);
  const dir = `e2e-passkey-${Date.now().toString(36)}`;
  const readUrl = `${FRIENDS}/pub/${dir}/`;
  const blobs = () => [...dav!.files.keys()].filter((p) => p.startsWith(`/${dir}/keys/passkey-`));

  // Storage, then a sync: the vault and the phrase copy of the key are published.
  await page.goto(at(autostart('/storage?name=Anna')));
  await page.getByTestId('storage-connect').click();
  await page.getByTestId('choice-webdav').click();
  await page.getByTestId('field-davUrl').fill(`${dav!.url}/dav/${dir}/`);
  await page.getByTestId('field-davUser').fill('alice');
  await page.getByTestId('field-davPassword').fill('s3cret');
  await page.getByTestId('field-readUrl').fill(readUrl);
  await page.getByTestId('setup-test').click();
  await expect(page.getByTestId('test-summary')).toContainText('Everything works', { timeout: 30_000 });
  await page.getByTestId('master-go').click();
  await expect(page.getByTestId('storage-connected-banner')).toBeVisible();
  await sync(page, autostart('/sync'));

  // Settings › Passkeys › Create a passkey (primary device: one tap), then remove it.
  await page.goto(at(autostart('/settings/advanced')));
  const owner = (await page.getByTestId('settings-owner').textContent())!;
  await page.goto(at('/settings/account'));
  const section = page.getByTestId('settings-passkeys');
  await expect(section.getByTestId('passkey-none')).toBeVisible({ timeout: 30_000 });
  await section.getByTestId('passkey-create').click();
  await section.getByTestId('passkey-new-name').fill('Laptop');
  await section.getByTestId('passkey-create-go').click();
  await expect(section.getByTestId('passkey-name')).toHaveText('Laptop', { timeout: 30_000 });
  await expect(section.getByTestId('passkey-error')).toHaveCount(0);
  expect(blobs()).toHaveLength(1);
  await section.getByTestId('passkey-remove').click();
  await section.getByTestId('passkey-remove-yes').click();
  await expect(section.getByTestId('passkey-none')).toBeVisible({ timeout: 30_000 });
  expect(blobs()).toHaveLength(0);
  // ...and from the "password manager" too, as the confirmation says.
  await cdp.send('WebAuthn.clearCredentials', { authenticatorId } as never);

  // Another one, renamed.
  await section.getByTestId('passkey-create').click();
  await section.getByTestId('passkey-new-name').fill('Phone');
  await section.getByTestId('passkey-create-go').click();
  await expect(section.getByTestId('passkey-name')).toHaveText('Phone', { timeout: 30_000 });
  await section.getByTestId('passkey-rename').click();
  await section.getByTestId('passkey-rename-field').fill('My phone');
  await section.getByTestId('passkey-rename-save').click();
  await expect(section.getByTestId('passkey-name')).toHaveText('My phone', { timeout: 30_000 });
  expect(blobs()).toHaveLength(1);
  await settle(page);

  // A new browser: nothing left but the passkey. Without the right address, nothing is found.
  await wipe(page);
  await page.goto(at('/welcome'));
  // "I already have an account" › "Use my passkey".
  await page.getByTestId('welcome-device').click();
  await page.getByTestId('device-passkey').click();
  // Not a public computer: the usual sign-in (a public one is a memory-only session, e2e/public-computer.spec.ts).
  await page.getByTestId('passkey-private').click();
  await page.getByTestId('passkey-signin-address').fill(`${FRIENDS}/pub/${dir}-elsewhere/`);
  await page.getByTestId('passkey-signin-go').click();
  await expect(page.getByTestId('passkey-signin-error')).toContainText('No copy of your keys for this passkey', { timeout: 30_000 });
  await page.getByTestId('passkey-signin-address').fill(readUrl);
  await page.getByTestId('passkey-signin-go').click();
  await expect(page.getByTestId('filter-toggle').filter({ visible: true })).toBeVisible({ timeout: 60_000 });
  await settle(page);

  // The same identity (owner key), on a device of its own.
  await page.goto(at('/settings/advanced'));
  await expect(page.getByTestId('settings-owner')).toHaveText(owner, { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test('passkey on a public computer: the question first; "Yes" reloads into a memory-only session', async ({ page }) => {
  await page.goto(at('/welcome'));
  // "I already have an account" › "Use my passkey".
  await page.getByTestId('welcome-device').click();
  await page.getByTestId('device-passkey').click();
  await expect(page.getByTestId('passkey-ask-public')).toContainText('Is this a public or shared computer?');
  await page.getByTestId('passkey-public').click();
  // After the reload: the sign-in itself, nothing more asked, this tab memory-only.
  await expect(page.getByTestId('passkey-signin')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('triangulair:public-session'))).toBe('1');
  await expect(page.getByTestId('public-session')).toBeVisible(); // the band, with Log out, from the start
});
