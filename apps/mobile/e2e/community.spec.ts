/**
 * Community maps end to end (spec "Community maps") on the fixture-mode web export, with two
 * people who each have their own storage (e2e/minidav.ts: an in-memory WebDAV server, so this runs
 * everywhere). Friends' read addresses are `https://friends.triangulair.test/pub/<folder>/`,
 * answered from the server's anonymous `/pub`.
 *
 * Anna creates a map and adds a place to it from the add screen ("In the map …"); Ben opens the
 * map's link, follows it and sees the place like a friend's (her comment on the card, the
 * community mark on the pin); he asks to contribute, Anna opens his request (he is added), Ben
 * leaves his review on the place and Anna sees it on her card, under his pseudonym.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { autostart, expect, jump, preparePage, test } from './helpers';
import { startMiniDav, type MiniDav } from './minidav';

const FRIENDS = 'https://friends.triangulair.test';
const PLACE = 'Le Comptoir des Archives';
const MAP = 'Marais tables';

let dav: MiniDav | null = null;
test.beforeAll(async () => {
  dav = await startMiniDav();
});
test.afterAll(async () => {
  await dav?.close();
});

interface Person {
  ctx: BrowserContext;
  page: Page;
  errors: string[];
}

const settle = (page: Page) => page.waitForTimeout(1200);

async function syncNow(p: Person): Promise<void> {
  await p.page.goto(autostart('/sync'));
  const now = p.page.getByTestId('sync-now');
  await expect(now).toBeVisible({ timeout: 30_000 });
  await expect(now).toBeEnabled({ timeout: 60_000 });
  await now.click();
  await expect(now).toBeEnabled({ timeout: 60_000 });
  await expect(p.page.getByTestId('sync-state')).toHaveText('Up to date', { timeout: 30_000 });
  await settle(p.page);
}

async function person(browser: Browser, name: string): Promise<Person> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: 'Europe/Paris' });
  const page = await ctx.newPage();
  const errors = await preparePage(page);
  await page.route(`${FRIENDS}/**`, async (route) => {
    const r = await route.fetch({ url: route.request().url().replace(FRIENDS, dav!.url), headers: {} });
    await route.fulfill({ response: r });
  });
  const dir = `e2e-community-${name.toLowerCase()}-${Date.now().toString(36)}`;
  await page.goto(autostart(`/storage?name=${name}`));
  await page.getByTestId('storage-connect').click();
  await page.getByTestId('choice-webdav').click();
  await page.getByTestId('field-davUrl').fill(`${dav!.url}/dav/${dir}/`);
  await page.getByTestId('field-davUser').fill('alice');
  await page.getByTestId('field-davPassword').fill('s3cret');
  await page.getByTestId('field-readUrl').fill(`${FRIENDS}/pub/${dir}/`);
  await page.getByTestId('setup-test').click();
  await expect(page.getByTestId('test-summary')).toContainText('Everything works', { timeout: 30_000 });
  await page.getByTestId('master-go').click();
  await expect(page.getByTestId('storage-connected-banner')).toBeVisible();
  const p = { ctx, page, errors };
  await syncNow(p);
  return p;
}

/** Opens a place's card from the list. */
async function openCard(page: Page, name: string) {
  await page.goto(autostart('/list'));
  const row = page.getByTestId(`row-${name}`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toBeVisible();
  return card;
}

test('community map: create, add a place, follow by link, join, review', async ({ browser }) => {
  test.setTimeout(300_000);
  const anna = await person(browser, 'Anna');
  const ben = await person(browser, 'Ben');
  const a = anna.page;
  const b = ben.page;

  // Anna creates the map: published at once, with its link and QR code.
  await a.goto(autostart('/community'));
  await a.getByTestId('community-new-name').fill(MAP);
  await a.getByTestId('community-new-pseudo').fill('Anna');
  await a.getByTestId('community-create').click();
  await expect(a.getByTestId('community-map-screen')).toBeVisible({ timeout: 60_000 });
  await expect(a.getByTestId('community-map-qr')).toBeVisible({ timeout: 30_000 });
  const link = (await a.getByTestId('community-map-link-link').textContent())!;
  expect(link).toMatch(/\/c#[A-Za-z0-9_-]+$/);
  const mapPath = new URL(a.url()).pathname;

  // She adds a place to the map from the add screen, with a comment.
  await a.goto(autostart('/'));
  await expect(a.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await jump(a, 48.8594, 2.3624, 16);
  await a.getByTestId('open-add').click();
  await a.getByTestId('add-place').click();
  await a.getByTestId(`candidate-${PLACE}`).click();
  await a.getByTestId(`add-where-${MAP}`).click();
  // Only what goes into the map: no status, price or sharing.
  await expect(a.getByTestId('add-form').getByTestId('sharing')).toHaveCount(0);
  await a.getByTestId('add-form').getByTestId('comment').fill('The cider on the terrace.');
  await a.getByTestId('save-place').click();
  await settle(a);
  await syncNow(anna);

  // Ben opens the link: a tap for the preview, then follows the map.
  await b.goto(`${autostart('/c')}#${link.split('#')[1]!}`);
  await b.getByTestId('community-show-preview').click();
  await expect(b.getByTestId('community-preview-name')).toHaveText(MAP, { timeout: 30_000 });
  await expect(b.getByTestId('community-preview-meta')).toContainText('1 place');
  await b.getByTestId('community-subscribe').click();
  await expect(b.getByTestId('community-map-screen')).toBeVisible({ timeout: 30_000 });
  await expect(b.getByTestId('community-map-meta')).toContainText('You follow it');
  await settle(b);
  const benMapPath = new URL(b.url()).pathname;
  // "Friends & lists" lists the map inline, with my role: Ben follows it, Anna created it.
  await b.goto(autostart('/lists'));
  await expect(b.getByTestId('community-section').getByTestId(`community-row-${MAP}`)).toContainText('You follow it', { timeout: 30_000 });
  await a.goto(autostart('/lists'));
  await expect(a.getByTestId('community-section').getByTestId(`community-row-${MAP}`)).toContainText('You created it', { timeout: 30_000 });

  // Its place shows like a friend's: Anna's comment at the top of the card, under her pseudonym.
  let card = await openCard(b, PLACE);
  // The map's own block (its tags), then Anna's review under her pseudonym.
  await expect(card.getByTestId('card-friend-comment-top').first()).toContainText(`Map “${MAP}”`);
  const hers = card.getByTestId('card-friend-comment-top').filter({ hasText: 'The cider on the terrace.' });
  await expect(hers.getByTestId('card-friend-comment-label')).toContainText(`Anna · ${MAP}`);
  await expect(card.getByTestId('card-community-title')).toContainText(MAP);
  await card.getByTestId('card-community-history-toggle').click();
  await expect(card.getByTestId('card-community-history-entry').first()).toContainText('Anna added it');
  // The pin carries the map's mark.
  await b.goto(autostart('/'));
  await expect(b.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await jump(b, 48.8594, 2.3624, 16);
  await expect(b.locator('[data-pin-id][data-community="1"]').first()).toBeAttached({ timeout: 30_000 });

  // Ben asks to contribute; Anna opens his request and adds him.
  await b.goto(autostart(benMapPath));
  await b.getByTestId('community-map-pseudo').fill('Ben');
  await b.getByTestId('community-map-join').click();
  await expect(b.getByTestId('community-map-request')).toBeVisible({ timeout: 60_000 });
  const request = (await b.getByTestId('community-map-request-link-link').textContent())!;
  await a.goto(`${autostart('/c')}#${request.split('#')[1]!}`);
  await expect(a.getByTestId('community-join-accepted')).toBeVisible({ timeout: 60_000 });
  await settle(a);

  // Ben leaves his review on the place; it goes out with his next pass.
  card = await openCard(b, PLACE);
  await card.getByTestId('card-community-comment').fill('Great for breakfast too.');
  await card.getByTestId('card-community-save-review').click();
  await settle(b);
  await syncNow(ben);

  // Anna reads it: Ben is a contributor, his review is on her card under his pseudonym.
  await syncNow(anna);
  await a.goto(autostart(mapPath));
  await expect(a.getByTestId('community-member-Ben').getByTestId('community-member-role')).toHaveText('Contributor', { timeout: 30_000 });
  card = await openCard(a, PLACE);
  await expect(card.getByTestId('card-comments')).toContainText('Great for breakfast too.');
  await expect(card.getByTestId('card-comments')).toContainText('Ben');

  expect(anna.errors).toEqual([]);
  expect(ben.errors).toEqual([]);
  await anna.ctx.close();
  await ben.ctx.close();
});

test('community map: an existing place of mine goes to the map; a second time it merges as a review', async ({ browser }) => {
  test.setTimeout(300_000);
  const anna = await person(browser, 'Anna');
  const ben = await person(browser, 'Ben');
  const a = anna.page;
  const b = ben.page;

  await a.goto(autostart('/community'));
  await a.getByTestId('community-new-name').fill(MAP);
  await a.getByTestId('community-new-pseudo').fill('Anna');
  await a.getByTestId('community-create').click();
  await expect(a.getByTestId('community-map-qr')).toBeVisible({ timeout: 60_000 });
  const link = (await a.getByTestId('community-map-link-link').textContent())!;

  // Anna saves the place in her own places first (with her own comment).
  await a.goto(autostart('/'));
  await expect(a.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await jump(a, 48.8594, 2.3624, 16);
  await a.getByTestId('open-add').click();
  await a.getByTestId('add-place').click();
  await a.getByTestId(`candidate-${PLACE}`).click();
  await a.getByTestId('add-form').getByTestId('comment').fill('My own note.');
  await a.getByTestId('save-place').click();
  await settle(a);

  // From its card: "Add to a community map…", the review prefilled with her comment, edited for the map.
  let card = await openCard(a, PLACE);
  await card.getByTestId('card-mine-community-add').click();
  await card.getByTestId(`card-mine-community-map-${MAP}`).click();
  await expect(card.getByTestId('card-mine-community-comment')).toHaveValue('My own note.');
  await card.getByTestId('card-mine-community-comment').fill('Best cider on the terrace.');
  await card.getByTestId('card-mine-community-confirm').click();
  await expect(card.getByTestId('card-mine-community-notice')).toContainText(`is now in “${MAP}”`);
  await expect(card.getByTestId('card-mine-community-also')).toContainText(MAP);
  await settle(a);
  await syncNow(anna);

  // Ben follows the map: the place is there, with Anna's review for the map (not her own note).
  await b.goto(`${autostart('/c')}#${link.split('#')[1]!}`);
  await b.getByTestId('community-show-preview').click();
  await expect(b.getByTestId('community-preview-meta')).toContainText('1 place', { timeout: 30_000 });
  await b.getByTestId('community-subscribe').click();
  await expect(b.getByTestId('community-map-screen')).toBeVisible({ timeout: 30_000 });
  await expect(b.getByTestId('community-map-recent')).toContainText(PLACE);
  const benMapPath = new URL(b.url()).pathname;
  card = await openCard(b, PLACE);
  await expect(card.getByTestId('card-comments')).toContainText('Best cider on the terrace.');
  await expect(card.getByTestId('card-comments')).not.toContainText('My own note.');

  // Ben contributes, keeps the place in his own places, and adds it to the map: already there, his review goes on it.
  await b.goto(autostart(benMapPath));
  await b.getByTestId('community-map-pseudo').fill('Ben');
  await b.getByTestId('community-map-join').click();
  await expect(b.getByTestId('community-map-request')).toBeVisible({ timeout: 60_000 });
  card = await openCard(b, PLACE);
  await card.getByTestId('add-to-mine').click();
  await settle(b);
  card = await openCard(b, PLACE);
  await card.getByTestId('card-mine-community-add').click();
  await card.getByTestId(`card-mine-community-map-${MAP}`).click();
  await expect(card.getByTestId('card-mine-community-duplicate')).toBeVisible();
  await card.getByTestId('card-mine-community-comment').fill('Breakfast too.');
  await card.getByTestId('card-mine-community-confirm').click();
  await expect(card.getByTestId('card-mine-community-notice')).toContainText(`was already in “${MAP}”`);
  await settle(b);
  await b.goto(autostart(benMapPath));
  await expect(b.getByTestId('community-map-meta')).toContainText('1 place');
  await expect(b.getByTestId('community-map-recent-entry').first()).toContainText('Ben left a review');

  expect(anna.errors).toEqual([]);
  expect(ben.errors).toEqual([]);
  await anna.ctx.close();
  await ben.ctx.close();
});
