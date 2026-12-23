/**
 * Suggestions without an account, kept by creating an account in the same browser (spec "Community
 * maps", "Keeping them with an account"; src/community/carryOver.ts). Anna's map, on the in-memory
 * WebDAV server (e2e/minidav.ts: no drop, so suggestions go as links). A visitor suggests a place on
 * the map's public page; "Create an account to keep your contributions" shows; Anna accepts it. The
 * visitor then makes an account in that same browser (identity, storage, recovery kit): the app
 * subscribes to the map under the pseudonym and claims the suggestion, which shows as theirs, and
 * the browser's tokens are gone.
 */
import type { Browser, Page } from '@playwright/test';

import { autostart, expect, preparePage, saveKitQuick, test } from './helpers';
import { startMiniDav, type MiniDav } from './minidav';

const FRIENDS = 'https://friends.triangulair.test';
const MAP = 'Croix-Rousse bakeries';

let dav: MiniDav | null = null;
test.beforeAll(async () => {
  dav = await startMiniDav();
});
test.afterAll(async () => {
  await dav?.close();
});

async function page(browser: Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: 'Europe/Paris' });
  const p = await ctx.newPage();
  await preparePage(p);
  await p.route(`${FRIENDS}/**`, async (route) => {
    const r = await route.fetch({ url: route.request().url().replace(FRIENDS, dav!.url), headers: {} });
    await route.fulfill({ response: r });
  });
  return { page: p, close: () => ctx.close() };
}

async function connectStorage(p: Page, name: string): Promise<void> {
  const dir = `e2e-guest-${name.toLowerCase()}-${Date.now().toString(36)}`;
  await p.goto(autostart(`/storage?name=${encodeURIComponent(name)}`));
  await p.getByTestId('storage-connect').click();
  await p.getByTestId('choice-webdav').click();
  await p.getByTestId('field-davUrl').fill(`${dav!.url}/dav/${dir}/`);
  await p.getByTestId('field-davUser').fill('alice');
  await p.getByTestId('field-davPassword').fill('s3cret');
  await p.getByTestId('field-readUrl').fill(`${FRIENDS}/pub/${dir}/`);
  await p.getByTestId('setup-test').click();
  await expect(p.getByTestId('test-summary')).toContainText('Everything works', { timeout: 30_000 });
  await p.getByTestId('master-go').click();
  await expect(p.getByTestId('storage-connected-banner')).toBeVisible();
}

async function syncNow(p: Page): Promise<void> {
  await p.goto(autostart('/sync'));
  const now = p.getByTestId('sync-now');
  await expect(now).toBeEnabled({ timeout: 60_000 });
  await now.click();
  await expect(now).toBeEnabled({ timeout: 60_000 });
  await expect(p.getByTestId('sync-state')).toHaveText('Up to date', { timeout: 30_000 });
  await p.waitForTimeout(1200);
}

test('a suggestion sent without an account becomes mine when I create an account in the same browser', async ({ browser }) => {
  test.setTimeout(300_000);
  const anna = await page(browser);
  const a = anna.page;
  await connectStorage(a, 'Anna');
  await a.goto(autostart('/community'));
  await a.getByTestId('community-new-name').fill(MAP);
  await a.getByTestId('community-new-pseudo').fill('Anna');
  await a.getByTestId('community-create').click();
  await expect(a.getByTestId('community-map-screen')).toBeVisible({ timeout: 60_000 });
  const link = (await a.getByTestId('community-map-link-link').textContent())!;
  await expect(a.getByTestId('community-guest-none')).toBeVisible({ timeout: 30_000 });
  await syncNow(a);

  // The visitor: the map's public page, a place suggested under a pseudonym.
  const zoe = await page(browser);
  const s = zoe.page;
  await s.goto(`/c#${link.split('#')[1]!}`);
  await s.waitForURL(/\/v#c\./, { timeout: 30_000 });
  await expect(s.getByTestId('viewer-list-name')).toHaveText(MAP, { timeout: 60_000 });
  const box = (await s.getByTestId('viewer-map').boundingBox())!;
  await s.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 - 100);
  await s.mouse.down();
  await s.waitForTimeout(700);
  await s.mouse.up();
  await s.getByTestId('guest-pseudo').fill('Zoé');
  await s.getByTestId('guest-name').fill('Chez Zoé');
  // The map has no category yet: « Other », named; the comment is under "More details".
  await s.getByTestId('guest-tags-other').click();
  await s.getByTestId('guest-tags-other-input').fill('Bakery');
  await s.getByTestId('guest-more').click();
  await s.getByTestId('guest-text').fill('Tiny bakery, great croissants.');
  await s.getByTestId('guest-send').click();
  await expect(s.getByTestId('guest-link')).toBeVisible({ timeout: 30_000 });
  const suggestion = (await s.getByTestId('guest-link-link').textContent())!;
  await s.getByTestId('guest-cancel').click();
  // Sent: and, discreetly, the way to keep it with an account (no account requests here: the app).
  await expect(s.getByTestId('guest-keep')).toHaveText('Create an account to keep your contributions and make your own lists');
  // On the suggestion waiting too.
  await s.locator('[data-pin-id^="guest:"]').click();
  await expect(s.getByTestId('guest-pending-card').getByTestId('guest-keep')).toBeVisible();
  await s.getByTestId('guest-pending-close').click();
  expect(await s.evaluate(() => localStorage.getItem('tl-guest-maps'))).toMatch(/community:/);

  // Anna accepts it.
  await a.goto(`${autostart('/s')}#${suggestion.split('#')[1]!}`);
  const item = a.getByTestId('community-guest-Chez Zoé');
  await expect(item).toBeVisible({ timeout: 60_000 });
  await item.getByTestId('community-guest-accept').click();
  await expect(a.getByTestId('community-guest-notice')).toContainText('Accepted', { timeout: 30_000 });
  await a.waitForTimeout(1200);
  await syncNow(a);

  // The page sees it accepted; this browser keeps its token for an account.
  await s.reload();
  await expect(s.locator('[data-pin-id][aria-label="Chez Zoé"]')).toBeAttached({ timeout: 60_000 });
  await expect(s.locator('[data-pending="1"]')).toHaveCount(0);
  expect(await s.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('tl-guest-ok:')))).toHaveLength(1);

  // The account, in this same browser: identity, storage, recovery kit; then the app takes over.
  await connectStorage(s, 'Zoé');
  await saveKitQuick(s);
  await expect.poll(() => s.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('tl-guest-ok:') || k === 'tl-guest-maps').length), { timeout: 60_000 }).toBe(0);
  await s.goto(autostart('/lists'));
  await s.getByTestId('community-section').getByTestId(`community-row-${MAP}`).click();
  await expect(s.getByTestId('community-map-screen')).toBeVisible({ timeout: 30_000 });
  await expect(s.getByTestId('community-map-contributing')).toContainText('Zoé');
  // The accepted suggestion is mine.
  await expect(s.getByTestId('community-map-recent-mine').first()).toContainText('(you, before your account)', { timeout: 30_000 });
  await expect(s.getByTestId('community-map-recent-mine').first()).toContainText('Zoé');
  await zoe.close();
  await anna.close();
});
