/**
 * The installable web app (PWA), on its own build: `npm run export:web:pwa:fixtures` (fixture mode,
 * service worker on, base path /triangulair), served like a plain static host (YunoHost "My
 * webapp": no fallback page, see scripts/serve.py). Project "pwa" in playwright.config.ts.
 *
 * - the manifest and icons are served and valid, the iOS tags are there, the service worker registers;
 * - after one visit, the app opens offline with my places (and the service worker cached nothing
 *   outside the app's own files);
 * - everything works under the sub-path: routes, deep links (/l#…, /i#…, /r#…), assets, the map's worker.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

import { autostart, expect, jump, openMap, preparePage, test } from './helpers';

const BASE = '/triangulair';
const NAME = 'Le Comptoir des Archives';

/** Width and height of a PNG (IHDR). */
function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Waits until the service worker is active and controls the page. */
async function controlled(page: Page): Promise<string> {
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 30_000 });
  return page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
}

test('the manifest is served and valid, with the icons and iOS tags; the service worker registers', async ({ page, request }) => {
  await openMap(page, `${BASE}/`);

  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe(`${BASE}/manifest.webmanifest`);
  const res = await request.get(href!);
  expect(res.ok()).toBe(true);
  expect(res.headers()['content-type']).toContain('manifest+json');
  const m = await res.json();
  expect(m).toMatchObject({ name: 'TrianguLair', short_name: 'TrianguLair', display: 'standalone', start_url: `${BASE}/`, scope: `${BASE}/`, id: `${BASE}/` });
  expect(m.theme_color).toMatch(/^#[0-9A-F]{6}$/i);
  expect(m.background_color).toMatch(/^#[0-9A-F]{6}$/i);
  const icons = m.icons as { src: string; sizes: string; type: string; purpose: string }[];
  const want = [
    ['192x192', 'any'],
    ['512x512', 'any'],
    ['512x512', 'maskable'],
  ];
  for (const [sizes, purpose] of want) {
    const icon = icons.find((i) => i.sizes === sizes && i.purpose === purpose && i.type === 'image/png');
    expect(icon, `${sizes} ${purpose} icon`).toBeTruthy();
    expect(icon!.src.startsWith(`${BASE}/`)).toBe(true);
    const img = await request.get(icon!.src);
    expect(img.ok()).toBe(true);
    const [w, h] = sizes!.split('x').map(Number);
    expect(pngSize(await img.body())).toEqual({ width: w, height: h });
  }

  // iOS: home-screen icon (180 px) and the standalone tags.
  const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  expect(pngSize(await (await request.get(apple!)).body())).toEqual({ width: 180, height: 180 });
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'TrianguLair');
  // iOS ignores theme-color for a Home Screen app's status bar: the page runs under it (white text).
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'black-translucent');
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
  expect(m.categories).toEqual(['navigation', 'travel', 'lifestyle']);
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', /^#/);

  // The service worker: registered for the sub-path, controls the page, its cache holds the shell.
  const scope = await controlled(page);
  expect(new URL(scope).pathname).toBe(`${BASE}/`);
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(r.url);
    return urls;
  });
  const origin = new URL(page.url()).origin;
  expect(cached).toContain(`${origin}${BASE}/index.html`);
  expect(cached.some((u) => /\/_expo\/static\/js\/web\/entry-[0-9a-f]+\.js$/.test(u))).toBe(true);
  expect(cached).toContain(`${origin}${BASE}/maplibre-gl-worker.js`);

  // Settings › Storage in this browser.
  await page.goto(autostart(`${BASE}/settings/storage`));
  await expect(page.getByTestId('settings-browser-storage')).toBeVisible();
  await expect(page.getByTestId('settings-browser-persisted')).not.toBeEmpty();
  await expect(page.getByTestId('settings-browser-kit')).toBeVisible();
});

test('after one visit, the app opens offline with my places', async ({ page, context }) => {
  // One visit: add a place (saved in IndexedDB on this device).
  await openMap(page, `${BASE}/`);
  await jump(page, 48.8594, 2.3624, 16);
  await page.getByTestId('open-add').click();
  await page.getByTestId('add-place').click();
  await page.getByTestId(`candidate-${NAME}`).click();
  await expect(page.getByTestId('add-form')).toBeVisible();
  await page.getByTestId('save-place').click();
  await expect(page.getByTestId('place-card')).toBeVisible();
  await page.waitForTimeout(1500); // the database file is written after a short debounce
  await controlled(page);

  await context.setOffline(true);
  const offline = await page.evaluate(() => navigator.onLine);
  expect(offline).toBe(false);

  // The map, a deeper route, then the list with my new place: all from the service worker's cache.
  await openMap(page, `${BASE}/`);
  await page.goto(autostart(`${BASE}/list`));
  await expect(page.getByTestId('place-list')).toBeVisible();
  await expect(page.getByTestId(`row-${NAME}`)).toBeVisible();
  // A route the static host has no file for (a reload of /place/<id>) also opens.
  await page.goto(autostart(`${BASE}/lists/followed/none`));
  await expect(page.locator('#root')).not.toBeEmpty();

  // The service worker cached the app's own files, and the base map in a cache of its own: no
  // storage, OSM or photo requests.
  await context.setOffline(false);
  const cached = await page.evaluate(async () => {
    const out: { cache: string; url: string }[] = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) out.push({ cache: name, url: r.url });
    return out;
  });
  const prefix = `${new URL(page.url()).origin}${BASE}/`;
  const shell = cached.filter((c) => c.cache.startsWith('triangulair-shell'));
  const baseMap = cached.filter((c) => c.cache === `triangulair-basemap ${BASE}/ v1`);
  expect(shell.length).toBeGreaterThan(5);
  expect(shell.filter((c) => !c.url.startsWith(prefix))).toEqual([]);
  expect(baseMap.map((c) => c.url)).toContain('https://tiles.openfreemap.org/planet');
  expect(baseMap.filter((c) => !c.url.startsWith('https://tiles.openfreemap.org/'))).toEqual([]);
  expect(cached.filter((c) => c.cache !== `triangulair-basemap ${BASE}/ v1` && !c.cache.startsWith('triangulair-shell'))).toEqual([]);
});

test('the public page (/v#…) opens from the shell, offline too, and its file is never cached', async ({ page, context }) => {
  const file = 'https://cloud.example.org/public.php/dav/files/AbCdEf123/public/lists.geojson';
  const body = readFileSync(join(__dirname, 'fixtures', 'public-lists.geojson'), 'utf8');
  await context.route('https://cloud.example.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/geo+json', headers: { 'access-control-allow-origin': '*' }, body }));
  const url = `${BASE}/v#${Buffer.from(file).toString('base64url')}`;
  await page.goto(url);
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Brunch', { timeout: 30_000 });
  await expect(page.locator('[data-pin-id]')).toHaveCount(3);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await controlled(page);

  // Offline: the page itself comes from the service worker; the file is not there (never cached).
  await context.unroute('https://cloud.example.org/**');
  await context.route('https://cloud.example.org/**', (r) => r.abort('internetdisconnected'));
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('viewer-problem-unreachable')).toBeVisible({ timeout: 30_000 });
  await context.setOffline(false);
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(r.url);
    return urls;
  });
  expect(cached.filter((u) => u.includes('cloud.example.org') || u.includes('geojson'))).toEqual([]);
  // No identity or database was created for the page.
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toEqual([]);
});

test('the base map is kept by the service worker: the next visit does not download it again', async ({ page }) => {
  await openMap(page, `${BASE}/`);
  await controlled(page);
  // A visit under the service worker's control fills its base map cache.
  await openMap(page, `${BASE}/`);
  // Two areas, so that more than a couple of tiles are asked whatever the timing.
  await jump(page, 48.8594, 2.3624, 15);
  await jump(page, 48.8800, 2.3300, 14);
  await expect
    .poll(() => page.evaluate(async () => (await (await caches.open('triangulair-basemap /triangulair/ v1')).keys()).length))
    .toBeGreaterThan(3);
  // Next visit: the TileJSON and the tiles seen come from the cache (no network request for them).
  const network: string[] = [];
  page.context().on('request', (r) => {
    if (r.url().startsWith('https://tiles.openfreemap.org/') && !r.serviceWorker()) return;
    if (r.url().startsWith('https://tiles.openfreemap.org/')) network.push(r.url());
  });
  await openMap(page, `${BASE}/`);
  await page.waitForTimeout(1500);
  expect(network.filter((u) => u.endsWith('/planet'))).toEqual([]);
});

test('works under a sub-path: routes, deep links, assets and the map worker', async ({ page, request }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await openMap(page, `${BASE}/`);
  const origin = new URL(page.url()).origin;

  // Every request to this origin stays under the sub-path (bundles, CSS, fonts, icons, worker).
  const own = requests.filter((u) => u.startsWith(origin));
  expect(own.length).toBeGreaterThan(3);
  expect(own.filter((u) => !u.startsWith(`${origin}${BASE}/`))).toEqual([]);
  expect(own.some((u) => u.startsWith(`${origin}${BASE}/maplibre-gl-worker.js`))).toBe(true);

  // In-app navigation keeps the sub-path.
  await page.getByTestId('tab-friends').click();
  await expect(page.getByTestId('friends-section')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`${BASE}/lists`);

  // The static host serves a copy of the app for every route without a parameter (no fallback page).
  for (const route of ['l', 'i', 'r', 'settings', 'lists/follow']) {
    const res = await request.get(`${BASE}/${route}`);
    expect(res.status(), route).toBe(200);
    expect(await res.text()).toContain(`${BASE}/_expo/static/js/web/entry-`);
  }

  // A route with a parameter has no file: the host's "not found" page is the app (first visit, no service worker yet).
  const missing = await request.get(`${BASE}/place/nowhere`);
  expect(missing.status()).toBe(404);
  expect(await missing.text()).toContain(`${BASE}/_expo/static/js/web/entry-`);

  // A list link (/l#…): the fragment is taken, removed from the address bar, and offered in "Follow a list".
  const fragment = 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA';
  await page.goto(`${autostart(`${BASE}/l`)}#${fragment}`);
  await expect(page.getByTestId('follow-list-screen')).toBeVisible();
  // The web app hands out links at its own address, sub-path included.
  await expect(page.getByTestId('follow-input')).toHaveValue(`${new URL(page.url()).origin}${BASE}/l#${fragment}`);
  expect(new URL(page.url()).pathname).toBe(`${BASE}/lists/follow`);
  expect(page.url()).not.toContain(fragment);

  // An invitation link (/i#…) opens the received-invitation screen, under the sub-path too.
  await page.goto(`${autostart(`${BASE}/i`)}#${fragment}`);
  await expect(page.getByTestId('received-screen')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`${BASE}/invite/received`);
  expect(page.url()).not.toContain(fragment);
});

test('a new version offers "Reload", which switches to it', async ({ page, context }) => {
  await openMap(page, `${BASE}/`);
  await controlled(page);
  const version = () =>
    page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const ch = new MessageChannel();
          ch.port1.onmessage = (e) => resolve((e.data as { version: string }).version);
          navigator.serviceWorker.controller!.postMessage({ type: 'version' }, [ch.port2]);
        }),
    );
  const before = await version();

  // A new build on the server: the test server (scripts/serve.py) serves the same service worker
  // with another version to this browser.
  const origin = new URL(page.url()).origin;
  await context.addCookies([{ name: 'tl-e2e-sw', value: 'next', url: origin }]);
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());
  const prompt = page.getByTestId('pwa-update');
  await expect(prompt).toBeVisible();
  await expect(page.getByTestId('pwa-update-later')).toBeVisible();

  // Listen first: the reload can finish before the click returns.
  const reloaded = page.waitForEvent('load');
  await page.getByTestId('pwa-update-reload').click();
  await reloaded;
  await expect(page.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await controlled(page);
  expect(await version()).toBe(`${before}-next`);
  await expect(prompt).toHaveCount(0);
  // The previous build's cache is gone, the new one is there.
  const names = await page.evaluate(() => caches.keys());
  expect(names.filter((n) => n.startsWith('triangulair-shell'))).toEqual([expect.stringContaining(`${before}-next`)]);
});

/** Mean luminance (0–255) of a PNG region, decoded in the page. */
async function luminance(page: Page, png: Buffer): Promise<number> {
  return page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const img = await createImageBitmap(blob);
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
    return sum / (d.length / 4);
  }, png.toString('base64'));
}

const bg = (page: Page) => page.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor]);
const DARK_BG = 'rgb(11, 15, 20)';
const LIGHT_BG = 'rgb(245, 245, 244)';

test('the page is on the theme background before the app starts (saved choice, else the system)', async ({ browser }) => {
  for (const [scheme, saved, want] of [
    ['dark', null, DARK_BG],
    ['light', null, LIGHT_BG],
    ['dark', 'light', LIGHT_BG],
    ['light', 'dark', DARK_BG],
  ] as const) {
    const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 390, height: 844 } });
    if (saved) await ctx.addInitScript((t) => localStorage.setItem('triangulair:theme', t), saved);
    const page = await ctx.newPage();
    // The app's bundle never loads: only index.html's own head is at work.
    await page.route('**/_expo/static/js/**', (r) => r.abort());
    await page.goto(`${BASE}/`);
    expect(await bg(page), `${scheme} system, saved ${saved}`).toEqual([want, want]);
    await ctx.close();
  }
});

test('iPhone Home Screen app, dark (theme Auto): no light strip at the top or at the bottom', async ({ browser }, testInfo) => {
  const ctx = await browser.newContext({
    colorScheme: 'dark',
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
    timezoneId: 'Europe/Paris',
  });
  // Standalone (launched from the Home Screen icon), as iOS reports it.
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
  const page = await ctx.newPage();
  const errors = await preparePage(page, true);
  // Safe areas of an iPhone with a Dynamic Island, where Chromium can emulate them.
  const cdp = await ctx.newCDPSession(page);
  const insets = await cdp
    .send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: 59, bottom: 34, left: 0, right: 0 } } as never)
    .then(() => true)
    .catch(() => false);
  await openMap(page, `${BASE}/`);
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'black-translucent');
  expect(await bg(page)).toEqual([DARK_BG, DARK_BG]);
  if (insets) await expect(page.getByTestId('status-bar-band')).toBeVisible();

  const top = await page.screenshot({ clip: { x: 0, y: 0, width: 390, height: 59 } });
  const bottom = await page.screenshot({ clip: { x: 0, y: 844 - 34, width: 390, height: 34 } });
  // iOS 26 (WebKit bug 301994): the viewport can end above the bottom of the screen, the rest
  // shows the page's background. Emulated by shortening the app by the status bar's height.
  await page.addStyleTag({ content: '#root{height:calc(100% - 59px)!important}' });
  const strip = await page.screenshot({ clip: { x: 0, y: 844 - 59, width: 390, height: 59 } });
  await testInfo.attach('iphone-standalone-dark', { body: await page.screenshot(), contentType: 'image/png' });
  for (const [name, png] of [['top', top], ['bottom', bottom], ['below a short viewport', strip]] as const) {
    expect(await luminance(page, png), `${name} strip`).toBeLessThan(80);
  }
  expect(errors).toEqual([]);
  await ctx.close();
});
