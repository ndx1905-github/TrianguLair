/**
 * What's new follows my account (spec "Settings that follow the account"), end to end, against the
 * real Apache WebDAV server of packages/storage/scripts/real-servers.sh (as root; 127.0.0.1:8081).
 * Skipped when it is not running. Same setup as devices.spec.ts.
 *
 * Anna and Ben are friends; Ben shares a place. Anna has two devices (the second added by link +
 * 6-word code): both show the bell for Ben's news (grouped on one, « Ben shares N places with you »,
 * one by one on the other: the same news all the same). Anna reads What's new on the first device (and
 * ignores what waits there); after a sync of each, the second device's bell is gone and the news
 * has no "new" dot there: read and ignored are marks in her document, not this device's state.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { autostart, expect, findMine, jump, preparePage, test } from './helpers';

const DAV = 'http://127.0.0.1:8081';
const AUTH = 'Basic ' + Buffer.from('alice:s3cret').toString('base64');
const FRIENDS = 'https://friends.triangulair.test';
const SHARED = 'Le Comptoir des Archives';

let proxy: http.Server | null = null;
let proxyUrl = '';

async function davUp(): Promise<boolean> {
  try {
    const r = await fetch(`${DAV}/dav/`, { method: 'PROPFIND', headers: { authorization: AUTH, depth: '0' } });
    return r.status === 207;
  } catch {
    return false;
  }
}

test.beforeAll(async () => {
  if (!(await davUp())) return;
  proxy = http.createServer((req, res) => {
    const cors = {
      'access-control-allow-origin': req.headers.origin ?? '*',
      'access-control-allow-methods': 'GET, HEAD, PUT, DELETE, PROPFIND, MKCOL, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type, Depth, If-Match, If-None-Match',
      'access-control-expose-headers': 'ETag, OC-ETag, Content-Length',
      vary: 'Origin',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    const up = http.request({ host: '127.0.0.1', port: 8081, path: req.url, method: req.method, headers: { ...req.headers, host: '127.0.0.1:8081' } }, (r) => {
      const location = typeof r.headers.location === 'string' ? r.headers.location.replace(DAV, proxyUrl) : undefined;
      res.writeHead(r.statusCode ?? 502, { ...r.headers, ...cors, ...(location && { location }) });
      r.pipe(res);
    });
    up.on('error', () => {
      res.writeHead(502, cors);
      res.end();
    });
    req.pipe(up);
  });
  await new Promise<void>((resolve) => proxy!.listen(0, '127.0.0.1', resolve));
  proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => (proxy ? proxy.close(() => resolve()) : resolve()));
});

const folder = (who: string) => `e2e-sds-${who}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

interface Person {
  ctx: BrowserContext;
  page: Page;
  dir: string;
  location: string;
  errors: string[];
}

async function context(browser: Browser, opts: { viewport?: { width: number; height: number }; locale?: string; dark?: boolean } = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? { width: 390, height: 844 }, locale: opts.locale ?? 'en-US', timezoneId: 'Europe/Paris', ...(opts.dark && { colorScheme: 'dark' as const }) });
  const page = await ctx.newPage();
  const errors = await preparePage(page, opts.dark);
  await page.route(`${FRIENDS}/**`, async (route) => {
    const url = route.request().url().replace(FRIENDS, DAV);
    const r = await route.fetch({ url, headers: {} });
    await route.fulfill({ response: r, headers: { ...r.headers(), 'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag' } });
  });
  return { ctx, page, errors };
}

async function person(browser: Browser, name: string, opts: { viewport?: { width: number; height: number }; lang?: string } = {}): Promise<Person> {
  const { ctx, page, errors } = await context(browser, opts);
  const dir = folder(name.toLowerCase());
  const lang = opts.lang ? `&lang=${opts.lang}` : '';
  await page.goto(autostart(`/storage?name=${name}${lang}`));
  await page.getByTestId('storage-connect').click();
  await page.getByTestId('choice-webdav').click();
  await page.getByTestId('field-davUrl').fill(`${proxyUrl}/dav/${dir}/`);
  await page.getByTestId('field-davUser').fill('alice');
  await page.getByTestId('field-davPassword').fill('s3cret');
  await page.getByTestId('field-readUrl').fill(`${FRIENDS}/pub/${dir}/`);
  await page.getByTestId('setup-test').click();
  await expect(page.getByTestId('test-summary')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('master-go').click();
  await expect(page.getByTestId('storage-connected-banner')).toBeVisible();
  const p = { ctx, page, dir, location: `${FRIENDS}/pub/${dir}/`, errors };
  await sync(p, lang);
  return p;
}

async function syncNow(page: Page): Promise<void> {
  const now = page.getByTestId('sync-now');
  await expect(now).toBeVisible({ timeout: 30_000 });
  await expect(now).toBeEnabled({ timeout: 60_000 });
  await now.click();
  await expect(now).toBeEnabled({ timeout: 60_000 });
}

/** The web build saves its database file 400 ms after a write: wait before reloading the page. */
const settle = (page: Page) => page.waitForTimeout(1200);

async function sync(p: { page: Page }, lang = ''): Promise<void> {
  await p.page.goto(autostart(`/sync${lang ? `?${lang.slice(1)}` : ''}`));
  await syncNow(p.page);
  if (!lang) await expect(p.page.getByTestId('sync-state')).toHaveText('Up to date', { timeout: 30_000 });
  await settle(p.page);
}

async function invite(page: Page, forWhom: string): Promise<string> {
  await page.goto(autostart('/invite'));
  await expect(page.getByTestId('invite-ready')).toBeVisible({ timeout: 60_000 });
  await settle(page);
  return (await page.getByTestId('invite-link').textContent())!;
}

async function answer(page: Page, link: string, inviter: string): Promise<string> {
  await page.goto(`${autostart('/i')}#${link.split('#')[1]!}`);
  await expect(page.getByTestId('received-verified')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('received-answer').click();
  await expect(page.getByTestId('received-answered')).toBeVisible({ timeout: 60_000 });
  await settle(page);
  return (await page.getByTestId('received-return-link').textContent())!;
}

async function accept(page: Page, returnLink: string): Promise<void> {
  // Opening the answer shows the friend request; Accept: everything shared with friends, both ways.
  await page.goto(autostart('/open'));
  await page.getByTestId('open-input').fill(returnLink);
  await page.getByTestId('open-open').click();
  // From afar it is a friend request: one tap on Accept.
  await page.getByTestId('answers-request-accept').click();
  await expect(page.getByTestId('answers-added')).toBeVisible({ timeout: 60_000 });
  await settle(page);
}

async function addPlace(page: Page, name: string, opts: { private?: boolean } = {}): Promise<void> {
  await page.goto(autostart('/'));
  await expect(page.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await jump(page, 48.8594, 2.3624, 16);
  await page.getByTestId('open-add').click();
  await page.getByTestId('add-place').click();
  await page.getByTestId(`candidate-${name}`).click();
  const form = page.getByTestId('add-form');
  await expect(form).toBeVisible();
  if (opts.private) await form.getByTestId('sharing').getByRole('radio', { name: 'Private' }).click();
  await page.getByTestId('save-place').click();
  await expect(page.getByTestId('place-card')).toBeVisible();
  await page.getByTestId('card-close').click();
  await settle(page);
}

/** Whether my places show a place (the map's search, by name). */
async function listed(page: Page, name: string): Promise<void> {
  await expect(await findMine(page, name)).toBeVisible({ timeout: 30_000 });
}


test("What's new read on one of my devices: the bell clears on the other after a sync", async ({ browser }) => {
  test.skip(!proxy, 'Apache WebDAV of packages/storage/scripts/real-servers.sh is not running');
  test.setTimeout(600_000);
  const anna = await person(browser, 'Anna');
  const ben = await person(browser, 'Ben');
  const a = anna.page;
  const link = await invite(a, 'Ben');
  const back = await answer(ben.page, link, 'Anna');
  await accept(a, back);
  // Ben's news: the places he shares with friends (« Ben shares N places with you »), one more among them.
  await addPlace(ben.page, SHARED);
  await sync(ben);
  await sync(anna);

  // Anna's second device: link + code, approved on the first.
  await a.goto(autostart('/devices/add'));
  await expect(a.getByTestId('add-qr-input')).toBeVisible({ timeout: 30_000 });
  await a.getByTestId('add-way-link').click();
  await a.getByTestId('add-link-start').click();
  await expect(a.getByTestId('add-link-link')).toBeVisible({ timeout: 60_000 });
  const deviceLink = (await a.getByTestId('add-link-link').textContent())!;
  const code = (await a.getByTestId('add-code-text').textContent())!;
  const tablet = await context(browser);
  const t2 = tablet.page;
  await t2.goto('/welcome/invitation');
  await t2.getByTestId('welcome-invite-input').fill(deviceLink);
  await t2.getByTestId('welcome-invite-open').click();
  await expect(t2.getByTestId('device-link-form')).toBeVisible({ timeout: 30_000 });
  await t2.getByTestId('device-code').fill(code);
  await t2.getByTestId('device-link-open').click();
  await expect(t2.getByTestId('device-digits')).toBeVisible({ timeout: 60_000 });
  const requestLink = (await t2.getByTestId('device-request-link').textContent())!;
  // The request link comes back in another tab of the first device; its "Add a device" screen waits for it.
  const other = await anna.ctx.newPage();
  await other.goto(autostart('/contacts'));
  await other.getByTestId('contacts-open-link').click();
  await other.getByTestId('open-input').fill(requestLink);
  await other.getByTestId('open-open').click();
  await expect(other.getByTestId('open-notice-device-request-sent')).toBeVisible({ timeout: 30_000 });
  await other.close();
  await expect(a.getByTestId('add-confirm')).toBeVisible({ timeout: 30_000 });
  await a.getByTestId('master-go').click();
  await expect(a.getByTestId('add-done')).toBeVisible({ timeout: 60_000 });
  await expect(t2.getByTestId('filter-toggle').filter({ visible: true })).toBeVisible({ timeout: 60_000 });
  await settle(t2);
  await sync({ page: t2 });
  await listed(t2, SHARED);

  // Both devices have Ben's news unread: the bell with a count.
  for (const p of [a, t2]) {
    await p.goto(autostart('/'));
    await expect(p.getByTestId('whatsnew-badge').filter({ visible: true })).toHaveText(/^[1-9]/, { timeout: 60_000 });
  }

  // First device: What's new opened (Ben's news read), anything waiting ignored, then left.
  await a.getByTestId('whatsnew-bell').filter({ visible: true }).click();
  await expect(a.getByTestId('whatsnew')).toBeVisible();
  await expect(a.getByTestId(/^whatsnew-item-(followed|added|places)$/).first()).toBeVisible({ timeout: 30_000 });
  const ignore = a.getByTestId('whatsnew-ignore');
  while ((await ignore.count()) > 0) {
    const before = await ignore.count();
    await ignore.first().click();
    await expect(ignore).toHaveCount(before - 1);
  }
  await a.getByTestId('back').click();
  await expect(a.getByTestId('filter-bar')).toBeVisible();
  await expect(a.getByTestId('whatsnew-bell')).toHaveCount(0);
  await settle(a);
  await sync(anna);

  // Second device, after its sync: no bell, and Ben's news without its "new" dot.
  await sync({ page: t2 });
  await t2.goto(autostart('/'));
  await expect(t2.getByTestId('filter-bar')).toBeVisible({ timeout: 30_000 });
  await expect(t2.getByTestId('whatsnew-bell')).toHaveCount(0, { timeout: 30_000 });
  await t2.goto(autostart('/whatsnew'));
  await expect(t2.getByTestId(/^whatsnew-item-(followed|added|places)$/).first()).toBeVisible({ timeout: 30_000 });
  await expect(t2.getByTestId('whatsnew-todo')).toHaveCount(0);
  await expect(t2.getByTestId('whatsnew-unseen')).toHaveCount(0);
  for (const p of [anna, ben]) expect(p.errors).toEqual([]);
  expect(tablet.errors).toEqual([]);
});
