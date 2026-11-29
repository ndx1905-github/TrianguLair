/**
 * Fast local search: the places around a long-pressed spot come at once from the base map's tiles
 * already loaded (mocked OpenMapTiles tiles, mvt.ts), while Overpass and Photon (answered here,
 * slow or failing: the app's OSM requests go to the network with `triangulair:e2e.osmLive`)
 * complete the list without blocking it; the map's search (my places, around here); "Link to this
 * OpenStreetMap place" on a place card.
 */
import type { Page, Route } from '@playwright/test';

import { collapseFilters, demo, expect, jump, longPressMap, manageCard, openMap, openPin, test } from './helpers';
import { encodeTile, type MockFeature } from './mvt';

const CAFE = { name: 'Café de l’Essai', lat: 48.858, lon: 2.356, id: 9_000_000_011 };
const BOOKS = { name: 'Librairie Exemple', lat: 48.8581, lon: 2.3566 };
/** Only Photon knows this one (it comes later). */
const BAKERY = { name: 'Boulangerie Essai', lat: 48.8585, lon: 2.3557, id: 9_000_000_099 };
const MARKET_TILE = { id: 9_000_000_041, lat: 48.86295, lon: 2.362 };

const FEATURES: MockFeature[] = [
  { layer: 'poi', id: CAFE.id * 10 + 1, point: [CAFE.lon, CAFE.lat], properties: { name: CAFE.name, class: 'cafe', subclass: 'cafe', rank: 1 } },
  { layer: 'poi', point: [BOOKS.lon, BOOKS.lat], properties: { name: BOOKS.name, class: 'shop', subclass: 'books', rank: 2 } },
  // The example place "Marché des Enfants Rouges" (mine, not linked to OSM) is here, 20 m off.
  { layer: 'poi', id: MARKET_TILE.id * 10 + 1, point: [MARKET_TILE.lon, MARKET_TILE.lat], properties: { name: 'Marché des Enfants Rouges', class: 'shop', subclass: 'marketplace', rank: 1 } },
];

const CORS = { 'access-control-allow-origin': '*' };
const OVERPASS = /^https:\/\/(overpass-api\.de|overpass\.private\.coffee|overpass\.kumi\.systems)\//;

interface Net {
  overpass: string[];
  photon: string[];
}

/**
 * Mocked tiles, and the OSM services from the network: Overpass's endpoints slow (the first never
 * answers in time) or failing, Photon slow (`photonMs`) with one more place.
 */
async function prepare(page: Page, photonMs = 2500): Promise<Net> {
  const net: Net = { overpass: [], photon: [] };
  await page.addInitScript(() => localStorage.setItem('triangulair:e2e.osmLive', '1'));
  await page.route('https://tiles.openfreemap.org/planet/test/**', (r) => {
    const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(new URL(r.request().url()).pathname);
    if (!m) return r.fulfill({ status: 404 });
    return r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: encodeTile(FEATURES, Number(m[1]), Number(m[2]), Number(m[3])) });
  });
  await page.route(OVERPASS, async (r: Route) => {
    const url = r.request().url();
    net.overpass.push(url);
    if (url.includes('overpass-api.de')) {
      await new Promise((res) => setTimeout(res, 20_000));
      return r.fulfill({ status: 504, headers: CORS, body: 'timeout' }).catch(() => {});
    }
    return r.fulfill({ status: 504, headers: CORS, contentType: 'text/plain', body: 'Gateway Timeout' });
  });
  await page.route('https://photon.komoot.io/**', async (r: Route) => {
    net.photon.push(r.request().url());
    await new Promise((res) => setTimeout(res, photonMs));
    const body = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [BAKERY.lon, BAKERY.lat] },
          properties: { osm_type: 'N', osm_id: BAKERY.id, osm_key: 'shop', osm_value: 'bakery', name: BAKERY.name, city: 'Paris', countrycode: 'FR' },
        },
      ],
    };
    return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
  });
  return net;
}

test('a long press: the base map’s places at once, the network’s later, nothing blocked', async ({ page }) => {
  const net = await prepare(page);
  await openMap(page);
  await collapseFilters(page);
  await jump(page, CAFE.lat, CAFE.lon, 17.5);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __tlMap: { areTilesLoaded(): boolean } }).__tlMap.areTilesLoaded())).toBe(true);

  const pressed = Date.now();
  await longPressMap(page, CAFE.lat - 0.0002, CAFE.lon + 0.0002);
  const list = page.getByTestId('candidates');
  // From the tiles: well before any service answers (Photon takes 2.5 s, Overpass never).
  await expect(list.getByTestId(`candidate-${CAFE.name}`)).toBeVisible({ timeout: 2000 });
  await expect(list.getByTestId(`candidate-${BOOKS.name}`)).toBeVisible();
  expect(Date.now() - pressed).toBeLessThan(2400);
  await expect(page.getByTestId('nearby-more')).toBeVisible();
  // "Create a point here" works meanwhile.
  await expect(page.getByTestId('drop-point')).toBeEnabled();

  // Photon's place joins the list; the footer goes; Overpass's failures say nothing.
  await expect(list.getByTestId(`candidate-${BAKERY.name}`)).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId('nearby-more')).toHaveCount(0, { timeout: 15_000 });
  await expect(list.getByTestId(`candidate-${CAFE.name}`)).toHaveCount(1);
  await expect(page.getByText(/unavailable|could not/i)).toHaveCount(0);
  // Overpass was raced on two endpoints at once; Photon's reverse geocoding with a radius in km.
  expect(new Set(net.overpass.map((u) => new URL(u).host)).size).toBe(2);
  const reverse = new URL(net.photon.find((u) => u.includes('/reverse'))!);
  expect(reverse.searchParams.get('radius')).toBe('0.15');

  // Picking a place of the tiles opens its form.
  await list.getByTestId(`candidate-${CAFE.name}`).click();
  await expect(page.getByTestId('add-form')).toContainText(CAFE.name);
});

test('the same spot again in the session: from memory, no new request', async ({ page }) => {
  const net = await prepare(page, 200);
  await openMap(page);
  await collapseFilters(page);
  await jump(page, CAFE.lat, CAFE.lon, 17.5);
  await longPressMap(page, CAFE.lat, CAFE.lon + 0.0003);
  await expect(page.getByTestId('candidates').getByTestId(`candidate-${BAKERY.name}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('nearby-more')).toHaveCount(0, { timeout: 15_000 });
  const before = net.photon.length;
  await page.getByTestId('back').click();
  await expect(page).not.toHaveURL(/\/add/);
  await longPressMap(page, CAFE.lat, CAFE.lon + 0.0003);
  await expect(page.getByTestId('candidates').getByTestId(`candidate-${BAKERY.name}`)).toBeVisible({ timeout: 2000 });
  expect(net.photon.length).toBe(before);
});

test('the map’s search: my places and the places around here', async ({ page }) => {
  const net = await prepare(page, 1500);
  await openMap(page);
  await collapseFilters(page);
  await jump(page, CAFE.lat, CAFE.lon, 17);
  await page.getByTestId('open-search').click();
  const input = page.getByTestId('map-search-input');
  await expect(input).toBeFocused();

  // Two letters: no network.
  await input.fill('Es');
  await page.waitForTimeout(700);
  expect(net.photon.length).toBe(0);

  // "Essai": the tiles' place at once, Photon's later.
  await input.fill('Essai');
  const panel = page.getByTestId('map-search');
  await expect(panel.getByTestId(`search-around-${CAFE.name}`)).toBeVisible({ timeout: 1500 });
  await expect(panel.getByTestId('search-more')).toBeVisible();
  await expect(panel.getByTestId(`search-around-${BAKERY.name}`)).toBeVisible({ timeout: 8000 });
  const api = new URL(net.photon.find((u) => u.includes('/api'))!);
  expect(api.searchParams.get('q')).toBe('Essai');
  expect(api.searchParams.get('bbox')).toBeTruthy();
  expect(api.searchParams.get('lat')).toBeTruthy();

  // One of my places: its card, there.
  await input.fill('Baron');
  await panel.getByTestId('search-mine-Le Baron Rouge').click();
  await expect(page.getByTestId('map-search')).toHaveCount(0);
  await expect(page.getByTestId('place-card')).toContainText('Le Baron Rouge');
  await page.getByTestId('card-close').click();

  // A place around here: its add form, as a tap on the base map.
  await jump(page, CAFE.lat, CAFE.lon, 17);
  await page.getByTestId('open-search').click();
  await page.getByTestId('map-search-input').fill('essai');
  await page.getByTestId('map-search').getByTestId(`search-around-${CAFE.name}`).click();
  await expect(page).toHaveURL(/\/add\?.*poi=1/);
  await expect(page.getByTestId('add-form')).toContainText(CAFE.name);
});

test('a place of mine not linked to OpenStreetMap: link it to the base map’s place, then undo', async ({ page }) => {
  await prepare(page);
  await openMap(page);
  await jump(page, 48.8628, 2.3618, 17.5);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __tlMap: { areTilesLoaded(): boolean } }).__tlMap.areTilesLoaded())).toBe(true);
  await openPin(page, demo(12), 48.8628, 2.3618);
  const card = page.getByTestId('place-card');
  await manageCard(card);
  const offer = card.getByTestId('link-osm-offer');
  await expect(offer).toHaveText('Link to Marché des Enfants Rouges (OpenStreetMap)');
  await offer.click();
  await expect(card.getByTestId('link-osm')).toContainText('My tags, comment, status');
  await card.getByTestId('link-osm-confirm').click();

  // Now on the OpenStreetMap object, at its position; my comment and status kept.
  const osmId = `osm:node/${MARKET_TILE.id}`;
  await expect(page.locator(`[data-pin-id="${osmId}"]`)).toBeAttached();
  await expect(page.locator(`[data-pin-id="${demo(12)}"]`)).toHaveCount(0);
  await expect(card.getByTestId('link-osm-done')).toContainText('Linked to “Marché des Enfants Rouges”');
  await expect(card).toContainText('Moroccan stall at the back.');

  // Undo: my place of its own again, where it was.
  await card.getByTestId('link-osm-undo').click();
  await expect(page.locator(`[data-pin-id="${demo(12)}"]`)).toBeAttached();
  await expect(page.locator(`[data-pin-id="${osmId}"]`)).toHaveCount(0);
  await expect(page.getByTestId('place-card')).toContainText('Moroccan stall at the back.');
});
