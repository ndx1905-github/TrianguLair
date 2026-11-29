/**
 * Settings › Map (base map choice, shops and places, public toilets) on the web map. OpenFreeMap
 * is answered offline (helpers.ts: empty tiles), Jawg here; no real token is ever used (a made-up
 * one of the right shape).
 */
import type { Page } from '@playwright/test';

import { autostart, expect, fulfillOpenFreeMap, jump, mapStyleName, openMap, test } from './helpers';

const TOKEN = 'abcdefABCDEF0123456789abcdefABCDEF0123456789abcdefABCDEF01234567';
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

async function openMapSettings(page: Page): Promise<void> {
  await page.goto(autostart('/settings'));
  await expect(page.getByTestId('settings-map')).toBeVisible({ timeout: 30_000 });
}

test('default: the app’s own style, shops and toilets layers under the zones and pins', async ({ page }, testInfo) => {
  await openMap(page);
  await expect.poll(() => mapStyleName(page)).toBe('triangulair-light');
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', 'tl-poi-dot tl-poi-center tl-poi-label tl-wc tl-wc-label');
  const ids = await layerIds(page);
  // Under the zones' layers (the pins are HTML markers above the canvas).
  expect(ids.indexOf('tl-wc-label')).toBeLessThan(ids.indexOf('tl-fill'));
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
  // Muted on a third-party style: no coloured centre.
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', 'tl-poi-dot tl-poi-label tl-wc tl-wc-label');

  await openMapSettings(page);
  await page.getByTestId('settings-basemap').getByRole('radio', { name: 'Liberty' }).click();
  await expect(page.getByTestId('settings-basemap-help')).toContainText('No dark version');
  await openMap(page);
  await expect.poll(() => mapStyleName(page)).toBe('liberty-test');
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', 'tl-wc tl-wc-label');

  await openMapSettings(page);
  await page.getByTestId('settings-map-toilets').click();
  await page.getByTestId('settings-map-pois').click();
  await page.getByTestId('settings-basemap').getByRole('radio', { name: 'TrianguLair' }).click();
  await openMap(page);
  await expect.poll(() => mapStyleName(page)).toBe('triangulair-light');
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', '');
  expect(await layerIds(page)).not.toContain('tl-wc');
  // French.
  await page.goto(autostart('/settings?lang=fr'));
  await expect(page.getByTestId('settings-map')).toContainText('Afficher les toilettes publiques');
});

test('Jawg: a token of the wrong shape, a refused token, then a working one (attribution, fallback kept)', async ({ page }) => {
  let accept = false;
  const styleCalls: string[] = [];
  await page.route('https://api.jawg.io/**', (r) => {
    styleCalls.push(r.request().url());
    if (!accept) return r.fulfill({ status: 401, contentType: 'application/json', body: '{"message":"Invalid token"}' });
    return r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        version: 8,
        name: 'jawg-test',
        sources: {},
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#F1EFE9' } }],
      }),
    });
  });
  await openMapSettings(page);
  await page.getByTestId('settings-basemap').getByRole('radio', { name: 'Jawg Streets' }).click();
  await expect(page.getByTestId('settings-basemap-help')).toContainText('free Jawg account');
  await expect(page.getByTestId('settings-jawg-signup')).toBeVisible();
  // Not applied before a token is checked.
  await expect(page.getByTestId('settings-basemap-current')).toContainText('In use: TrianguLair');
  await page.getByTestId('settings-jawg-token').fill('nope');
  await page.getByTestId('settings-jawg-use').click();
  await expect(page.getByTestId('basemap-problem')).toContainText('does not look like a Jawg access token');
  await page.getByTestId('settings-jawg-token').fill(TOKEN);
  await page.getByTestId('settings-jawg-use').click();
  await expect(page.getByTestId('basemap-problem')).toContainText('Jawg refused this token');
  expect(styleCalls[0]).toBe(`https://api.jawg.io/styles/jawg-streets.json?access-token=${TOKEN}`);
  accept = true;
  await page.getByTestId('settings-jawg-use').click();
  await expect(page.getByTestId('settings-basemap-current')).toContainText('In use: Jawg Streets');
  await expect(page.getByTestId('settings-jawg-saved')).toContainText('…4567');
  // The token field is emptied; the token is never shown again in full.
  await expect(page.getByTestId('settings-jawg-token')).toHaveValue('');

  await openMap(page);
  await expect.poll(() => mapStyleName(page)).toBe('jawg-test');
  await expect(page.getByTestId('map-attribution')).toContainText('© Jawg Maps');
  await expect(page.getByTestId('map-attribution')).toContainText('OpenStreetMap contributors');
  // Not OpenMapTiles tiles: toilets would come from Overpass (from zoom 15), no places layer.
  await expect(page.getByTestId('map')).toHaveAttribute('data-overlays', '');

  // A token Jawg stops accepting: the map falls back to OpenFreeMap, credited.
  accept = false;
  await page.reload();
  await expect(page.getByTestId('map')).toHaveAttribute('data-base-map', 'fallback', { timeout: 30_000 });
  await expect(page.getByTestId('map-attribution')).toContainText('OpenFreeMap © OpenMapTiles');

  // Forget the token: back to the default.
  await openMapSettings(page);
  await page.getByTestId('settings-jawg-forget').click();
  await expect(page.getByTestId('settings-basemap-current')).toContainText('In use: TrianguLair');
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
