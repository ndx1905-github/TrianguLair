/**
 * Names in the Latin alphabet (Settings › Map, on by default): the base map's labels (our style,
 * a remote OpenMapTiles style, our overlays) and the OpenStreetMap names in the app (add form, pin,
 * card with the original under it), with mocked tiles holding a made-up place named in Greek.
 */
import type { Page } from '@playwright/test';

import { autostart, collapseFilters, expect, fulfillOpenFreeMap, jump, openMap, openPin, savedOnDevice, tapMap, test } from './helpers';
import { encodeTile, type MockFeature } from './mvt';

const OMT = { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } };
const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

/** A Liberty-like style whose place labels show the Latin and the local names. */
const LIBERTY = JSON.stringify({
  version: 8,
  name: 'liberty-latin-test',
  glyphs: GLYPHS,
  sources: OMT,
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#EEEEEE' } },
    { id: 'label_city', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', layout: { 'text-field': '{name:latin}\n{name:nonlatin}', 'text-font': ['Noto Sans Regular'] } },
    { id: 'housenumber', type: 'symbol', source: 'openmaptiles', 'source-layer': 'housenumber', layout: { 'text-field': '{housenumber}', 'text-font': ['Noto Sans Regular'] } },
  ],
});

/** A made-up taverna named in Greek (OpenFreeMap's ids: osm id × 10 + 1 for a node). */
const TAVERNA = { name: 'Μιρμιτζέλι', latin: 'Mirmitzeli', lat: 48.8566, lon: 2.3531, id: 9_000_000_071 };
const FEATURES: MockFeature[] = [
  {
    layer: 'poi',
    id: TAVERNA.id * 10 + 1,
    point: [TAVERNA.lon, TAVERNA.lat],
    properties: { name: TAVERNA.name, 'name:latin': TAVERNA.latin, name_int: TAVERNA.latin, class: 'restaurant', subclass: 'restaurant', rank: 1 },
  },
];

async function serveMockTiles(page: Page): Promise<void> {
  await page.route('https://tiles.openfreemap.org/planet/test/**', (r) => {
    const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(new URL(r.request().url()).pathname);
    if (!m) return r.fulfill({ status: 404 });
    return r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: encodeTile(FEATURES, Number(m[1]), Number(m[2]), Number(m[3])) });
  });
}

/** A layer's text field on the web map. */
function textField(page: Page, layer: string): Promise<unknown> {
  return page.evaluate((id) => {
    const m = (window as unknown as { __tlMap?: { getLayer(id: string): unknown; getLayoutProperty(l: string, p: string): unknown } }).__tlMap;
    return m?.getLayer(id) ? m.getLayoutProperty(id, 'text-field') : null;
  }, layer);
}

const label = (lang: string) => ['coalesce', ['get', `name:${lang}`], ['get', 'name:latin'], ['get', 'name_int'], ['get', 'name:en'], ['get', 'name']];

async function setLatin(page: Page, on: boolean, lang = 'en'): Promise<void> {
  await page.goto(autostart(`/settings/display?lang=${lang}`));
  const toggle = page.getByTestId('settings-map-latin');
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('settings-map')).toContainText(lang === 'fr' ? 'Afficher les noms en alphabet latin' : 'Show names in the Latin alphabet');
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(on));
}

test('the map’s names: the app’s language, else Latin, on every style; off: the style’s own', async ({ page }) => {
  // Our own style, in French.
  await openMap(page, '/?lang=fr');
  await expect.poll(() => textField(page, 'place-country')).toEqual(label('fr'));
  await expect.poll(() => textField(page, 'tl-poi-label')).toEqual(['step', ['zoom'], '', 16, ['coalesce', label('fr'), '']]);

  // A remote style (loaded by address): its two forms become one, its house numbers stay.
  await page.route('https://tiles.openfreemap.org/styles/liberty', (r) => fulfillOpenFreeMap(r, false, LIBERTY));
  await page.goto(autostart('/settings/display'));
  await page.getByTestId('settings-basemap').getByRole('radio', { name: 'Liberty' }).click();
  await openMap(page);
  await expect.poll(() => textField(page, 'label_city')).toEqual(label('en'));
  expect(await textField(page, 'housenumber')).toBe('{housenumber}');

  // Off: the style's own labels again.
  await setLatin(page, false);
  await openMap(page);
  await expect.poll(() => textField(page, 'label_city')).toBe('{name:latin}\n{name:nonlatin}');
});

test('OSM names: the Latin one in the add form, on the pin and the card (the original under it); off: the Greek', async ({ page }) => {
  await serveMockTiles(page);
  await openMap(page);
  await collapseFilters(page);
  await jump(page, TAVERNA.lat, TAVERNA.lon, 17.5);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const m = (window as unknown as { __tlMap: { queryRenderedFeatures(o: unknown): unknown[] } }).__tlMap;
        return m.queryRenderedFeatures({ layers: ['tl-poi-dot'] }).length;
      }),
    )
    .toBeGreaterThan(0);
  await tapMap(page, TAVERNA.lat, TAVERNA.lon);
  await expect(page.getByTestId('add-form')).toBeVisible();
  await expect(page.getByTestId('add-picked-name')).toHaveText(TAVERNA.latin);
  await expect(page.getByTestId('add-picked-original')).toHaveText(TAVERNA.name);
  await page.getByTestId('save-place').click();
  await expect(page).not.toHaveURL(/\/add/);

  const id = `osm:node/${TAVERNA.id}`;
  await expect(page.locator(`[data-pin-id="${id}"]`)).toHaveAttribute('aria-label', new RegExp(`^${TAVERNA.latin}`));
  // Saved: its card is open.
  const card = page.getByTestId('place-card');
  await expect(card.getByRole('heading')).toHaveText(TAVERNA.latin);
  await expect(card.getByTestId('card-original-name')).toHaveText(TAVERNA.name);

  // The map's search finds it by either form, and shows the Latin one. Closed and opened again
  // between the two (no reload: one right after the save could come before the place is saved on
  // the device, and the second search would not find it).
  await page.getByTestId('card-close').click();
  for (const q of ['mirmitz', 'Μιρμιτζ']) {
    await page.getByTestId('open-search').click();
    const input = page.getByTestId('map-search-input');
    await input.fill(q);
    await expect(input).toHaveValue(q);
    const row = page.getByTestId('map-search').getByTestId(`search-mine-${TAVERNA.name}`);
    await expect(row).toContainText(TAVERNA.latin);
    await expect(row).toContainText(TAVERNA.name);
    await page.getByTestId('map-search-close').click();
    await expect(page.getByTestId('map-search')).toHaveCount(0);
  }

  // Off: its own script, nothing under it (saved on the device before the reload).
  await savedOnDevice(page);
  await setLatin(page, false);
  await openMap(page);
  await expect(page.locator(`[data-pin-id="${id}"]`)).toHaveAttribute('aria-label', new RegExp(`^${TAVERNA.name}`));
  await openPin(page, id, TAVERNA.lat, TAVERNA.lon);
  await expect(page.getByTestId('place-card').getByRole('heading')).toHaveText(TAVERNA.name);
  await expect(page.getByTestId('card-original-name')).toHaveCount(0);
});
