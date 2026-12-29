/**
 * Settings › Map (base map choice, shops and places, public toilets, drinking water, metro and
 * tram) on the web map. OpenFreeMap is answered offline (helpers.ts: empty tiles); some tests serve
 * mocked OpenMapTiles tiles with a few made-up places (mvt.ts).
 */
import type { Page } from '@playwright/test';

import { autostart, collapseFilters, expect, fulfillOpenFreeMap, jump, longPressMap, mapPoint, mapStyleName, openMap, tapMap, test } from './helpers';
import { encodeTile, type MockFeature } from './mvt';

const OMT = { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } };
const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

/** Positron-like (no places of its own) and Liberty-like (places of its own) styles. */
function omtStyle(name: string, withPoi: boolean): string {
  return JSON.stringify({
    version: 8,
    name,
    glyphs: GLYPHS,
    sources: OMT,
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#EEEEEE' } },
      { id: 'roads', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation' },
      ...(withPoi ? [{ id: 'poi', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', layout: { 'text-field': '{name}', 'text-font': ['Noto Sans Regular'] } }] : []),
    ],
  });
}

/** Ids of the map's layers, in drawing order. */
function layerIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const m = (window as unknown as { __tlMap?: { getStyle(): { layers: { id: string }[] } | undefined } }).__tlMap;
    return m?.getStyle()?.layers.map((l) => l.id) ?? [];
  });
}

/** Made-up places of the mocked tiles (OpenFreeMap's ids: osm id × 10 + 1 for a node). */
const CAFE = { name: 'Café de l’Essai', lat: 48.858, lon: 2.356, id: 9_000_000_011 };
const BOOKS = { name: 'Librairie Exemple', lat: 48.8581, lon: 2.3566 };
const WATER = { lat: 48.8578, lon: 2.3553 };
const MOCK_FEATURES: MockFeature[] = [
  { layer: 'poi', id: CAFE.id * 10 + 1, point: [CAFE.lon, CAFE.lat], properties: { name: CAFE.name, class: 'cafe', subclass: 'cafe', rank: 1 } },
  // No id: matched by name and position in the background.
  { layer: 'poi', point: [BOOKS.lon, BOOKS.lat], properties: { name: BOOKS.name, class: 'shop', subclass: 'books', rank: 2 } },
  { layer: 'poi', id: 9_000_000_021, point: [WATER.lon, WATER.lat], properties: { class: 'drinking_water', subclass: 'drinking_water', rank: 30 } },
  { layer: 'poi', id: 9_000_000_031, point: [2.3575, 48.8585], properties: { name: 'Station Exemple', class: 'railway', subclass: 'subway', rank: 5 } },
  // The example place "Marché des Enfants Rouges" (not linked to OSM) is here too, 20 m off.
  { layer: 'poi', id: 9_000_000_041, point: [2.3620, 48.86295], properties: { name: 'Marché des Enfants Rouges', class: 'shop', subclass: 'marketplace', rank: 1 } },
  { layer: 'poi', id: 9_000_000_051, point: [2.3624, 48.8627], properties: { name: 'Boutique Exemple', class: 'shop', subclass: 'gift', rank: 1 } },
  {
    layer: 'transportation',
    line: [
      [2.35, 48.8586],
      [2.365, 48.8586],
    ],
    properties: { class: 'transit', subclass: 'subway', brunnel: 'tunnel' },
  },
];

/** Serves the mocked tiles (and the planet's TileJSON, empty glyphs) for the page. */
async function serveMockTiles(page: Page): Promise<void> {
  await page.route('https://tiles.openfreemap.org/planet/test/**', (r) => {
    const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(new URL(r.request().url()).pathname);
    if (!m) return r.fulfill({ status: 404 });
    return r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: encodeTile(MOCK_FEATURES, Number(m[1]), Number(m[2]), Number(m[3])) });
  });
}

/** Rendered features of one of our layers on the web map. */
function rendered(page: Page, layer: string): Promise<number> {
  return page.evaluate((id) => {
    const m = (window as unknown as { __tlMap?: { getLayer(id: string): unknown; queryRenderedFeatures(o: unknown): unknown[] } }).__tlMap;
    return m?.getLayer(id) ? m.queryRenderedFeatures({ layers: [id] }).length : -1;
  }, layer);
}

/** Feature ids of one of our layers drawn on the web map. */
function renderedIds(page: Page, layer: string): Promise<number[]> {
  return page.evaluate((id) => {
    const m = (window as unknown as { __tlMap: { queryRenderedFeatures(o: unknown): { id?: number }[] } }).__tlMap;
    return m.queryRenderedFeatures({ layers: [id] }).map((f) => Number(f.id)).sort();
  }, layer);
}

async function openMapSettings(page: Page): Promise<void> {
  await page.goto(autostart('/settings/display'));
  await expect(page.getByTestId('settings-map')).toBeVisible({ timeout: 30_000 });
}

const DEFAULT_OVERLAYS = 'tl-poi-dot tl-poi-label tl-water tl-water-icon tl-wc tl-wc-label';

test('default: the app’s own style, shops, drinking water and toilets layers under the zones and pins', async ({ page }, testInfo) => {
  await openMap(page);
  await expect.poll(() => mapStyleName(page)).toBe('triangulair-light');
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', DEFAULT_OVERLAYS);
  const ids = await layerIds(page);
  // Under the zones' outlines (the pins are HTML markers above the canvas), above their faint fill,
  // itself under the base map's names and places.
  expect(ids.indexOf('tl-wc-label')).toBeLessThan(ids.indexOf('tl-outline'));
  expect(ids.indexOf('tl-fill')).toBeLessThan(ids.indexOf('tl-wc-label'));
  expect(ids.indexOf('tl-fill')).toBeGreaterThan(-1);
  expect(ids.indexOf('tl-fill')).toBeLessThan(ids.indexOf('road-name'));
  // Subtle zones (zones/shapes.ts): a fill fading with the zoom, a thin outline, hover on the web.
  const paint = await page.evaluate(() => {
    const m = (window as unknown as { __tlMap: { getPaintProperty(l: string, p: string): unknown } }).__tlMap;
    return { fill: m.getPaintProperty('tl-fill', 'fill-opacity'), width: m.getPaintProperty('tl-outline', 'line-width') };
  });
  expect((paint.fill as unknown[]).slice(0, 3)).toEqual(['interpolate', ['linear'], ['zoom']]);
  expect(JSON.stringify(paint.fill)).toContain('0.08');
  expect(JSON.stringify(paint.width)).toContain('feature-state');
  // Their glyphs are there.
  expect(await page.evaluate(() => (window as unknown as { __tlMap: { hasImage(id: string): boolean } }).__tlMap.hasImage('tl-glyph-drop'))).toBe(true);
  expect(ids.indexOf('tl-poi-dot')).toBeGreaterThan(ids.indexOf('road-motorway'));
  await expect(page.getByTestId('map-attribution')).toContainText('OpenFreeMap © OpenMapTiles');
  // A look at the style (empty tiles here: the land colour and the pins), kept with the report.
  await jump(page, 48.8597, 2.3622, 16);
  await testInfo.attach('own-style-light', { body: await page.screenshot(), contentType: 'image/png' });
});

test.describe('dark mode', () => {
  test.use({ colorScheme: 'dark' });
  test('the own style’s dark variant, same overlays', async ({ page }, testInfo) => {
    await openMap(page);
    await expect.poll(() => mapStyleName(page)).toBe('triangulair-dark');
    await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', /tl-poi-dot .*tl-wc/);
    await jump(page, 48.8597, 2.3622, 16);
    await testInfo.attach('own-style-dark', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test('Positron gets the discreet places; Liberty keeps its own; the toggles take them off', async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/styles/positron', (r) =>
    fulfillOpenFreeMap(r, false, omtStyle('positron-test', false)),
  );
  await page.route('https://tiles.openfreemap.org/styles/liberty', (r) => fulfillOpenFreeMap(r, false, omtStyle('liberty-test', true)));
  await openMapSettings(page);
  await page.getByTestId('settings-basemap').getByRole('radio', { name: 'Positron' }).click();
  await expect(page.getByTestId('settings-basemap-current')).toContainText('In use: Positron');
  await openMap(page);
  await expect.poll(() => mapStyleName(page)).toBe('positron-test');
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', DEFAULT_OVERLAYS);

  await openMapSettings(page);
  await page.getByTestId('settings-basemap').getByRole('radio', { name: 'Liberty' }).click();
  await expect(page.getByTestId('settings-basemap-help')).toContainText('No dark version');
  await openMap(page);
  await expect.poll(() => mapStyleName(page)).toBe('liberty-test');
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', 'tl-water tl-water-icon tl-wc tl-wc-label');

  await openMapSettings(page);
  await page.getByTestId('settings-map-toilets').click();
  await page.getByTestId('settings-map-pois').click();
  await page.getByTestId('settings-map-water').click();
  await page.getByTestId('settings-basemap').getByRole('radio', { name: 'TrianguLair' }).click();
  await openMap(page);
  await expect.poll(() => mapStyleName(page)).toBe('triangulair-light');
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', '');
  expect(await layerIds(page)).not.toContain('tl-wc');
  // French.
  await page.goto(autostart('/settings/display?lang=fr'));
  await expect(page.getByTestId('settings-map')).toContainText('Afficher les toilettes publiques');
  await expect(page.getByTestId('settings-map')).toContainText('Afficher l’eau potable');
  await expect(page.getByTestId('settings-map')).toContainText('Afficher les lignes de métro et de tram');
});

test('no Jawg any more: the presets left, and a token kept by an earlier version is deleted', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('tl-seeded')) return;
    sessionStorage.setItem('tl-seeded', '1');
    localStorage.setItem('triangulair:map.basePreset', 'jawg');
    localStorage.setItem('triangulair:map.jawgToken', 'made-up-token-0123456789');
  });
  await openMapSettings(page);
  const radios = page.getByTestId('settings-basemap').getByRole('radio');
  await expect(radios).toHaveText(['TrianguLair', 'Positron', 'Liberty', 'Bright', 'Custom style']);
  await expect(page.getByTestId('settings-basemap-current')).toContainText('In use: TrianguLair');
  expect(await page.evaluate(() => localStorage.getItem('triangulair:map.jawgToken'))).toBeNull();
  await expect(page.getByTestId('settings-map')).not.toContainText(/jawg/i);
});

test('metro and tram lines: off by default, then solid tracks (underground too) under the names, and stations from the tiles', async ({ page }) => {
  await serveMockTiles(page);
  await openMapSettings(page);
  await page.getByTestId('settings-map-transit').click();
  await openMap(page);
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', `tl-transit-tunnel tl-transit-line ${DEFAULT_OVERLAYS} tl-station tl-station-label`);
  await collapseFilters(page);
  await jump(page, 48.858, 2.356, 16);
  await expect.poll(() => rendered(page, 'tl-transit-tunnel')).toBeGreaterThan(0);
  await expect.poll(() => rendered(page, 'tl-station')).toBeGreaterThan(0);
  expect(await rendered(page, 'tl-transit-line')).toBe(0);
  // Not dashed, semi-transparent, about 5.5 px wide at zoom 16.
  const paint = await page.evaluate(() => {
    const m = (window as unknown as { __tlMap: { getPaintProperty(l: string, p: string): unknown } }).__tlMap;
    return { dash: m.getPaintProperty('tl-transit-tunnel', 'line-dasharray'), opacity: m.getPaintProperty('tl-transit-line', 'line-opacity') };
  });
  expect(paint.dash).toBeUndefined();
  expect(paint.opacity).toBeGreaterThanOrEqual(0.5);
  expect(paint.opacity).toBeLessThanOrEqual(0.6);
  // Under the style's names (its first symbol layer), the stations over them.
  const order = await page.evaluate(() => {
    const m = (window as unknown as { __tlMap: { getStyle(): { layers: { id: string; type: string }[] } } }).__tlMap;
    const layers = m.getStyle().layers;
    const firstSymbol = layers.findIndex((l) => l.type === 'symbol' && !l.id.startsWith('tl-'));
    const at = (id: string) => layers.findIndex((l) => l.id === id);
    return { firstSymbol, line: at('tl-transit-line'), tunnel: at('tl-transit-tunnel'), station: at('tl-station') };
  });
  expect(order.firstSymbol).toBeGreaterThan(0);
  expect(order.tunnel).toBeLessThan(order.line);
  expect(order.line).toBeLessThan(order.firstSymbol);
  expect(order.station).toBeGreaterThan(order.firstSymbol);
});

test('web: a pointer over a place of the base map that a click would add, the map’s grab elsewhere and back', async ({ page }) => {
  await serveMockTiles(page);
  await openMap(page);
  await collapseFilters(page);
  await jump(page, CAFE.lat, CAFE.lon, 17.5);
  await expect.poll(() => rendered(page, 'tl-poi-dot')).toBeGreaterThanOrEqual(2);
  const cursor = () => page.evaluate(() => getComputedStyle((window as unknown as { __tlMap: { getCanvas(): HTMLElement } }).__tlMap.getCanvas()).cursor);
  const hover = async (lat: number, lon: number) => {
    const { x, y } = await mapPoint(page, lat, lon);
    // Two steps: a real move over the canvas.
    await page.mouse.move(x - 2, y - 2);
    await page.mouse.move(x, y);
  };
  await hover(CAFE.lat - 0.0004, CAFE.lon + 0.0003);
  await expect.poll(cursor).toBe('grab');
  await hover(CAFE.lat, CAFE.lon);
  await expect.poll(cursor).toBe('pointer');
  await hover(CAFE.lat - 0.0004, CAFE.lon + 0.0003);
  await expect.poll(cursor).toBe('grab');
  // Our pins are buttons with a pointer of their own.
  await jump(page, 48.8628, 2.3618, 16);
  const pin = page.locator('[data-pin-id]').first();
  await expect(pin).toBeAttached();
  expect(await pin.evaluate((e) => getComputedStyle(e).cursor)).toBe('pointer');
});

test('a tap on a shop of the base map opens its add form at once; elsewhere a tap or a long press is unchanged', async ({ page }) => {
  await serveMockTiles(page);
  await openMap(page);
  await collapseFilters(page);
  await jump(page, CAFE.lat, CAFE.lon, 17.5);
  // Drawn from the tiles: the places, their glyphs, the drinking water.
  await expect.poll(() => rendered(page, 'tl-poi-dot')).toBeGreaterThanOrEqual(2);
  await expect.poll(() => rendered(page, 'tl-water')).toBe(1);

  await tapMap(page, CAFE.lat, CAFE.lon);
  await expect(page).toHaveURL(/\/add\?.*poi=1/);
  const form = page.getByTestId('add-form');
  await expect(form).toBeVisible();
  await expect(form).toContainText(CAFE.name);
  await expect(page).toHaveURL(new RegExp(`osm=node%2F${CAFE.id}`));
  // A place of the base map: "OpenStreetMap – Google Maps", both links.
  await expect(form.getByTestId('add-osm-link')).toHaveText('OpenStreetMap');
  await expect(form.getByTestId('card-google-discreet')).toHaveText('Google Maps');
  // No list of the places around to wait for.
  await expect(page.getByTestId('drop-point')).toHaveCount(0);
  await expect(page.getByTestId('save-place')).toBeEnabled();
  // Back: the map again.
  await page.getByTestId('back').click();
  await expect(page.getByTestId('map')).toBeVisible();
  await expect(page).not.toHaveURL(/\/add/);

  // A tap on an empty spot does not add anything; a long press still lists the places around.
  await jump(page, CAFE.lat, CAFE.lon, 17.5);
  const empty = { lat: CAFE.lat - 0.0004, lon: CAFE.lon + 0.0003 };
  await tapMap(page, empty.lat, empty.lon);
  await expect(page).not.toHaveURL(/\/add/);
  await longPressMap(page, empty.lat, empty.lon);
  await expect(page.getByTestId('drop-point')).toHaveText('Create a point here');
  await page.getByTestId('back').click();
  await expect(page).not.toHaveURL(/\/add/);

  // A shop without an OSM id in its tile: its form too, named, saved as a place of its own if no match.
  await jump(page, BOOKS.lat, BOOKS.lon, 17.5);
  await expect.poll(() => rendered(page, 'tl-poi-dot')).toBeGreaterThanOrEqual(1);
  await tapMap(page, BOOKS.lat, BOOKS.lon);
  await expect(page.getByTestId('add-form')).toContainText(BOOKS.name);
  await page.getByTestId('save-place').click();
  await expect(page).not.toHaveURL(/\/add/);
  await expect(page.locator(`[data-pin-id][aria-label="${BOOKS.name}"]`)).toBeAttached();
});

test('inside one of my zones: a tap on a place of the base map adds it, a tap on an empty spot opens the zone', async ({ page }) => {
  await serveMockTiles(page);
  await openMap(page);
  // A zone of mine around the café (drawn by points; the drawing map takes every tap as a corner).
  await page.getByTestId('open-add').click();
  await page.getByTestId('open-new-zone').click();
  await expect(page.getByTestId('zone-panel')).toBeVisible();
  // The panel covers the lower half of a phone: draw in the upper half.
  await jump(page, 48.8572, 2.3567, 15.4);
  const corners: [number, number][] = [
    [48.8592, 2.3543],
    [48.8592, 2.3592],
    [48.8569, 2.3592],
    [48.8569, 2.3543],
  ];
  for (const [lat, lon] of [...corners, corners[0]!]) await tapMap(page, lat, lon);
  await page.getByTestId('zone-next').click();
  await page.getByTestId('zone-name').fill('Around the café');
  await page.getByTestId('zone-save').click();
  const card = page.getByTestId('zone-card');
  await expect(card).toBeVisible();
  await page.getByTestId('card-close').click();
  await expect(card).toBeHidden();
  await collapseFilters(page);

  // The café of the base map, inside the zone: its add form, not the zone.
  await jump(page, CAFE.lat, CAFE.lon, 17.5);
  await expect.poll(() => rendered(page, 'tl-poi-dot')).toBeGreaterThanOrEqual(2);
  await expect.poll(() => rendered(page, 'tl-fill')).toBeGreaterThanOrEqual(1);
  await tapMap(page, CAFE.lat, CAFE.lon);
  await expect(page).toHaveURL(/\/add\?.*poi=1/);
  await expect(page.getByTestId('add-form')).toContainText(CAFE.name);
  await page.getByTestId('back').click();
  await expect(page).not.toHaveURL(/\/add/);

  // An empty spot inside the zone: the zone.
  await jump(page, CAFE.lat, CAFE.lon, 17.5);
  await expect.poll(() => rendered(page, 'tl-fill')).toBeGreaterThanOrEqual(1);
  await tapMap(page, CAFE.lat - 0.0004, CAFE.lon + 0.0003);
  await expect(card).toBeVisible();
  await expect(card).toContainText('Around the café');
  await expect(page).not.toHaveURL(/\/add/);
});

test('a place of the base map that is one of my places is not drawn twice', async ({ page }) => {
  await serveMockTiles(page);
  await openMap(page);
  await collapseFilters(page);
  // Not linked to OSM: a similar name within 40 m.
  await jump(page, 48.8628, 2.3618, 17.5);
  await expect.poll(() => renderedIds(page, 'tl-poi-dot')).toEqual([9_000_000_051]);
  // Linked to OSM: by its id, once saved.
  await jump(page, CAFE.lat, CAFE.lon, 17.5);
  await expect.poll(() => renderedIds(page, 'tl-poi-dot')).toContain(CAFE.id * 10 + 1);
  await tapMap(page, CAFE.lat, CAFE.lon);
  await page.getByTestId('save-place').click();
  await expect(page).not.toHaveURL(/\/add/);
  await expect(page.locator(`[data-pin-id="osm:node/${CAFE.id}"]`)).toBeAttached();
  await expect.poll(() => renderedIds(page, 'tl-poi-dot')).not.toContain(CAFE.id * 10 + 1);
});

test('custom style: https only, checked before use', async ({ page }) => {
  await page.route('https://tiles.example.org/**', (r) => fulfillOpenFreeMap(r, false, omtStyle('custom-test', false)));
  await openMapSettings(page);
  await page.getByTestId('settings-basemap').getByRole('radio', { name: 'Custom style' }).click();
  await page.getByTestId('settings-custom-url').fill('http://tiles.example.org/style.json');
  await page.getByTestId('settings-custom-use').click();
  await expect(page.getByTestId('basemap-problem')).toContainText('https://');
  await page.getByTestId('settings-custom-url').fill('https://tiles.example.org/style.json');
  await page.getByTestId('settings-custom-use').click();
  await expect(page.getByTestId('settings-basemap-current')).toContainText('In use: Custom style');
  await openMap(page);
  await expect.poll(() => mapStyleName(page)).toBe('custom-test');
  await expect(page.getByTestId('map-attribution')).toContainText('© OpenStreetMap contributors');
});
