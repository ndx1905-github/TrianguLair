/**
 * Shared setup for the end-to-end tests: fixed clock (Friday 23 October 2026, 18:30 in Paris, so
 * "open now" is deterministic), offline base map and photos, and a check that the page logged no
 * uncaught error. Each test gets a new browser context, so a new IndexedDB and the demo seed. The
 * base map is the app's own style on OpenFreeMap's tiles, answered here with empty tiles.
 */
import { expect, test as base, type Locator, type Page, type Route } from '@playwright/test';

export const NOW = new Date('2026-10-23T16:30:00Z');

function style(dark: boolean): string {
  return JSON.stringify({
    version: 8,
    sources: {},
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': dark ? '#1D232B' : '#ECEBE6' } }],
  });
}

/** The TileJSON of the app's own style (OpenFreeMap's planet), with empty tiles. */
export const TILEJSON = JSON.stringify({
  tilejson: '3.0.0',
  tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'],
  minzoom: 0,
  maxzoom: 14,
  vector_layers: [{ id: 'transportation', fields: {} }, { id: 'poi', fields: {} }],
});

/**
 * OpenFreeMap, offline: a blank style for every style address, the TileJSON of the planet, empty
 * tiles and glyphs (the app's own style then draws its land colour, the overlays their layers).
 */
export function fulfillOpenFreeMap(r: Route, dark: boolean, styleBody = style(dark)): Promise<void> {
  const path = new URL(r.request().url()).pathname;
  if (path === '/planet') return r.fulfill({ status: 200, contentType: 'application/json', body: TILEJSON });
  if (path.endsWith('.pbf')) return r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: Buffer.alloc(0) });
  return r.fulfill({ status: 200, contentType: 'application/json', body: styleBody });
}

const PHOTO =
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#CBD5E1"/></svg>';

/**
 * Offline, deterministic page: fixed clock, placeholder base map and photos. Returns the list of
 * uncaught page errors (filled as they happen).
 */
export async function preparePage(page: Page, dark = false): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'warning' || m.type() === 'error') consoleLog(page).push(`${m.type()}: ${m.text().slice(0, 300)}`);
  });
  await page.clock.setSystemTime(NOW);
  // The background translation queue (on by default) would translate the demo data with any
  // translator a test sets up: off unless a test turns it on (only when not set yet).
  await page.addInitScript(() => {
    try {
      if (localStorage.getItem('triangulair:translation.background') === null) localStorage.setItem('triangulair:translation.background', JSON.stringify({ on: false, targets: [] }));
    } catch {
      // storage blocked: nothing to do
    }
  });
  // On the context, so the service worker's requests (base map cache, PWA build) are answered too.
  await page.context().route('https://tiles.openfreemap.org/**', (r) => fulfillOpenFreeMap(r, dark));
  await page.route(
    (u) => u.hostname === 'upload.wikimedia.org',
    (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO }),
  );
  return errors;
}

export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page, colorScheme }, use) => {
      const errors = await preparePage(page, colorScheme === 'dark');
      await use(errors);
      expect(errors, 'uncaught errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Adds `autostart=1` (fixture mode only) so tests skip the first-launch screens. */
export function autostart(path: string): string {
  return path + (path.includes('?') ? '&' : '?') + 'autostart=1';
}

const consoleLogs = new WeakMap<Page, string[]>();
function consoleLog(page: Page): string[] {
  let l = consoleLogs.get(page);
  if (!l) consoleLogs.set(page, (l = []));
  return l;
}

/** What the page shows and logged, printed when an expectation fails (CI only gives the logs). */
export async function diagnose(page: Page, what: string): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText.slice(0, 1500)).catch(() => '?');
  const keys = await page.evaluate(() => Object.keys(localStorage).join(', ')).catch(() => '?');
  console.log(`--- ${what} at ${page.url()}\n[text] ${text}\n[localStorage] ${keys}\n[console]\n${consoleLog(page).join('\n')}`);
}

/**
 * Waits until what the app wrote is saved on the device (IndexedDB): call it before a reload or a
 * `page.goto` that must find the changes again (the save is debounced; one begun as the page
 * unloads may not finish).
 */
export async function savedOnDevice(page: Page): Promise<void> {
  await page.waitForFunction(() => typeof (window as unknown as { __tlFlush?: unknown }).__tlFlush === 'function');
  await page.evaluate(() => (window as unknown as { __tlFlush: () => Promise<void> }).__tlFlush());
}

/** Opens the map and waits for the demo pins. */
export async function openMap(page: Page, path = '/'): Promise<void> {
  await page.goto(autostart(path));
  try {
    await expect(page.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  } catch (e) {
    await diagnose(page, 'no pins');
    throw e;
  }
}

/** Moves the web map (MapLibre exposes itself as `window.__tlMap` for tests). */
export async function jump(page: Page, lat: number, lon: number, zoom: number): Promise<void> {
  await page.evaluate(
    ([la, lo, z]) => {
      const m = (window as unknown as { __tlMap: { jumpTo(o: unknown): void } }).__tlMap;
      m.jumpTo({ center: [lo, la], zoom: z });
    },
    [lat, lon, zoom] as const,
  );
  // Let the viewport query and the pins settle.
  await page.waitForTimeout(700);
}

/** The name of the web map's current style (`triangulair-light`, `triangulair-dark`…). */
export async function mapStyleName(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const m = (window as unknown as { __tlMap?: { getStyle(): { name?: string } | undefined } }).__tlMap;
    return m?.getStyle()?.name ?? null;
  });
}

/** Screen position of a coordinate on the map. */
export async function mapPoint(page: Page, lat: number, lon: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([la, lo]) => {
      const m = (window as unknown as {
        __tlMap: { project(c: [number, number]): { x: number; y: number }; getContainer(): HTMLElement };
      }).__tlMap;
      const p = m.project([lo, la]);
      const r = m.getContainer().getBoundingClientRect();
      return { x: p.x + r.left, y: p.y + r.top };
    },
    [lat, lon] as const,
  );
}

/** Taps the map at a coordinate, slower than a double click (which would zoom). */
export async function tapMap(page: Page, lat: number, lon: number): Promise<void> {
  const { x, y } = await mapPoint(page, lat, lon);
  await page.mouse.click(x, y);
  await page.waitForTimeout(600);
}

/** Long press on the map at a coordinate (mouse held still ~700 ms): adds a place there. */
export async function longPressMap(page: Page, lat: number, lon: number): Promise<void> {
  const { x, y } = await mapPoint(page, lat, lon);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
}

/** Ids of the pins currently on the map. */
export async function pinIds(page: Page): Promise<string[]> {
  return page.locator('[data-pin-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pin-id') ?? ''));
}

/** Band colors of each pin on the map, by place id (`data-colors` of the web markers). */
export async function pinColors(page: Page): Promise<Record<string, string>> {
  const pairs = await page
    .locator('[data-pin-id]')
    .evaluateAll((els) => els.map((e) => [e.getAttribute('data-pin-id') ?? '', e.getAttribute('data-colors') ?? ''] as const));
  return Object.fromEntries(pairs);
}

export const demo = (n: number): string => `local:demoplace${String(n).padStart(2, '0')}`;

/** Opens the filter panel (closed by default: from the map's search bar, or the list's filter bar). */
export async function openFilters(page: Page): Promise<void> {
  const toggle = page.getByTestId('filter-toggle').filter({ visible: true });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Folds the filter bar so it does not cover the map. */
export async function collapseFilters(page: Page): Promise<void> {
  const toggle = page.getByTestId('filter-toggle').filter({ visible: true });
  if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
}

/** Centers the map just above a place and taps its pin (filter bar folded). */
export async function openPin(page: Page, id: string, lat: number, lon: number): Promise<void> {
  await collapseFilters(page);
  await jump(page, lat + 0.0012, lon, 16);
  await page.locator(`[data-pin-id="${id}"]`).click();
  await expect(page.getByTestId('place-card')).toBeVisible();
}

/**
 * The place card opens in read mode (sober: comments, its tags, Directions…); its editing
 * controls (tag picker, status, rating, comment, sharing, lists, trash, photo add) are in manage
 * mode, behind "Edit".
 */
export async function manageCard(card: Locator): Promise<void> {
  const edit = card.getByTestId('card-manage');
  await expect(edit.or(card.getByTestId('card-done'))).toBeVisible();
  if (await edit.isVisible()) await edit.click();
  await expect(card.getByTestId('save-editor')).toBeVisible();
}

/**
 * The map's search (the map is the only view of my places): opens the map at `path` (the current
 * page when null; `/` reloads only when not on the map already, after what the app wrote is saved
 * on the device), types `query`, and returns the result for `name` among my places and my friends'
 * (`search-mine-<name>`).
 */
export async function findMine(page: Page, query: string, name = query, path: string | null = '/'): Promise<Locator> {
  const onMap = page.url().startsWith('http') && new URL(page.url()).pathname === '/';
  const searchShown = async () =>
    (await page.getByTestId('map-search-input').filter({ visible: true }).isVisible()) || (await page.getByTestId('open-search').filter({ visible: true }).isVisible());
  if (path !== null && !(path === '/' && onMap && (await searchShown()))) {
    if (page.url().startsWith('http')) await savedOnDevice(page).catch(() => undefined);
    await page.goto(autostart(path));
  }
  const input = page.getByTestId('map-search-input').filter({ visible: true });
  if (!(await input.isVisible())) await page.getByTestId('open-search').filter({ visible: true }).click({ timeout: 30_000 });
  await input.fill(query);
  return page.getByTestId(`search-mine-${name}`);
}

/** Opens a place's card from the map's search. */
export async function openCardBySearch(page: Page, name: string, query = name, path: string | null = '/'): Promise<Locator> {
  const hit = await findMine(page, query, name, path);
  await expect(hit.first()).toBeVisible({ timeout: 30_000 });
  // My own place first when a friend's or a community map's copy has the same name.
  const mine = hit.filter({ hasNotText: /Friends’ place|Lieu d’amis/ });
  await ((await mine.count()) > 0 ? mine.first() : hit.first()).click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toBeVisible();
  return card;
}

/**
 * What's new: the map's bell while something is unread, else its row at the top of Friends & lists
 * (its full history).
 */
export async function openWhatsNew(page: Page): Promise<void> {
  const bell = page.getByTestId('whatsnew-bell').filter({ visible: true });
  if (await bell.isVisible()) await bell.click();
  else {
    await page.getByTestId('tab-friends').click();
    await page.getByTestId('friends-whatsnew').click();
  }
  await expect(page.getByTestId('whatsnew')).toBeVisible();
}

/** The 12 words shown on the kit screen (from the cells' labels « Word n: … »). */
export async function kitWords(page: Page): Promise<string[]> {
  const cells = page.getByTestId('kit-words').locator('[aria-label^="Word "]');
  await expect(cells).toHaveCount(12);
  return (await cells.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))).map((l) => l.replace(/^Word \d+: /, ''));
}

/** The optional check (kit-check on screen): taps the right word for each asked number, then « Check ». */
export async function checkKit(page: Page, words: string[]): Promise<void> {
  await expect(page.getByTestId('kit-check')).toBeVisible();
  for (let n = 0; n < 2; n++) {
    const q = page.getByTestId(`kit-q-${n}`);
    const at = Number((await q.getAttribute('aria-label'))!.replace('Word ', ''));
    await page.getByTestId(`kit-q-${n}-${words[at - 1]!}`).click();
  }
  await page.getByTestId('kit-confirm').click();
  await expect(page.getByTestId('kit-done')).toBeVisible();
}

/** Saves the recovery kit (« I wrote it down » + « Continue »), then does the optional check. */
export async function saveKitQuick(page: Page): Promise<void> {
  await page.goto(autostart('/kit'));
  const words = await kitWords(page);
  await page.getByTestId('kit-noted').click();
  await page.getByTestId('kit-next').click();
  await expect(page.getByTestId('kit')).toHaveCount(0);
  await page.goto(autostart('/kit'));
  await checkKit(page, words);
}
