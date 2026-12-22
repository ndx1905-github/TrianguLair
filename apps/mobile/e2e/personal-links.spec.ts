/**
 * Personal links and suggestions end to end (spec "Personal links and suggestions") on the
 * fixture-mode web export, with an in-memory WebDAV storage (e2e/minidav.ts: no drop there, so
 * suggestions take the fallback link). Read addresses are `https://friends.triangulair.test/pub/…`,
 * answered from the server's anonymous `/pub`.
 *
 * Anna makes "Léa's link" for her link-only list. Léa, without an account (a fresh browser), opens
 * the page, sees the list, suggests a comment and a place: without a drop, each becomes a
 * suggestion link. Anna opens one and pastes the other: "Suggestions (2) — via Lien de Léa" on the
 * list; she edits and adds the comment (it lands in her comment on the place), refuses the place.
 * Then she revokes the link: Léa's page says it no longer works.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { autostart, expect, jump, preparePage, test } from './helpers';
import { startMiniDav, type MiniDav } from './minidav';

const FRIENDS = 'https://friends.triangulair.test';
const PLACE = 'Le Comptoir des Archives';
const LIST = 'Marais evenings';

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

async function context(browser: Browser): Promise<Person> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: 'Europe/Paris' });
  const page = await ctx.newPage();
  const errors = await preparePage(page);
  await page.route(`${FRIENDS}/**`, async (route) => {
    const r = await route.fetch({ url: route.request().url().replace(FRIENDS, dav!.url), headers: {} });
    await route.fulfill({ response: r });
  });
  return { ctx, page, errors };
}

async function withStorage(p: Person, name: string): Promise<void> {
  const page = p.page;
  const dir = `e2e-plinks-${name.toLowerCase()}-${Date.now().toString(36)}`;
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
}

test('personal link: a viewer without an account suggests through the fallback link; the owner adds or refuses; revoking cuts the link', async ({ browser }) => {
  test.setTimeout(300_000);
  const anna = await context(browser);
  await withStorage(anna, 'Anna');
  const a = anna.page;

  // A place of hers in a link-only list (selection by hand).
  await a.goto(autostart('/'));
  await expect(a.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await jump(a, 48.8594, 2.3624, 16);
  await a.getByTestId('open-add').click();
  await a.getByTestId('add-place').click();
  await a.getByTestId(`candidate-${PLACE}`).click();
  await a.getByTestId('add-form').getByTestId('comment').fill('Cider on the terrace.');
  await a.getByTestId('save-place').click();
  await expect(a.getByTestId('place-card')).toBeVisible();
  await a.getByTestId('card-close').click();
  await settle(a);
  await a.goto(autostart('/lists'));
  await a.getByTestId('new-list').click();
  await a.getByTestId('list-name').fill(LIST);
  await a.getByTestId('list-kind').getByText('Selection by hand', { exact: true }).click();
  await a.getByTestId('list-toggle-out').click();
  await a.getByTestId(`list-add-${PLACE}`).click();
  await a.getByTestId('list-save').click();
  await expect(a.getByTestId('list-summary')).toContainText('1 place');
  await settle(a);
  const listPath = new URL(a.url()).pathname;

  // Share → Personal links → "New link for…" Léa (published before it is shown).
  await a.getByTestId('share-list').click();
  await expect(a.getByTestId('plinks-none')).toBeVisible({ timeout: 60_000 });
  await a.getByTestId('plink-name').fill('Lien de Léa');
  await a.getByTestId('plink-create').click();
  const card = a.getByTestId('plink-Lien de Léa');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card.getByTestId('plink-drop')).toContainText('as a link');
  const link = (await card.getByTestId('plink-link-link').textContent())!;
  expect(link).toMatch(/\/v#p\.[A-Za-z0-9_-]+$/);
  await expect(card.getByTestId('plink-qr')).toBeVisible();

  // Léa: a fresh browser, no account. The page reads the list with her link's key.
  const lea = await context(browser);
  const l = lea.page;
  await l.goto(link);
  await expect(l.getByTestId('viewer-list-name')).toHaveText(LIST, { timeout: 60_000 });
  await expect(l.locator('[data-pin-id]')).toHaveCount(1);
  // A comment on the place: no drop on this storage, so it becomes a link to send.
  await l.getByTestId('viewer-suggest').click();
  await l.getByTestId('suggest-kind').getByText('A comment', { exact: true }).click();
  await l.getByTestId(`suggest-place-${PLACE}`).click();
  await l.getByTestId('suggest-text').fill('Try the pear cider.');
  await l.getByTestId('suggest-from').fill('Léa');
  await l.getByTestId('suggest-send').click();
  await expect(l.getByTestId('suggest-link')).toBeVisible({ timeout: 30_000 });
  const commentLink = (await l.getByTestId('suggest-link-link').textContent())!;
  expect(commentLink).toMatch(/\/s#[A-Za-z0-9_-]+$/);
  // And a place.
  await l.getByTestId('suggest-close').click();
  await l.getByTestId('viewer-suggest').click();
  await l.getByTestId('suggest-name').fill('Café Oz');
  await l.getByTestId('suggest-where').fill('3 rue des Archives');
  await l.getByTestId('suggest-send').click();
  await expect(l.getByTestId('suggest-link')).toBeVisible({ timeout: 30_000 });
  const placeLink = (await l.getByTestId('suggest-link-link').textContent())!;
  expect(placeLink).not.toBe(commentLink);

  // Anna opens the first link (it goes to her storage's inbox), pastes the second.
  await a.goto(`${autostart('/s')}#${commentLink.split('#')[1]!}`);
  await expect(a.getByTestId('suggestions-screen')).toBeVisible({ timeout: 60_000 });
  await expect(a.getByTestId(`suggestion-${PLACE}`)).toBeVisible({ timeout: 30_000 });
  await a.getByTestId('suggestions-paste').fill(`Here: ${placeLink}`);
  await a.getByTestId('suggestions-open').click();
  await expect(a.getByTestId('suggestions-notice')).toContainText('Lien de Léa', { timeout: 30_000 });
  await expect(a.getByTestId('suggestion-Café Oz')).toBeVisible();
  await expect(a.getByTestId('suggestion-Café Oz').getByTestId('suggestion-via')).toHaveText('Via Lien de Léa');

  // The list says so; nothing entered it.
  await a.goto(autostart(listPath));
  await expect(a.getByTestId('list-suggestions')).toContainText('Suggestions (2) — via Lien de Léa', { timeout: 30_000 });
  await expect(a.getByTestId('list-summary')).toContainText('1 place');
  await a.getByTestId('list-suggestions').click();

  // The comment, edited, goes into her comment on the place; the place is refused.
  const c = a.getByTestId(`suggestion-${PLACE}`);
  await expect(c.getByTestId('suggestion-via')).toHaveText('From Léa, via Lien de Léa');
  await c.getByTestId('suggestion-text').fill('Try the pear cider (Léa).');
  await c.getByTestId('suggestion-add').click();
  await expect(c).toHaveCount(0, { timeout: 30_000 });
  await a.getByTestId('suggestion-Café Oz').getByTestId('suggestion-refuse').click();
  await expect(a.getByTestId('suggestions-none')).toBeVisible({ timeout: 30_000 });
  await settle(a); // saved before the page is reloaded
  await a.goto(autostart('/list'));
  await a.getByTestId(`row-${PLACE}`).click();
  await expect(a.getByTestId('place-card').filter({ visible: true })).toContainText('Try the pear cider (Léa).');

  // Revoke: Léa's page no longer opens the list.
  await a.goto(autostart(listPath));
  await a.getByTestId('share-list').click();
  const again = a.getByTestId('plink-Lien de Léa');
  await expect(again).toBeVisible({ timeout: 60_000 });
  await again.getByTestId('plink-revoke').click();
  await again.getByTestId('plink-revoke-confirm').click();
  await expect(a.getByTestId('plinks-none')).toBeVisible({ timeout: 60_000 });
  await expect(a.getByTestId('plinks-busy')).toHaveCount(0, { timeout: 60_000 }); // published
  await expect(a.getByTestId('plinks-failed')).toHaveCount(0);
  const later = await context(browser);
  await later.page.goto(link);
  await expect(later.page.getByTestId('viewer-personal-link-dead')).toBeVisible({ timeout: 60_000 });

  expect(anna.errors).toEqual([]);
  expect(lea.errors).toEqual([]);
  expect(later.errors).toEqual([]);
  await anna.ctx.close();
  await lea.ctx.close();
  await later.ctx.close();
});
