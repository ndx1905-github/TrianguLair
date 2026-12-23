/**
 * The public page of public lists (`/v#<file>`, src/app/v.tsx), as a stranger opens it: a fresh
 * browser context, no identity, the public file answered by the test (fixtures/public-lists.geojson
 * at a storage address under example.org).
 *
 * - the lists of the file (switcher), their pins in the author's colours, the card (tags, public
 *   comment, address, hours, Directions), the list view, the ODbL notice, "Get TrianguLair",
 *   `noindex`; the file is read anonymously, and nothing is created in the browser (no identity,
 *   no database);
 * - what goes wrong is explained: no file, a password, a login page, CORS / no network (with the
 *   guide), an incomplete link; "Try again".
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Request } from '@playwright/test';

import { expect, preparePage, test } from './helpers';

const FILE = 'https://cloud.example.org/public.php/dav/files/AbCdEf123/public/lists.geojson';
const BODY = readFileSync(join(__dirname, 'fixtures', 'public-lists.geojson'), 'utf8');
const pageUrl = (file = FILE) => `/v#${Buffer.from(file, 'utf8').toString('base64url')}`;

/** The storage of the file: `answer` decides, with CORS for any website. */
async function storage(page: Page, answer: { status?: number; body?: string; contentType?: string; abort?: boolean } = {}): Promise<Request[]> {
  const seen: Request[] = [];
  await page.context().route('https://cloud.example.org/**', async (r) => {
    seen.push(r.request());
    if (answer.abort) return r.abort('failed');
    return r.fulfill({
      status: answer.status ?? 200,
      contentType: answer.contentType ?? 'application/geo+json',
      headers: { 'access-control-allow-origin': '*' },
      body: answer.body ?? BODY,
    });
  });
  return seen;
}

test('a stranger sees the public lists on the map, their places and cards, read-only', async ({ page }) => {
  const seen = await storage(page);
  await page.goto(pageUrl());

  // The first list, with its author, count and date; never the storage's address (0.9.0-beta.50).
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Brunch', { timeout: 30_000 });
  await expect(page.getByTestId('viewer-meta')).toHaveText('By “Anna” · 3 places · Updated October 20, 2026');
  await expect(page.getByTestId('viewer-source')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('cloud.example.org');
  await expect(page.getByTestId('viewer-description')).toHaveText('Sunday mornings in the Marais.');
  // Pins in the author's colours (tags, else the main tag's colour of the uMap style); the zone as a badge.
  const pins = page.locator('[data-pin-id]');
  await expect(pins).toHaveCount(3);
  await expect(page.locator('[data-pin-id="osm:node/1001"]')).toHaveAttribute('data-colors', '#EF4444,#22C55E');
  await expect(page.locator('[data-pin-id="osm:node/1002"]')).toHaveAttribute('data-colors', '#F59E0B');
  await expect(page.locator('[data-pin-id="local:zone0001"]')).toHaveAttribute('data-badge', '1');

  // The card.
  await page.locator('[data-pin-id="osm:node/1001"]').click();
  const card = page.getByTestId('viewer-card');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('viewer-card-name')).toHaveText('Café Exemple');
  await expect(card).toContainText('Brunch, Terrace · Favorite · €€');
  await expect(page.getByTestId('viewer-card-comment')).toHaveText('Great pancakes, go early.');
  await expect(page.getByTestId('viewer-directions')).toBeVisible();
  await expect(page.getByTestId('viewer-osm')).toBeVisible();
  // Directions: OpenStreetMap's directions on a desktop browser, in a new tab.
  const popup = page.context().waitForEvent('page');
  await page.context().route('https://www.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>OSM</title>' }));
  await page.getByTestId('viewer-directions').click();
  const dir = await popup;
  await dir.waitForURL(/openstreetmap\.org\/directions/, { waitUntil: 'commit' });
  expect(dir.url()).toContain('route=%3B48.8589,2.3601');
  await dir.close();
  await page.getByTestId('viewer-card-close').click();
  await expect(card).toHaveCount(0);

  // Another list: its places, with the address and hours of the file.
  await page.getByTestId('viewer-list-L2books000000000').click();
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Bookshops');
  await expect(pins).toHaveCount(1);
  await page.locator('[data-pin-id="osm:node/2001"]').click();
  await expect(page.getByTestId('viewer-card-address')).toHaveText("Address: 1 rue de l'Exemple, Paris");
  await expect(page.getByTestId('viewer-card-hours')).toHaveText('Opening hours: Mo-Su 10:00-20:00');

  // The list view, back to the map on a place.
  await page.getByTestId('viewer-list-L1brunch00000000').click();
  await page.getByTestId('viewer-mode').getByText('List', { exact: true }).click();
  await expect(page.getByTestId('viewer-place-list')).toContainText('Boulangerie Test');
  await page.getByTestId('viewer-row-osm:node/1002').click();
  await expect(page.getByTestId('viewer-card-name')).toHaveText('Boulangerie Test');

  // Credits, the app's own address, not for search engines.
  await expect(page.getByTestId('viewer-odbl')).toContainText('© OpenStreetMap contributors, ODbL');
  await expect(page.getByTestId('map-attribution')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.getByTestId('viewer-get-app-link')).toHaveText('Get TrianguLair');

  // Read like a stranger: one GET, no password, no cookie, no referrer.
  expect(seen.length).toBeGreaterThanOrEqual(1);
  for (const r of seen) {
    expect(r.method()).toBe('GET');
    const h = await r.allHeaders();
    expect(h['authorization']).toBeUndefined();
    expect(h['cookie']).toBeUndefined();
    expect(h['referer']).toBeUndefined();
  }
  // Nothing was created in this browser: no identity, no database, no onboarding.
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => /identity|onboarding|demo-seeded|profile/.test(k)));
  expect(keys).toEqual([]);
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(dbs).toEqual([]);

  // "Get TrianguLair" opens the app itself.
  await page.getByTestId('viewer-get-app-link').click();
  await expect(page.getByTestId('viewer')).toHaveCount(0);
  expect(new URL(page.url()).pathname).not.toBe('/v');
});

test('French, dark: the page follows the browser', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'fr-FR', colorScheme: 'dark', viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = await preparePage(page, true);
  await storage(page);
  await page.goto(pageUrl());
  await expect(page.getByTestId('viewer-meta')).toContainText('Par « Anna » · 3 lieux', { timeout: 30_000 });
  await expect(page.getByTestId('viewer-get-app-link')).toHaveText('Obtenir TrianguLair');
  await expect(page.getByTestId('viewer-odbl')).toContainText('© contributeurs OpenStreetMap, ODbL');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('no file, a password, a login page: the page says what the owner must do', async ({ page }) => {
  let answer: { status: number; body: string; contentType: string } = { status: 404, body: 'Not found', contentType: 'text/plain' };
  await page.context().route('https://cloud.example.org/**', (r) => r.fulfill({ ...answer, headers: { 'access-control-allow-origin': '*' } }));
  await page.goto(pageUrl());
  await expect(page.getByTestId('viewer-problem-missing')).toContainText('There is no lists file at this address (error 404)', { timeout: 30_000 });
  await expect(page.getByTestId('viewer-file')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('cloud.example.org');
  await expect(page.getByTestId('viewer-get-app')).toBeVisible();

  answer = { status: 401, body: '', contentType: 'text/plain' };
  await page.getByTestId('viewer-retry').click();
  await expect(page.getByTestId('viewer-problem-auth')).toContainText('asks for a password or a login (error 401)');
  await expect(page.getByTestId('viewer-guide')).toBeVisible();

  answer = { status: 200, body: '<!DOCTYPE html><title>Log in</title><form></form>', contentType: 'text/html' };
  await page.getByTestId('viewer-retry').click();
  await expect(page.getByTestId('viewer-problem-notGeojson')).toContainText('does not answer with a lists file');

  // Fixed by the owner: "Try again" shows the lists.
  answer = { status: 200, body: BODY, contentType: 'application/geo+json' };
  await page.getByTestId('viewer-retry').click();
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Brunch');
});

test('a storage that does not allow this page (CORS) or no network: explained, with the guide', async ({ page }) => {
  await storage(page, { abort: true });
  await page.goto(pageUrl());
  const problem = page.getByTestId('viewer-problem-unreachable');
  await expect(problem).toBeVisible({ timeout: 30_000 });
  const origin = new URL(page.url()).origin;
  await expect(problem).toContainText(`it must allow this page’s address (${origin}) or every website (“Access-Control-Allow-Origin: *”)`);
  await expect(page.getByTestId('viewer-guide')).toBeVisible();
});

test('an incomplete link says so', async ({ page }) => {
  await page.goto('/v#not-a-file');
  await expect(page.getByTestId('viewer-bad-link')).toContainText('This link is incomplete');
  await page.goto('/v');
  await expect(page.getByTestId('viewer-bad-link')).toBeVisible();
  // A link to something that is not http(s) is never fetched.
  await page.goto(`/v#${Buffer.from('javascript:alert(1)').toString('base64url')}`);
  await expect(page.getByTestId('viewer-bad-link')).toBeVisible();
});

/** The file of one list as 0.9.0-beta.49 publishes it: that list only, no name (fixture's L1). */
function oneListFile(): string {
  const doc = JSON.parse(BODY) as { triangulair: { author?: string; lists: { id: string }[] }; features: { properties: { list: string } }[] };
  delete doc.triangulair.author;
  doc.triangulair.lists = doc.triangulair.lists.filter((l) => l.id === 'L1brunch00000000');
  doc.features = doc.features.filter((f) => f.properties.list === 'L1brunch00000000');
  return JSON.stringify(doc);
}

test('a public list’s own link: that list only, no owner name; tapping a place shows its comment', async ({ page }) => {
  const file = 'https://cloud.example.org/public.php/dav/files/AbCdEf123/public/2O9WImpZQEJK3rt_LX_i6mHacHYtfTukZBxk3jb7xaI.geojson';
  await storage(page, { body: oneListFile() });
  await page.goto(pageUrl(file));
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Brunch', { timeout: 30_000 });
  // No name anywhere: the header, the page title, the page's text.
  await expect(page.getByTestId('viewer-meta')).toHaveText('3 places · Updated October 20, 2026');
  await expect(page).toHaveTitle('Brunch · TrianguLair');
  await expect(page.locator('body')).not.toContainText('Anna');
  // No other list: no switcher, no "Bookshops".
  await expect(page.getByTestId('viewer-lists')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Bookshops');
  // The comment of a place, on a tap.
  await page.locator('[data-pin-id="osm:node/1001"]').click();
  await expect(page.getByTestId('viewer-card-comment')).toHaveText('Great pancakes, go early.');
});

test('an old link to the folder’s file, for someone with several public lists: out of date, no list shown', async ({ page }) => {
  const manifest = JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'public-lists', version: 2, owner: 'x', files: ['b2b256:' + 'A'.repeat(43), 'b2b256:' + 'B'.repeat(43), 'b2b256:' + 'C'.repeat(43), 'b2b256:' + 'D'.repeat(43)], lists: [] }, features: [] });
  await storage(page, { body: manifest });
  await page.goto(pageUrl());
  await expect(page.getByTestId('viewer-outdated')).toContainText('does not say which list', { timeout: 30_000 });
  await expect(page.getByTestId('viewer-lists')).toHaveCount(0);
});

test('large screens: the header is centred and at most 960 px wide, "Map / List" compact, the map full width', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await storage(page);
  await page.goto(pageUrl());
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Brunch', { timeout: 30_000 });
  const header = (await page.getByTestId('viewer-header').boundingBox())!;
  expect(header.width).toBeLessThanOrEqual(960);
  expect(Math.abs(header.x + header.width / 2 - 960)).toBeLessThan(4);
  const toggle = (await page.getByTestId('viewer-mode').boundingBox())!;
  expect(toggle.width).toBeLessThan(400);
  const map = (await page.getByTestId('viewer-map').boundingBox())!;
  expect(map.width).toBeGreaterThan(1900);
  await expect(page.getByTestId('viewer-get-app')).toContainText('The private app to keep and share your favourite places.');
});
