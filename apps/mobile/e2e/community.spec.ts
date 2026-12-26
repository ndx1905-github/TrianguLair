/**
 * Community maps end to end (spec "Community maps") on the fixture-mode web export, with two
 * people who each have their own storage (e2e/minidav.ts: an in-memory WebDAV server, so this runs
 * everywhere). Friends' read addresses are `https://friends.triangulair.test/pub/<folder>/`,
 * answered from the server's anonymous `/pub`.
 *
 * Anna creates a map and adds a place to it from the add screen ("In the map …"); Ben opens the
 * map's link, follows it and sees the place like a friend's (her comment on the card, the
 * community mark on the pin); he asks to contribute, Anna opens his request (he is added), Ben
 * leaves his review on the place (from the map's screen, after saving his recovery kit, which
 * contributing requires) and Anna sees it on her card, under his pseudonym.
 *
 * Without an account: the map's link opens its public page (`/v#c.…`), the map only, with its places
 * and their comments. A visitor comments from a place's card and adds a place with a long press,
 * under a pseudonym: what they sent shows to them only (a dashed pin, "Awaiting approval"), not in
 * another browser, until the creator accepts it (a normal pin) or refuses it (said once, then gone).
 * A place suggested without an account needs a category (one of the map's tags, with its colour
 * and icon, or « Other »), and may say coup de cœur / to test: the creator sees both before
 * accepting, and the accepted place has the tag's colour and the heart bubble.
 * "Contribute with the app", in the footer, explains the three steps (install, identity, recovery
 * kit) and starts the app's first launch with the map kept for afterwards.
 *
 * Community maps are made like lists: from the places the filters show (the list editor's output
 * "Community map"), the places copied once. "What I contribute" on the map's screen: by hand, or my
 * places matching a filter (mine only), whose new matching places are offered, never added.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { autostart, expect, jump, manageCard, openCardBySearch, preparePage, saveKitQuick, test } from './helpers';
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

/** Opens a place's card from the map's search. */
async function openCard(page: Page, name: string) {
  return openCardBySearch(page, name, 'Comptoir des Archives');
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
  // My places are checked by default: only the map this time.
  await expect(a.getByTestId('add-where-mine')).toHaveAttribute('aria-checked', 'true');
  await expect(a.getByTestId(`add-where-${MAP}`)).toHaveAttribute('aria-checked', 'false');
  await a.getByTestId(`add-where-${MAP}`).click();
  await a.getByTestId('add-where-mine').click();
  // Only what goes into the map: no status, price or sharing.
  await expect(a.getByTestId('add-form').getByTestId('sharing')).toHaveCount(0);
  await a.getByTestId('add-form').getByTestId('comment').fill('The cider on the terrace.');
  // A new place in a map needs a category: one of my tags (the map has none yet).
  if (await a.getByTestId('add-form').getByTestId('tag-selected-Bar').count() === 0) await a.getByTestId('add-form').getByTestId('tag-option-Bar').click();
  await expect(a.getByTestId('add-map-need-category')).toHaveCount(0);
  await a.getByTestId('save-place').click();
  await settle(a);
  // Her map's screen makes her inbox for suggestions without an account (no drop on this WebDAV:
  // visitors get a suggestion link), published with her feed.
  await a.goto(autostart(mapPath));
  await expect(a.getByTestId('community-guest-none')).toBeVisible({ timeout: 30_000 });
  await expect(a.getByTestId('community-guest-nodrop')).toBeVisible({ timeout: 30_000 });
  await syncNow(anna);

  // Someone without the app or an account opens the link: the map's public, read-only page.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: 'Europe/Paris' });
    const s = await ctx.newPage();
    await preparePage(s);
    await s.route(`${FRIENDS}/**`, async (route) => {
      const r = await route.fetch({ url: route.request().url().replace(FRIENDS, dav!.url), headers: {} });
      await route.fulfill({ response: r });
    });
    await s.goto(`/c#${link.split('#')[1]!}`);
    await s.waitForURL(/\/v#c\./, { timeout: 30_000 });
    await expect(s.getByTestId('viewer-list-name')).toHaveText(MAP, { timeout: 60_000 });
    // The map only: no Map / List toggle, no list, no top buttons; "Recent changes" stays, discreet.
    await expect(s.getByTestId('viewer-mode')).toHaveCount(0);
    await expect(s.getByTestId('viewer-place-list')).toHaveCount(0);
    await expect(s.getByTestId('viewer-guest-place')).toHaveCount(0);
    await expect(s.getByTestId('viewer-community-recent')).toBeVisible();
    // Its place, and Anna's comment on a tap, under her pseudonym (never a bare initial).
    const pin = (name: string) => s.locator(`[data-pin-id][aria-label="${name}"]`);
    await pin(PLACE).click();
    await expect(s.getByTestId('viewer-card-review-author')).toHaveText('Anna');
    await expect(s.getByTestId('viewer-card-review-comment')).toHaveText('The cider on the terrace.');
    // Nothing was created in this browser.
    expect(await s.evaluate(() => Object.keys(localStorage).filter((k) => /identity|onboarding|profile/.test(k)))).toEqual([]);

    // "Add a comment" in the card: a pseudonym (required). No drop on this storage: a link to send.
    await s.getByTestId('guest-add-comment').click();
    await s.getByTestId('guest-text').fill('Closed on Mondays.');
    await expect(s.getByTestId('guest-send')).toBeDisabled();
    await s.getByTestId('guest-pseudo').fill('Zoé');
    await s.getByTestId('guest-send').click();
    await expect(s.getByTestId('guest-link')).toBeVisible({ timeout: 30_000 });
    const commentLink = (await s.getByTestId('guest-link-link').textContent())!;
    expect(commentLink).toMatch(/\/s#[A-Za-z0-9_-]+$/);
    await s.getByTestId('guest-cancel').click();
    // Waiting, in the card, for this visitor only.
    await expect(s.getByTestId('guest-pending-comment')).toContainText('Closed on Mondays.');
    await expect(s.getByTestId('guest-pending-comment').getByTestId('guest-pending-label')).toContainText('Awaiting approval');
    await s.getByTestId('viewer-card-close').click();

    // A long press on an empty spot of the map: "Add a place here", the pseudonym remembered.
    const box = (await s.getByTestId('viewer-map').boundingBox())!;
    await s.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 - 140);
    await s.mouse.down();
    await s.waitForTimeout(700);
    await s.mouse.up();
    await expect(s.getByTestId('guest-add-here')).toBeVisible();
    await expect(s.getByTestId('guest-pseudo')).toHaveValue('Zoé');
    expect(await s.evaluate(() => localStorage.getItem('tl-guest-pseudo'))).toBe('Zoé');
    await s.getByTestId('guest-name').fill('Chez Zoé');
    // A category is required: the map's tags (Anna's "Bar", with its colour and icon), or « Other ».
    await expect(s.getByTestId('guest-send')).toBeDisabled();
    await expect(s.getByTestId('guest-need-category')).toBeVisible();
    await s.getByTestId('guest-tags-Bar').click();
    // Coup de cœur and to test exclude each other.
    await s.getByTestId('guest-fav-try').click();
    await s.getByTestId('guest-fav-love').click();
    await expect(s.getByTestId('guest-fav-try')).toHaveAttribute('aria-checked', 'false');
    await expect(s.getByTestId('guest-fav-love')).toHaveAttribute('aria-checked', 'true');
    // The comment, link and status are under "More details".
    await expect(s.getByTestId('guest-text')).toHaveCount(0);
    await s.getByTestId('guest-more').click();
    await s.getByTestId('guest-text').fill('Tiny bakery, great croissants.');
    await s.getByTestId('guest-url').fill('https://chez-zoe.example/');
    await s.getByTestId('guest-send').click();
    await expect(s.getByTestId('guest-link')).toBeVisible({ timeout: 30_000 });
    const suggestion = (await s.getByTestId('guest-link-link').textContent())!;
    await s.getByTestId('guest-cancel').click();
    // Its pin, dashed, for this visitor; its card can edit or withdraw it.
    await expect(s.locator('[data-pin-id^="guest:"][data-pending="1"]')).toHaveCount(1);
    await s.locator('[data-pin-id^="guest:"]').click();
    await expect(s.getByTestId('guest-pending-card')).toContainText('Chez Zoé');
    await expect(s.getByTestId('guest-pending-card').getByTestId('guest-pending-withdraw')).toBeVisible();
    await s.getByTestId('guest-pending-close').click();

    // Another browser sees none of it.
    {
      const other = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: 'Europe/Paris' });
      const o = await other.newPage();
      await preparePage(o);
      await o.route(`${FRIENDS}/**`, async (route) => {
        const r = await route.fetch({ url: route.request().url().replace(FRIENDS, dav!.url), headers: {} });
        await route.fulfill({ response: r });
      });
      await o.goto(s.url());
      await expect(o.getByTestId('viewer-list-name')).toHaveText(MAP, { timeout: 60_000 });
      await expect(o.locator(`[data-pin-id][aria-label="${PLACE}"]`)).toBeAttached();
      await expect(o.locator('[data-pin-id^="guest:"]')).toHaveCount(0);
      await o.locator(`[data-pin-id][aria-label="${PLACE}"]`).click();
      await expect(o.getByTestId('viewer-card')).toBeVisible();
      await expect(o.getByTestId('guest-pending-comment')).toHaveCount(0);
      await other.close();
    }

    // Anna opens both: she accepts the place and refuses the comment.
    await a.goto(`${autostart('/s')}#${suggestion.split('#')[1]!}`);
    const item = a.getByTestId('community-guest-Chez Zoé');
    await expect(item).toBeVisible({ timeout: 60_000 });
    await expect(item.getByTestId('community-guest-from')).toContainText('From “Zoé” (no account)');
    // What the visitor said: the category and the coup de cœur, shown and editable.
    await expect(item.getByTestId('community-guest-category')).toHaveText('Category: Bar');
    await expect(item.getByTestId('community-guest-fav-love')).toBeVisible();
    await expect(item.getByTestId('community-guest-link')).toContainText('https://chez-zoe.example/');
    await item.getByTestId('community-guest-edit').click();
    await expect(item.getByTestId('community-guest-edit-tags-Bar')).toHaveAttribute('aria-checked', 'true');
    await expect(item.getByTestId('community-guest-edit-fav-love')).toHaveAttribute('aria-checked', 'true');
    await item.getByTestId('community-guest-accept').click();
    await expect(a.getByTestId('community-guest-notice')).toContainText('Accepted', { timeout: 30_000 });
    await settle(a);
    await a.goto(`${autostart('/s')}#${commentLink.split('#')[1]!}`);
    const c2 = a.getByTestId(`community-guest-${PLACE}`);
    await expect(c2).toBeVisible({ timeout: 60_000 });
    await c2.getByTestId('community-guest-refuse').click();
    await expect(c2).toHaveCount(0, { timeout: 30_000 });
    await settle(a);
    await syncNow(anna);

    // The visitor's page: the place is now a normal pin (not dashed), its comment under the
    // visitor's pseudonym; the refused comment is said once, then gone.
    await s.reload();
    await expect(s.getByTestId('viewer-list-name')).toHaveText(MAP, { timeout: 60_000 });
    await expect(pin('Chez Zoé')).toBeAttached({ timeout: 30_000 });
    await expect(s.locator('[data-pending="1"]')).toHaveCount(0);
    await expect(s.getByTestId('guest-refused')).toContainText('Not accepted');
    // Its category's colour (Bar, like Anna's place) and the heart bubble.
    const zoeColor = (await pin('Chez Zoé').getAttribute('data-colors'))!;
    expect(zoeColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect((await pin(PLACE).getAttribute('data-colors'))!.split(',')).toContain(zoeColor);
    await expect(pin('Chez Zoé')).toHaveAttribute('data-favorite', '1');
    await pin('Chez Zoé').click();
    await expect(s.getByTestId('viewer-card-tags')).toContainText('Bar');
    await expect(s.getByTestId('viewer-card-favs-love')).toContainText('1 coup de cœur');
    await expect(s.getByTestId('viewer-card-review').getByTestId('fav-bubble-love')).toBeVisible();
    await expect(s.getByTestId('viewer-link')).toBeVisible();
    await expect(s.getByTestId('viewer-card-review-author')).toHaveText('Zoé (no account)');
    await expect(s.getByTestId('viewer-card-review-comment')).toHaveText('Tiny bakery, great croissants.');
    await s.getByTestId('viewer-card-close').click();
    await pin(PLACE).click();
    await expect(s.getByTestId('guest-pending-comment')).toHaveCount(0);
    await s.reload();
    await expect(s.getByTestId('viewer-list-name')).toHaveText(MAP, { timeout: 60_000 });
    await expect(pin('Chez Zoé')).toBeAttached({ timeout: 30_000 });
    await expect(s.getByTestId('guest-refused')).toHaveCount(0);
    expect(await s.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('tl-guest:')))).toEqual([]);

    // "Contribute with the app", in the footer's "Get TrianguLair": install, identity, and the
    // recovery kit, explained; then the app's first launch.
    await s.getByTestId('viewer-community-contribute').click();
    await expect(s.getByTestId('viewer-community-step-kit')).toContainText('Without your kit, your contributions will be lost if you change devices.');
    await s.getByTestId('viewer-community-start').click();
    await s.waitForURL(/\/welcome/, { timeout: 30_000 });
    expect(new URL(s.url()).hash).toBe('');
    await ctx.close();
  }

  // Ben opens the link: a tap for the preview, then follows the map.
  await b.goto(`${autostart('/c')}#${link.split('#')[1]!}`);
  await b.getByTestId('community-show-preview').click();
  await expect(b.getByTestId('community-preview-name')).toHaveText(MAP, { timeout: 30_000 });
  // Its place, and the one accepted from a visitor without an account.
  await expect(b.getByTestId('community-preview-meta')).toContainText('2 places');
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
  // Anna's review under her pseudonym; the map itself is not a person (no block of its own).
  await expect(card.getByTestId('card-friend-comment-top').filter({ hasText: `Map “${MAP}”` })).toHaveCount(0);
  await expect(card.getByTestId('card-friends-count')).toHaveText('1 friend');
  const hers = card.getByTestId('card-friend-comment-top').filter({ hasText: 'The cider on the terrace.' });
  await expect(hers.getByTestId('card-friend-comment-label')).toContainText(`Anna · ${MAP}`);
  // On the main map's card, only one line about the map (its tags and history are on its screen).
  await expect(card.getByTestId('card-community-title')).toContainText(MAP);
  await expect(card.getByTestId('card-community-history-toggle')).toHaveCount(0);
  await expect(card.getByTestId('card-friend-rating')).toHaveCount(0);
  // The pin carries the map's mark.
  await b.goto(autostart('/'));
  await expect(b.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await jump(b, 48.8594, 2.3624, 16);
  await expect(b.locator('[data-pin-id][data-community="1"]').first()).toBeAttached({ timeout: 30_000 });

  // Ben asks to contribute: first his recovery kit (mandatory), then the request; Anna adds him.
  await b.goto(autostart(benMapPath));
  await b.getByTestId('community-map-pseudo').fill('Ben');
  await expect(b.getByTestId('community-map-kit')).toContainText('your contributions will be lost if you change devices');
  await expect(b.getByTestId('community-map-join')).toBeDisabled();
  await saveKitQuick(b);
  await b.goto(autostart(benMapPath));
  await expect(b.getByTestId('community-map-kit')).toHaveCount(0);
  await b.getByTestId('community-map-pseudo').fill('Ben');
  await b.getByTestId('community-map-join').click();
  await expect(b.getByTestId('community-map-request')).toBeVisible({ timeout: 60_000 });
  const request = (await b.getByTestId('community-map-request-link-link').textContent())!;
  await a.goto(`${autostart('/c')}#${request.split('#')[1]!}`);
  await expect(a.getByTestId('community-join-accepted')).toBeVisible({ timeout: 60_000 });
  await settle(a);

  // Ben leaves his review on the place, from the map's screen ("Open the map" on its card).
  card = await openCard(b, PLACE);
  await card.getByTestId('card-community-open').click();
  const details = b.getByTestId('community-place-details');
  await expect(details).toBeVisible({ timeout: 30_000 });
  await details.getByTestId('card-community-history-toggle').click();
  await expect(details.getByTestId('card-community-history-entry').first()).toContainText('Anna added it');
  await expect(details.getByTestId('card-community-rating')).toHaveCount(0);
  await details.getByTestId('card-community-comment').fill('Great for breakfast too.');
  await details.getByTestId('card-community-save-review').click();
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

test('community map made like a list (Friends & lists › New list, chosen with its own filters): copied once; "What I contribute" by a filter offers a new matching place, never added by itself', async ({ browser }) => {
  test.setTimeout(300_000);
  const anna = await person(browser, 'Anna');
  const a = anna.page;

  // Friends & lists › My lists › "New list": a selection by hand, chosen with the editor's own
  // filters (the map's Filters panel only filters the map), output a community map.
  await a.goto(autostart('/lists'));
  await a.getByTestId('new-list').click({ timeout: 30_000 });
  await a.getByTestId('list-kind').getByText('Selection by hand', { exact: true }).click();
  const pick = a.getByTestId('list-pick');
  await pick.getByTestId('filter-toggle').click();
  await pick.getByTestId('filter-tag-Bar').click();
  await expect(a.getByTestId('list-pick-add')).toHaveText('Add these 2 places');
  await a.getByTestId('list-pick-add').click();
  await expect(a.getByTestId('list-count')).toHaveText('2 places');
  await a.getByTestId('list-output').getByText('Community map', { exact: true }).click();
  await expect(a.getByTestId('list-output-new')).toHaveAttribute('aria-checked', 'true');
  await a.getByTestId('list-name').fill(MAP);
  await a.getByTestId('list-output-pseudo').fill('Anna');
  await expect(a.getByTestId('list-save')).toHaveText('Create the map with 2 places');
  await a.getByTestId('list-save').click();
  await expect(a.getByTestId('community-map-screen')).toBeVisible({ timeout: 60_000 });
  await expect(a.getByTestId('community-map-meta')).toContainText('2 places', { timeout: 30_000 });
  const mapPath = new URL(a.url()).pathname;
  // My comment went as my review in the map ("Only me" never does); my place shows the link.
  let card = await openCardBySearch(a, 'Le Baron Rouge', 'Baron');
  await expect(card.getByTestId('card-mine-community-also')).toContainText(MAP);
  // My review in the map is mine: my comment shows once, the map is not "1 friend".
  await expect(card.getByTestId('card-my-comment')).toContainText('Oysters on Sunday morning.');
  await expect(card.getByTestId('card-comments')).toContainText('Oysters on Sunday morning.');
  expect(await card.getByTestId('card-comments').innerText()).not.toMatch(/Oysters on Sunday morning\.[\s\S]*Oysters on Sunday morning\./);
  await expect(card.getByTestId('card-friend-comment-top')).toHaveCount(0);
  await expect(card.getByTestId('card-my-comment-in-map')).toHaveCount(0);
  await expect(card.getByTestId('card-friends')).toHaveCount(0);
  await expect(card.getByTestId('card-on-maps')).toContainText(`Map “${MAP}”`);
  // I change my comment: the map keeps my former review, shown discreetly under mine, not as someone else.
  await manageCard(card);
  await card.getByTestId('comment').fill('Oysters on Sunday, natural wines all week.');
  await card.getByTestId('comment').blur();
  await card.getByTestId('card-done').click();
  await expect(card.getByTestId('card-my-comment')).toContainText('Oysters on Sunday, natural wines all week.');
  await expect(card.getByTestId('card-my-comment-in-map')).toHaveText(`In the map “${MAP}”: Oysters on Sunday morning.`);
  await expect(card.getByTestId('card-friend-comment-top')).toHaveCount(0);
  await expect(card.getByTestId('card-friends')).toHaveCount(0);
  // No systematic "Add to a community map…" on cards any more.
  await expect(card.getByTestId('card-mine-community-add')).toHaveCount(0);

  // "What I contribute": made from a selection, it starts "Selected by hand". I switch to "My places
  // matching a filter" and set it (Bar): nothing is copied, nothing new to offer (both are in).
  await a.goto(autostart(mapPath));
  const contrib = a.getByTestId('community-contribution');
  await expect(contrib).toContainText('What I contribute');
  const mode = a.getByTestId('community-contrib-mode');
  await expect(mode.getByRole('radio', { name: 'Selected by hand' })).toHaveAttribute('aria-checked', 'true');
  await expect(a.getByTestId('community-add-places-open')).toBeVisible();
  await mode.getByText('My places matching a filter', { exact: true }).click();
  await expect(a.getByTestId('contrib-filter-hint')).toBeVisible({ timeout: 30_000 });
  await expect(a.getByTestId('list-output')).toHaveCount(0);
  await expect(a.getByTestId('list-kind')).toHaveCount(0);
  await a.getByTestId('list-tag-Bar').click();
  await expect(a.getByTestId('list-count')).toHaveText('2 places');
  await expect(a.getByTestId('list-save')).toHaveText('Save the filter');
  await a.getByTestId('list-save').click();
  await expect(a.getByTestId('community-map-screen')).toBeVisible({ timeout: 30_000 });
  await expect(a.getByTestId('community-map-meta')).toContainText('2 places');
  await expect(mode.getByRole('radio', { name: 'My places matching a filter' })).toHaveAttribute('aria-checked', 'true');
  await expect(a.getByTestId('community-contrib-matching')).toHaveText('2 of your places match the filter.');
  await expect(a.getByTestId('community-delta-none')).toBeVisible();
  // Saved in the browser before leaving the page (the save is debounced).
  await settle(a);

  // A place of mine becomes a bar (Settings › Advanced › "Edit several places"): the map offers it
  // (1), with a preview, and adds it only when asked.
  await a.goto(autostart('/settings/advanced'));
  await a.getByTestId('settings-bulk-edit').click({ timeout: 30_000 });
  await a.getByTestId('selection-screen').getByTestId('filter-text').fill('Orsay');
  await expect(a.getByTestId('selection-count')).toHaveText('1 place shown');
  await a.getByTestId('bulk-tag').click();
  await a.getByTestId('bulk-tag-Bar').click();
  await expect(a.getByTestId('bulk-notice')).toHaveText('“Bar” added to 1 place.');
  await settle(a);
  await a.goto(autostart(mapPath));
  const delta = a.getByTestId('community-delta');
  await expect(delta).toContainText('1 of your places matches and is not in the map yet:', { timeout: 30_000 });
  await expect(a.getByTestId('community-delta-preview')).toContainText('Musée d’Orsay');
  await expect(a.getByTestId('community-map-meta')).toContainText('2 places');
  await expect(a.getByTestId('community-delta-add')).toHaveText('Add this place');
  await a.getByTestId('community-delta-add').click();
  await expect(a.getByTestId('community-delta-notice')).toContainText('Added: 1');
  await expect(a.getByTestId('community-map-meta')).toContainText('3 places', { timeout: 30_000 });
  await expect(a.getByTestId('community-delta-none')).toBeVisible();
  card = await openCardBySearch(a, 'Musée d’Orsay', 'Orsay');
  await expect(card.getByTestId('card-mine-community-also')).toContainText(MAP);

  expect(anna.errors).toEqual([]);
  await anna.ctx.close();
});

test('community map deleted by its creator: gone for a follower, with a What\'s new item, and on its public page', async ({ browser }) => {
  test.setTimeout(240_000);
  const DOOMED = 'Doomed tables';
  const anna = await person(browser, 'Anna');
  const ben = await person(browser, 'Ben');
  const a = anna.page;
  const b = ben.page;
  await a.goto(autostart('/community'));
  await a.getByTestId('community-new-name').fill(DOOMED);
  await a.getByTestId('community-new-pseudo').fill('Anna');
  await a.getByTestId('community-create').click();
  await expect(a.getByTestId('community-map-qr')).toBeVisible({ timeout: 60_000 });
  const link = (await a.getByTestId('community-map-link-link').textContent())!;
  const mapPath = new URL(a.url()).pathname;

  await b.goto(`${autostart('/c')}#${link.split('#')[1]!}`);
  await b.getByTestId('community-show-preview').click();
  await expect(b.getByTestId('community-preview-name')).toHaveText(DOOMED, { timeout: 30_000 });
  await b.getByTestId('community-subscribe').click();
  await expect(b.getByTestId('community-map-meta')).toContainText('You follow it', { timeout: 30_000 });
  // Only the creator can delete it.
  await expect(b.getByTestId('community-map-delete')).toHaveCount(0);

  // Anna deletes it: one dialog, the map's name typed.
  await a.goto(autostart(mapPath));
  await a.getByTestId('community-map-delete').click();
  const ask = a.getByTestId('community-map-delete-ask');
  await expect(ask).toContainText(`Delete the map “${DOOMED}”? It will disappear for everyone. Places that people copied into their own places stay theirs.`);
  await expect(a.getByTestId('community-map-delete-confirm')).toBeDisabled();
  await a.getByTestId('community-map-delete-name').fill(DOOMED);
  await a.getByTestId('community-map-delete-confirm').click();
  await a.waitForURL(/\/community$/, { timeout: 60_000 });
  await a.goto(autostart('/lists'));
  await expect(a.getByTestId(`community-row-${DOOMED}`)).toHaveCount(0);
  await syncNow(anna);

  // Ben's next sync: the map leaves his app, What's new says so.
  await syncNow(ben);
  await b.goto(autostart('/lists'));
  await expect(b.getByTestId(`community-row-${DOOMED}`)).toHaveCount(0, { timeout: 30_000 });
  await b.goto(autostart('/whatsnew'));
  await expect(b.getByTestId('whatsnew-item-mapDeleted')).toContainText(`The map “${DOOMED}” was deleted by its creator`, { timeout: 30_000 });

  // Its public page: deleted, nothing to suggest.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: 'Europe/Paris' });
  const s = await ctx.newPage();
  await preparePage(s);
  await s.route(`${FRIENDS}/**`, async (route) => {
    const r = await route.fetch({ url: route.request().url().replace(FRIENDS, dav!.url), headers: {} });
    await route.fulfill({ response: r });
  });
  await s.goto(`/v#c.${link.split('#')[1]!}`);
  await expect(s.getByTestId('viewer-community-deleted')).toHaveText('This map has been deleted.', { timeout: 60_000 });
  await expect(s.getByTestId('viewer-map')).toHaveCount(0);
  await expect(s.getByTestId('guest-add-here')).toHaveCount(0);
  await ctx.close();
  expect(anna.errors).toEqual([]);
  expect(ben.errors).toEqual([]);
  await anna.ctx.close();
  await ben.ctx.close();
});

test('adding a place to my places and a community map at once, offered only inside the zone I contribute', async ({ browser }) => {
  test.setTimeout(300_000);
  const anna = await person(browser, 'Anna');
  const a = anna.page;

  await a.goto(autostart('/community'));
  await a.getByTestId('community-new-name').fill(MAP);
  await a.getByTestId('community-new-pseudo').fill('Anna');
  await a.getByTestId('community-create').click();
  await expect(a.getByTestId('community-map-screen')).toBeVisible({ timeout: 60_000 });
  const mapPath = new URL(a.url()).pathname;
  // "What I contribute": my places in the Archives quarter.
  await a.getByTestId('community-contrib-mode').getByText('My places matching a filter', { exact: true }).click();
  await expect(a.getByTestId('contrib-filter-hint')).toBeVisible({ timeout: 30_000 });
  await a.getByTestId('list-zone-search').fill('Archives');
  await a.getByTestId('list-zone-go').click();
  await a.getByTestId('list-zone-result-Archives').click();
  await expect(a.getByTestId('list-zone-Archives')).toBeVisible();
  await a.getByTestId('list-save').click();
  await expect(a.getByTestId('community-map-screen')).toBeVisible({ timeout: 30_000 });
  await settle(a);

  // A place inside the quarter: my places and the map, both checked; saved in one go.
  await a.goto(autostart('/'));
  await expect(a.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await jump(a, 48.8594, 2.3624, 16);
  await a.getByTestId('open-add').click();
  await a.getByTestId('add-place').click();
  await a.getByTestId(`candidate-${PLACE}`).click();
  await expect(a.getByTestId('add-where-mine')).toHaveAttribute('aria-checked', 'true');
  await expect(a.getByTestId(`add-where-${MAP}`)).toHaveAttribute('aria-checked', 'true');
  // Both: my own fields stay (sharing).
  await expect(a.getByTestId('add-form').getByTestId('sharing')).toHaveCount(1);
  await a.getByTestId('add-form').getByTestId('comment').fill('Cider on the terrace.');
  if (await a.getByTestId('add-form').getByTestId('tag-selected-Bar').count() === 0) await a.getByTestId('add-form').getByTestId('tag-option-Bar').click();
  await a.getByTestId('save-place').click();
  await expect(a).not.toHaveURL(/\/add/);
  await settle(a);
  // My place, with "Also in the map": the contribution is linked, shown once.
  const card = await openCard(a, PLACE);
  await expect(card.getByTestId('card-my-comment')).toContainText('Cider on the terrace.');
  await expect(card.getByTestId('card-mine-community-also')).toContainText(MAP);
  await expect(card.getByTestId('card-friends')).toHaveCount(0);
  await a.goto(autostart(mapPath));
  await expect(a.getByTestId('community-map-meta')).toContainText('1 place', { timeout: 30_000 });

  // A point outside the quarter: the map is not offered.
  await a.goto(autostart('/'));
  await expect(a.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await jump(a, 48.8606, 2.3376, 16);
  await a.getByTestId('open-add').click();
  await a.getByTestId('add-place').click();
  await a.getByTestId('drop-point').click();
  await a.getByTestId('manual-name').fill('Bench by the river');
  await expect(a.getByTestId('add-where-mine')).toHaveAttribute('aria-checked', 'true');
  await expect(a.getByTestId(`add-where-${MAP}`)).toHaveCount(0);
  await expect(a.getByTestId('add-where-not-proposed')).toContainText(MAP);

  expect(anna.errors).toEqual([]);
  await anna.ctx.close();
});
