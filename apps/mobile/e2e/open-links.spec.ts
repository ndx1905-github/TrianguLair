/**
 * "Open a link" (spec "Opening any link"): any TrianguLair link, pasted anywhere or opened as a deep
 * link, goes to the screen made for it; only text without any TrianguLair link is an error. No
 * storage needed: the links are well-formed but lead nowhere, and every screen they open waits for
 * a tap or checks them itself (a list's preview is never downloaded by just opening its link).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

import { autostart, expect, preparePage, test } from './helpers';

const b64 = (bytes: number[]) => Buffer.from(Uint8Array.from(bytes)).toString('base64url');
const fill = (n: number) => Array.from({ length: n }, () => 7);
// The shapes of the real formats: an invitation starts with "I" 5, an answer with "R" 4, a list
// link with 1 1, a device link with 1 (to the new device) or 2 (its answer) then a 16-byte slot.
const INVITATION = b64([0x49, 5, ...fill(80)]);
const LIST = b64([1, 1, ...fill(60), ...new TextEncoder().encode('https://friends.example.net/pub/')]);
const DEVICE = b64([1, ...fill(16), ...new TextEncoder().encode('https://friends.example.net/pub/')]);
const LIST_LINK = `https://friends.example.net/l#${LIST}`;
const DEVICE_LINK = `https://friends.example.net/d#${DEVICE}`;

const FILE = 'https://cloud.example.org/public.php/dav/files/AbCdEf123/public/lists.geojson';
const BODY = readFileSync(join(__dirname, 'fixtures', 'public-lists.geojson'), 'utf8');

async function publicFile(page: Page): Promise<void> {
  await page.context().route('https://cloud.example.org/**', (r) =>
    r.fulfill({ status: 200, contentType: 'application/geo+json', headers: { 'access-control-allow-origin': '*' }, body: BODY }),
  );
}

async function openLinkScreen(page: Page, from: 'contacts' | 'devices' | 'lists'): Promise<void> {
  await page.goto(autostart(`/${from}?name=Lou`));
  // Friends & lists (/lists) has one "I have a link" in its header.
  await page.getByTestId(from === 'lists' ? 'friends-open-link' : `${from}-open-link`).click();
  await expect(page.getByTestId('open-screen')).toBeVisible({ timeout: 30_000 });
}

test('Friends › I received a link: text without a link is explained; a list link opens Follow a list', async ({ page }) => {
  await openLinkScreen(page, 'contacts');
  await page.getByTestId('open-input').fill('hello, here is the thing');
  await page.getByTestId('open-open').click();
  await expect(page.getByTestId('open-notice')).toContainText('No TrianguLair link found');

  await page.getByTestId('open-input').fill(`Look at my list! ${LIST_LINK} :)`);
  await page.getByTestId('open-open').click();
  await expect(page.getByTestId('follow-list-screen')).toBeVisible();
  // Opening the link downloads nothing: the preview waits for a tap (review L-07).
  await expect(page.getByTestId('follow-offer')).toBeVisible();
  await expect(page.getByTestId('follow-input')).toHaveValue(`${new URL(page.url()).origin}/l#${LIST}`);
});

test('a list link pasted where an invitation goes opens Follow a list', async ({ page }) => {
  await page.goto(autostart('/invite/received?name=Lou'));
  await expect(page.getByTestId('received-screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('received-input').fill(LIST_LINK);
  await page.getByTestId('received-open').click();
  await expect(page.getByTestId('follow-list-screen')).toBeVisible();
  await expect(page.getByTestId('follow-offer')).toBeVisible();

  // And the other way round: an invitation pasted in Follow a list opens the invitation.
  await page.getByTestId('follow-input').fill(`https://example.org/i#${INVITATION}`);
  await page.getByTestId('follow-open').click();
  // (A new screen on top: back returns to Follow a list, then to the first one.)
  await expect(page.getByTestId('received-screen').last()).toBeVisible();
  await expect(page.getByTestId('received-input').last()).toHaveValue(`${new URL(page.url()).origin}/i#${INVITATION}`);
});

test('a device link pasted in Friends goes to adding a device', async ({ page, browser }) => {
  // On a device that has my identity: the link is for the new device, said in plain words.
  await openLinkScreen(page, 'contacts');
  await page.getByTestId('open-input').fill(`My tablet link: ${DEVICE_LINK}`);
  await page.getByTestId('open-open').click();
  await expect(page.getByTestId('open-notice-device-here')).toBeVisible();
  await expect(page.getByTestId('open-notice')).toContainText('Open it on the new device');

  // On the new device, "I received a link" from the first launch opens the link + code form, filled.
  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
  const p2 = await fresh.newPage();
  await p2.goto('/welcome');
  await p2.getByTestId('welcome-invitation').click();
  await p2.getByTestId('welcome-invite-input').fill(DEVICE_LINK);
  await p2.getByTestId('welcome-invite-open').click();
  await expect(p2.getByTestId('device-link-form')).toBeVisible({ timeout: 30_000 });
  await expect(p2.getByTestId('device-link-input')).toHaveValue(DEVICE_LINK);
  await fresh.close();
});

test('a public page link, and the plain address of a public lists file, open the public page', async ({ page }) => {
  await publicFile(page);
  await openLinkScreen(page, 'lists');
  const viewer = `https://someone-else.example.net/v#${Buffer.from(FILE, 'utf8').toString('base64url')}`;
  await page.getByTestId('open-input').fill(`The public page: ${viewer}`);
  await page.getByTestId('open-open').click();
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Brunch', { timeout: 30_000 });
  expect(new URL(page.url()).pathname).toBe('/v');

  await openLinkScreen(page, 'devices');
  await page.getByTestId('open-input').fill(FILE);
  await page.getByTestId('open-open').click();
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Brunch', { timeout: 30_000 });
});

test('deep links opened on the wrong route go where they belong', async ({ page }) => {
  await page.goto(autostart('/contacts?name=Lou'));
  await expect(page.getByTestId('contacts-screen')).toBeVisible({ timeout: 30_000 });
  // An invitation opened as an answer link: still the invitation (checked, here it leads nowhere).
  await page.goto(`/r#${INVITATION}`);
  await expect(page.getByTestId('received-screen')).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).hash).toBe('');
  // A device link on a device that already has an identity: explained on "Open a link".
  await page.goto(`/d#${DEVICE}`);
  await expect(page.getByTestId('open-notice-device-here')).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).hash).toBe('');
});

test('a list link opened before the first launch says to set up first', async ({ page }) => {
  await page.goto(`/l#${LIST}`);
  await expect(page.getByTestId('open-notice-setup-first')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('open-notice-setup').click();
  await expect(page.getByTestId('welcome')).toBeVisible();
});

test('the clipboard: its link is offered where the browser allows reading it, never the app’s own', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const errors = await preparePage(page);
  await page.goto(autostart('/contacts?name=Lou'));
  await expect(page.getByTestId('contacts-screen')).toBeVisible({ timeout: 30_000 });
  await page.evaluate((t) => navigator.clipboard.writeText(`Follow my list: ${t}`), LIST_LINK);
  await page.getByTestId('contacts-open-link').click();
  await expect(page.getByTestId('open-clipboard')).toContainText('Your clipboard holds a list.');
  await page.getByTestId('open-clipboard-open').click();
  await expect(page.getByTestId('follow-list-screen')).toBeVisible();
  await expect(page.getByTestId('follow-offer')).toBeVisible();

  // Nothing to offer: "Paste from the clipboard" reads it on a tap only.
  await page.evaluate(() => navigator.clipboard.writeText('just words'));
  await page.goBack();
  await expect(page.getByTestId('open-screen')).toBeVisible();
  await page.getByTestId('open-input').focus();
  await expect(page.getByTestId('open-clipboard')).toHaveCount(0);
  await page.getByTestId('open-paste').click();
  await expect(page.getByTestId('open-input')).toHaveValue('just words');
  await expect(page.getByTestId('open-notice')).toContainText('No TrianguLair link found');

  // When the app opens on the map: offered once; "Not now" sets it aside, also after a reload.
  const other = `https://friends.example.net/l#${LIST.slice(0, -4)}AAAA`;
  await page.evaluate((t) => navigator.clipboard.writeText(t), other);
  await page.goto('/');
  await expect(page.getByTestId('clipboard-link')).toContainText('Your clipboard holds a list.', { timeout: 30_000 });
  await page.getByTestId('clipboard-link-ignore').click();
  await expect(page.getByTestId('clipboard-link')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await expect(page.getByTestId('clipboard-link')).toHaveCount(0);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  expect(errors).toEqual([]);
  await ctx.close();
});
