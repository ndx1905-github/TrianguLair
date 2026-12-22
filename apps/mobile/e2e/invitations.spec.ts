/**
 * "Add a friend" (spec "Adding a friend", T-208, T-209) between browser contexts that exchange
 * links and QR code values through the page, on the fixture-mode web export: the remote link (one
 * tap to accept, accepted automatically when the answer is opened), face to face (a scanned code
 * is simulated by pasting the QR code's value in the scanner's field), a forwarded link (several
 * answers), the one-screen first launch from a link, statuses in plain words.
 *
 * - The pure UI part (no storage) always runs.
 * - The exchanges need a storage that publishes the inviter's index: Apache mod_dav on
 *   127.0.0.1:8081 (packages/storage/scripts/real-servers.sh), reached through a CORS proxy, with
 *   friends' read address `https://friends.triangulair.test/pub/…` answered from Apache's anonymous
 *   `/pub` (same setup as storage.spec.ts). Skipped when Apache is not running.
 *
 * `E2E_SHOTS=1` also writes the screenshots of docs/ (phone, tablet, dark, French).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { autostart, preparePage } from './helpers';

const DAV = 'http://127.0.0.1:8081';
const AUTH = 'Basic ' + Buffer.from('alice:s3cret').toString('base64');
const FRIENDS = 'https://friends.triangulair.test';
const SHOTS = !!process.env['E2E_SHOTS'];
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `docs/${name}.png`, fullPage: true });
};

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
      // Apache's redirects (a folder without its trailing slash) name itself: keep them on the proxy,
      // or the browser leaves it and fails on CORS.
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

const folder = () => `e2e-inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

interface Person {
  ctx: BrowserContext;
  page: Page;
  errors: string[];
}

/** A new browser context (its own IndexedDB: another person), offline map, friends' address routed. */
async function person(browser: Browser, opts: { dark?: boolean; viewport?: { width: number; height: number }; locale?: string } = {}): Promise<Person> {
  const ctx = await browser.newContext({
    viewport: opts.viewport ?? { width: 390, height: 844 },
    locale: opts.locale ?? 'en-US',
    timezoneId: 'Europe/Paris',
    colorScheme: opts.dark ? 'dark' : 'light',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await ctx.newPage();
  const errors = await preparePage(page, !!opts.dark);
  await page.route(`${FRIENDS}/**`, async (route) => {
    const url = route.request().url().replace(FRIENDS, DAV);
    const r = await route.fetch({ url, headers: {} });
    await route.fulfill({ response: r, headers: { ...r.headers(), 'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag' } });
  });
  return { ctx, page, errors };
}

/** A person without a storage: identity made (fixture autostart), contacts open. */
async function start(page: Page, name: string): Promise<void> {
  await page.goto(autostart(`/contacts?name=${encodeURIComponent(name)}`));
  await expect(page.getByTestId('contacts-screen')).toBeVisible({ timeout: 30_000 });
}

async function done(...people: Person[]): Promise<void> {
  for (const p of people) {
    expect(p.errors, 'uncaught errors in the page').toEqual([]);
    await p.ctx.close();
  }
}

/** Connects a WebDAV storage in `dir` (Apache through the CORS proxy), as storage.spec.ts does. */
async function connect(page: Page, name: string, dir: string): Promise<void> {
  await page.goto(autostart(`/storage?name=${name}`));
  await page.getByTestId('storage-connect').click();
  await page.getByTestId('choice-webdav').click();
  await page.getByTestId('field-davUrl').fill(`${proxyUrl}/dav/${dir}/`);
  await page.getByTestId('field-davUser').fill('alice');
  await page.getByTestId('field-davPassword').fill('s3cret');
  await page.getByTestId('field-readUrl').fill(`${FRIENDS}/pub/${dir}/`);
  await page.getByTestId('setup-test').click();
  await expect(page.getByTestId('test-summary')).toBeVisible({ timeout: 30_000 });
  for (const step of ['reach', 'write', 'publicRead']) await expect(page.getByTestId(`step-${step}-ok`)).toBeVisible();
  await page.getByTestId('master-go').click();
  await expect(page.getByTestId('storage-connected-banner')).toBeVisible();
}

/** "Add a friend" on the inviter's page: the QR code IS the link. Returns the link (with the name hint). */
async function invite(page: Page): Promise<string> {
  await page.goto('/invite');
  await expect(page.getByTestId('invite-ready')).toBeVisible({ timeout: 30_000 });
  const link = (await page.getByTestId('invite-link').textContent())!;
  expect(link).toMatch(/^https?:\/\/[^/#]+(?:\/[^#]*)?\/i#[A-Za-z0-9_-]+(?:~[A-Za-z0-9%._!*'()-]+)?$/);
  expect(link.length).toBeLessThanOrEqual(200);
  expect(await page.getByTestId('invite-qr').getAttribute('data-qr-value')).toBe(link);
  // The QR code stays small (version ≤ 10).
  expect(Number(await page.getByTestId('invite-qr').getAttribute('data-qr-version'))).toBeLessThanOrEqual(10);
  return link;
}

/** The invitee pastes the link (fallback field) and taps "Accept"; returns their answer. */
async function answer(page: Page, link: string): Promise<string> {
  await page.goto('/invite/received');
  await page.getByTestId('received-input').fill(`Hi! ${link}`);
  await page.getByTestId('received-open').click();
  await expect(page.getByTestId('received-verified')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('received-answer').click();
  // With a storage, answering publishes my index first (the inviter checks it): slower under load.
  await expect(page.getByTestId('received-answered')).toBeVisible({ timeout: 60_000 });
  return (await page.getByTestId('received-return-link').textContent())!;
}

/** Writes the web app's debounced database now (before a full page load). */
async function flush(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __tlFlush?: () => Promise<void> }).__tlFlush?.());
}

/** The inviter opens an answer (as a tap on the link in a message would: a full page load). */
async function openAnswer(page: Page, returnLink: string): Promise<void> {
  await flush(page);
  await page.goto(`/r#${returnLink.split('#')[1]!}`);
  await expect(page.getByTestId('answers-screen')).toBeVisible({ timeout: 60_000 });
}

test.describe('without a storage', () => {
  test('"Add a friend" asks for a storage; the paste fallback explains text without a link and opens other kinds', async ({ browser }) => {
    const a = await person(browser);
    const { page } = a;
    await page.goto(autostart('/invite'));
    await expect(page.getByTestId('storage-needed')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('invite-qr')).toHaveCount(0);
    // Scanning their code still works without a storage (they invite me).
    await expect(page.getByTestId('invite-scan')).toBeVisible();
    await shot(page, 'phone-invite-storage-needed');

    await page.goto('/invite/received');
    await page.getByTestId('received-input').fill('hello');
    await page.getByTestId('received-open').click();
    await expect(page.getByTestId('received-problem')).toContainText('No TrianguLair link found');
    await page.getByTestId('received-input').fill('https://example.org/i#SQU');
    await page.getByTestId('received-open').click();
    await expect(page.getByTestId('received-problem')).toContainText('not a complete');
    await expect(page.getByTestId('received-problem')).toContainText('Ask for a new link');

    // Friends: one "Add a friend"; no face-to-face or "I received a link" entries any more; pasting stays in the menu.
    await page.goto('/contacts');
    await expect(page.getByTestId('contacts-empty')).toBeVisible();
    await expect(page.getByTestId('contacts-invite')).toHaveText('Add a friend');
    await expect(page.getByTestId('contacts-face')).toHaveCount(0);
    await page.getByTestId('contacts-open-link').click();
    await expect(page.getByTestId('open-screen')).toBeVisible();
    await page.getByTestId('open-input').fill('Hi! https://example.org/i#SQU');
    await page.getByTestId('open-open').click();
    await expect(page.getByTestId('received-screen')).toBeVisible();
    await expect(page.getByTestId('received-problem')).toContainText('not a complete');

    await page.goto('/settings/sharing');
    await page.getByTestId('settings-contacts').click();
    await expect(page.getByTestId('contacts-screen')).toBeVisible();
    await done(a);
  });

  test('first launch: "I received a link" refuses a broken invitation', async ({ browser }) => {
    const a = await person(browser);
    await a.page.goto('/welcome/invitation');
    await a.page.getByTestId('welcome-invite-input').fill('https://example.org/i#SQU');
    await a.page.getByTestId('welcome-invite-open').click();
    await expect(a.page.getByTestId('welcome-invite-problem')).toBeVisible();
    await expect(a.page.getByTestId('invite-continue')).toHaveCount(0);
    await done(a);
  });
});

test.describe('between people', () => {
  test.beforeEach(() => {
    test.skip(!proxy, 'Apache WebDAV on 127.0.0.1:8081 is not running (packages/storage/scripts/real-servers.sh)');
  });

  test('remote link: one tap to accept, accepted when the answer is opened, statuses in plain words, verify in the details, then remove', async ({ browser }) => {
    test.setTimeout(180_000);
    const alice = await person(browser);
    const bob = await person(browser);
    await connect(alice.page, 'Alice', folder());
    const link = await invite(alice.page);
    expect(link.endsWith('~Alice')).toBe(true);
    await expect(alice.page.getByTestId('invite-what')).toContainText('“Only me” photos are never shared');
    await shot(alice.page, 'phone-invite-link');
    // Sending it (here: copying) makes it "Invitation sent — waiting" in Friends.
    await alice.page.getByTestId('invite-copy').click();
    await expect(alice.page.getByTestId('invite-copied')).toBeVisible();
    await alice.page.getByTestId('invite-contacts').click();
    await expect(alice.page.locator('[data-testid^="invitation-"][data-testid$="-phase"]').filter({ visible: true })).toContainText('Invitation sent — waiting');

    // Bob taps the link: "Alice invites you to see their places", one button.
    await bob.page.goto(`${autostart('/i?name=Bob')}#${link.split('#')[1]!}`);
    await expect(bob.page.getByTestId('received-verified')).toBeVisible({ timeout: 30_000 });
    await expect(bob.page.getByTestId('received-title')).toHaveText('Alice invites you to see their places');
    await expect(bob.page.getByTestId('received-what')).toContainText('You will see their places, they will see yours');
    await expect(bob.page.locator('[role="switch"], [role="checkbox"]')).toHaveCount(0);
    await shot(bob.page, 'phone-received-verified');
    await bob.page.getByTestId('received-answer').click();
    await expect(bob.page.getByTestId('received-answered')).toContainText('Done: you see Alice’s places', { timeout: 30_000 });
    await expect(bob.page.getByTestId('received-answered')).toContainText('Last step');
    const returnLink = (await bob.page.getByTestId('received-return-link').textContent())!;
    expect(returnLink.endsWith('~Bob')).toBe(true);
    await shot(bob.page, 'phone-received-answered');
    await bob.page.goto('/contacts');
    await expect(bob.page.locator('[data-testid^="contact-"][data-testid$="-status"]')).toHaveText('You see their places — they don’t see yours');

    // Alice opens his answer: a friend request, "Bob wants to be your friend", until she answers it
    // (here too on the map, after a reload); one tap on Accept.
    await openAnswer(alice.page, returnLink);
    await expect(alice.page.getByTestId('answers-request-text')).toHaveText('Bob wants to be your friend', { timeout: 30_000 });
    await alice.page.goto(autostart('/'));
    await expect(alice.page.getByTestId('friend-request-text')).toHaveText('Bob wants to be your friend', { timeout: 30_000 });
    await shot(alice.page, 'phone-friend-request-banner');
    await alice.page.getByTestId('friend-request-accept').click();
    await expect(alice.page.getByTestId('friend-request')).toHaveCount(0, { timeout: 30_000 });
    await openAnswer(alice.page, returnLink);
    await expect(alice.page.getByTestId('answers-friends')).toHaveText('Bob accepted — you are friends', { timeout: 30_000 });
    await expect(alice.page.getByTestId('answers-added')).toContainText('They have no storage yet');
    await shot(alice.page, 'phone-answers-accepted');
    await alice.page.goto('/contacts');
    await expect(alice.page.getByTestId('notice-accepted')).toContainText('Bob accepted — see their places');
    await expect(alice.page.locator('[data-testid^="contact-"][data-testid$="-status"]')).toHaveText('They see your places — they share nothing yet (no storage)');
    await expect(alice.page.locator('[data-testid^="invitation-"]')).toHaveCount(0);
    await alice.page.getByTestId('notice-accepted-see').click();
    await expect(alice.page.getByTestId('contact-screen')).toBeVisible();
    await expect(alice.page.getByTestId('contact-uncheckable')).toBeVisible();

    // Verifying is optional, in the details: compare the safety code by QR.
    await bob.page.locator('[data-testid^="contact-"]').filter({ hasText: 'Alice' }).first().click();
    await bob.page.getByTestId('contact-verify').click();
    await bob.page.getByTestId('contact-show-qr').click();
    const bobQr = (await bob.page.getByTestId('contact-qr').getAttribute('data-qr-value'))!;
    await alice.page.getByTestId('contact-verify').click();
    await alice.page.getByTestId('contact-show-qr').click();
    await alice.page.getByTestId('contact-safety-input').fill('tlsafe1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    await alice.page.getByTestId('contact-safety-open').click();
    await expect(alice.page.getByTestId('contact-mismatch')).toBeVisible();
    await alice.page.getByTestId('contact-safety-input').fill(bobQr);
    await alice.page.getByTestId('contact-safety-open').click();
    await expect(alice.page.getByTestId('contact-match')).toBeVisible();
    await expect(alice.page.getByTestId('contact-badge')).toContainText('Verified');
    await expect(bob.page.getByTestId('contact-badge')).toContainText('Not verified');

    // Limiting what he sees is an advanced option of the details; then removal.
    await alice.page.getByTestId('contact-advanced').click();
    await alice.page.getByTestId('contact-scope-kind').getByRole('radio', { name: 'Nothing' }).click();
    await expect(alice.page.getByTestId('contact-share')).toHaveAttribute('aria-checked', 'false', { timeout: 30_000 });
    await expect(alice.page.getByTestId('contact-saved')).toBeVisible({ timeout: 30_000 });
    await alice.page.getByTestId('contact-remove').click();
    await alice.page.getByTestId('contact-remove-go').click();
    await expect(alice.page.getByTestId('contacts-empty').filter({ visible: true })).toBeVisible({ timeout: 30_000 });
    await done(alice, bob);
  });

  test('face to face: Bob scans Alice’s code, Alice scans his answer: friends both ways, verified, nothing to choose', async ({ browser }) => {
    test.setTimeout(240_000);
    const alice = await person(browser);
    const bob = await person(browser);
    await connect(alice.page, 'Alice', folder());
    await connect(bob.page, 'Bob', folder());
    const shown = await invite(alice.page);

    // Bob: Friends › Add a friend › "They show you their code? Scan".
    await bob.page.goto('/contacts');
    await bob.page.getByTestId('contacts-invite').click();
    await bob.page.getByTestId('invite-scan').click();
    await expect(bob.page.getByTestId('face-scanner-start')).toBeVisible();
    await bob.page.getByTestId('face-paste-input').fill(shown);
    await bob.page.getByTestId('face-paste-open').click();
    await expect(bob.page.getByTestId('received-title')).toHaveText('Alice invites you to see their places', { timeout: 30_000 });
    await expect(bob.page.getByTestId('received-badge')).toContainText('Verified');
    await bob.page.getByTestId('received-answer').click();
    // Side by side: his answer is shown as a QR code first.
    await expect(bob.page.getByTestId('received-qr')).toBeVisible({ timeout: 60_000 });
    await expect(bob.page.getByTestId('received-answered')).toContainText('Next to Alice? Show them this code');
    const back = (await bob.page.getByTestId('received-qr').getAttribute('data-qr-value'))!;
    await shot(bob.page, 'phone-face-answer');

    // Alice, still on "Add a friend", taps "Scan" and scans it: added at once, verified.
    await alice.page.getByTestId('invite-scan').click();
    await alice.page.getByTestId('face-paste-input').fill(back);
    await alice.page.getByTestId('face-paste-open').click();
    await expect(alice.page.getByTestId('answers-friends')).toHaveText('Bob accepted — you are friends', { timeout: 60_000 });
    await expect(alice.page.getByTestId('answers-added')).toContainText('You see their places, they see yours.');
    await expect(alice.page.getByTestId('answers-added-badge')).toContainText('Verified');
    await alice.page.getByTestId('answers-contacts').click();
    const row = alice.page.locator('[data-testid^="contact-"]').filter({ hasText: 'Bob' }).first();
    await expect(row).toContainText('Verified');
    await expect(row).toContainText('Friend — you see their places, they see yours');
    await bob.page.goto('/contacts');
    const bobRow = bob.page.locator('[data-testid^="contact-"]').filter({ hasText: 'Alice' }).first();
    await expect(bobRow).toContainText('Verified');
    await expect(bobRow).toContainText('Friend — you see their places, they see yours');
    await done(alice, bob);
  });

  test('a forwarded link: the first answer is added, a second one warns and offers to remove it; a forged link is refused', async ({ browser }) => {
    test.setTimeout(240_000);
    const alice = await person(browser);
    const bob = await person(browser);
    const eve = await person(browser);
    await connect(alice.page, 'Alice', folder());
    await connect(bob.page, 'Bob', folder());
    await start(eve.page, 'Eve');
    const link = await invite(alice.page);

    // A link with another expiry is not listed in Alice's index.
    const f = link.split('#')[1]!.split('~')[0]!;
    const bytes = Buffer.from(f, 'base64url');
    bytes[57] = bytes[57]! ^ 1;
    await eve.page.goto('/invite/received');
    await eve.page.getByTestId('received-input').fill(`https://example.org/i#${bytes.toString('base64url')}`);
    await eve.page.getByTestId('received-open').click();
    await expect(eve.page.getByTestId('received-problem')).toContainText('This link no longer works', { timeout: 30_000 });
    await shot(eve.page, 'phone-received-problem');

    const fromBob = await answer(bob.page, link);
    const fromEve = await answer(eve.page, link);
    await openAnswer(alice.page, fromBob);
    await alice.page.getByTestId('answers-request-accept').click();
    await expect(alice.page.getByTestId('answers-friends')).toHaveText('Bob accepted — you are friends', { timeout: 30_000 });
    // Eve's answer to the same link (single use): never added; the warning offers to remove the first one.
    await openAnswer(alice.page, fromEve);
    await expect(alice.page.getByTestId('answer-warning-late-after-accept')).toBeVisible({ timeout: 30_000 });
    await expect(alice.page.getByTestId('answers-revoke-first')).toBeVisible();
    await expect(alice.page.locator('[data-testid^="answer-"][data-testid$="-show-code"]').first()).toBeVisible();
    await shot(alice.page, 'phone-answers-late');
    await alice.page.goto('/contacts');
    await expect(alice.page.locator('[data-testid^="contact-"][data-testid$="-status"]')).toHaveCount(1);
    await expect(alice.page.locator('[data-testid^="contact-"]').filter({ hasText: 'Bob' }).first()).toContainText('Friend — you see their places, they see yours');
    await done(alice, bob, eve);
  });

  test('first launch from a link: one screen, first name and "Accept"', async ({ browser }) => {
    test.setTimeout(180_000);
    const alice = await person(browser);
    const dana = await person(browser);
    await connect(alice.page, 'Alice', folder());
    const link = await invite(alice.page);
    // Dana has no TrianguLair yet: the link opens the web app, the invitation waits meanwhile.
    await dana.page.goto(`/i#${link.split('#')[1]!}`);
    await expect(dana.page.getByTestId('welcome-invite-ok')).toHaveText('Alice invites you to see their places', { timeout: 30_000 });
    await dana.page.getByTestId('welcome-invite-name').fill('Dana');
    await shot(dana.page, 'phone-welcome-invitation');
    await dana.page.getByTestId('invite-continue').click();
    // Accepted without a second question: only the last step (send the answer back) is left.
    await expect(dana.page.getByTestId('received-answered')).toContainText('Done: you see Alice’s places', { timeout: 60_000 });
    const returnLink = (await dana.page.getByTestId('received-return-link').textContent())!;
    expect(returnLink.endsWith('~Dana')).toBe(true);
    await openAnswer(alice.page, returnLink);
    await alice.page.getByTestId('answers-request-accept').click();
    await expect(alice.page.getByTestId('answers-friends')).toHaveText('Dana accepted — you are friends', { timeout: 30_000 });
    await done(alice, dana);
  });

  test('screenshots: tablet, dark mode, French', async ({ browser }) => {
    test.skip(!SHOTS, 'E2E_SHOTS=1 only');
    test.setTimeout(180_000);
    const tablet = await person(browser, { viewport: { width: 834, height: 1112 }, locale: 'fr-FR' });
    await connect(tablet.page, 'Camille', folder());
    await tablet.page.goto('/invite?lang=fr');
    await expect(tablet.page.getByTestId('invite-ready')).toBeVisible({ timeout: 30_000 });
    await shot(tablet.page, 'tablet-fr-invite-link');
    const link = (await tablet.page.getByTestId('invite-link').textContent())!;

    const dark = await person(browser, { dark: true });
    await start(dark.page, 'Léa');
    await dark.page.goto('/invite/received');
    await dark.page.getByTestId('received-input').fill(link);
    await dark.page.getByTestId('received-open').click();
    await expect(dark.page.getByTestId('received-verified')).toBeVisible({ timeout: 30_000 });
    await shot(dark.page, 'phone-dark-received-verified');
    await dark.page.getByTestId('received-answer').click();
    await expect(dark.page.getByTestId('received-answered')).toBeVisible({ timeout: 30_000 });
    await dark.page.getByTestId('received-contacts').click();
    await dark.page.locator('[data-testid^="contact-"]').filter({ hasText: 'Camille' }).first().click();
    await dark.page.getByTestId('contact-verify').click();
    await expect(dark.page.getByTestId('contact-code')).toBeVisible();
    await shot(dark.page, 'phone-dark-contact');
    await done(tablet, dark);
  });
});
