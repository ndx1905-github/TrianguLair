/**
 * Linking my places to OpenStreetMap in bulk (the list's selection, Settings › My places), the
 * review of the places not linked (list and one by one, kept on the device), the cuisine sub-tags
 * of the restaurants linked, and the card's photos of a linked museum: only the Wikimedia Commons
 * image its Wikidata item gives, never a street-level picture. The OSM services are answered
 * here (`triangulair:e2e.osmLive`, as local-search.spec.ts).
 */
import type { Locator, Page, Route } from '@playwright/test';

import { autostart, collapseFilters, expect, jump, manageCard, openMap, openPin, savedOnDevice, test } from './helpers';
import { encodeTile, type MockFeature } from './mvt';

const CORS = { 'access-control-allow-origin': '*' };
const OVERPASS = /^https:\/\/(overpass-api\.de|overpass\.private\.coffee|ovp\.dresel\.systems)\//;

interface El {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
  tags: Record<string, string>;
}

/** OpenStreetMap around some of the sample places (src/data/demo.ts). */
const ELEMENTS: El[] = [
  // Du Pain et des Idées, Le Comptoir du Relais, Musée d’Orsay: one clear match each.
  { type: 'node', id: 9_100_000_001, lat: 48.87131, lon: 2.36332, tags: { shop: 'bakery', name: 'Du Pain et des Idées' } },
  { type: 'node', id: 9_100_000_002, lat: 48.85192, lon: 2.33882, tags: { amenity: 'restaurant', name: 'Le Comptoir du Relais', cuisine: 'french;regional' } },
  {
    type: 'node',
    id: 9_100_000_003,
    lat: 48.86002,
    lon: 2.32662,
    tags: {
      tourism: 'museum',
      name: 'Musée d’Orsay',
      wikidata: 'Q23402',
      // Street-level pictures and a category: never shown on the card.
      image: 'https://images.mapillary.com/abc/thumb-2048.jpg',
      mapillary: '123456',
      wikimedia_commons: 'Category:Musée d’Orsay',
    },
  },
  // Le Baron Rouge: two candidates, a choice to make.
  { type: 'node', id: 9_100_000_006, lat: 48.84964, lon: 2.37824, tags: { amenity: 'bar', name: 'Le Baron Rouge', opening_hours: 'Tu-Su 10:00-22:00', website: 'https://www.example.org/baron' } },
  { type: 'node', id: 9_100_000_016, lat: 48.84985, lon: 2.37848, tags: { amenity: 'bar', name: 'Baron Rouge' } },
  // Philharmonie de Paris: only the city's name in common with a kebab 60 m away. Never a match
  // (it was a confident one before), only a place nearby.
  { type: 'node', id: 9_100_000_021, lat: 48.8918, lon: 2.39472, tags: { amenity: 'fast_food', name: 'Paris Kebab', 'addr:city': 'Paris' } },
];

interface Net {
  bbox: string[];
  all: string[];
}

async function prepare(page: Page): Promise<Net> {
  const net: Net = { bbox: [], all: [] };
  await page.addInitScript(() => localStorage.setItem('triangulair:e2e.osmLive', '1'));
  page.on('request', (r) => net.all.push(r.url()));
  await page.route(OVERPASS, async (r: Route) => {
    const body = decodeURIComponent((r.request().postData() ?? '').replace(/\+/g, ' '));
    const wanted = [...body.matchAll(/(node|way|rel)\(id:([\d,]+)\)/g)].flatMap((m) => m[2]!.split(',').map(Number));
    if (wanted.length > 0) {
      const els = ELEMENTS.filter((e) => wanted.includes(e.id));
      // Not ours (the fixture places' monthly check): the server is busy.
      if (els.length === 0) return r.fulfill({ status: 504, headers: CORS, body: 'busy' });
      return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ elements: els }) });
    }
    net.bbox.push(body);
    return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ elements: ELEMENTS }) });
  });
  await page.route('https://photon.komoot.io/**', (r) =>
    r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: [] }) }),
  );
  await page.route('https://www.wikidata.org/**', (r) =>
    r.fulfill({
      status: 200,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify({ entities: { Q23402: { claims: { P18: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: 'Orsay test hall.jpg' } } }] } } } }),
    }),
  );
  await page.route('https://commons.wikimedia.org/**', (r) =>
    r.fulfill({
      status: 200,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify({
        query: {
          pages: [
            {
              title: 'File:Orsay test hall.jpg',
              imageinfo: [
                {
                  url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Orsay_test_hall.jpg',
                  thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Orsay_test_hall.jpg/480px-Orsay_test_hall.jpg',
                  descriptionurl: 'https://commons.wikimedia.org/wiki/File:Orsay_test_hall.jpg',
                  mime: 'image/jpeg',
                  extmetadata: { Artist: { value: 'Jeanne Exemple' }, LicenseShortName: { value: 'CC BY-SA 4.0' } },
                },
              ],
            },
          ],
        },
      }),
    }),
  );
  return net;
}

async function openList(page: Page): Promise<void> {
  await page.goto(autostart('/list'));
  await expect(page.getByTestId('row-Le Baron Rouge')).toBeVisible({ timeout: 30_000 });
}

test('the list’s selection: link the confident matches in one action, undo, link again, add the cuisines', async ({ page }) => {
  const net = await prepare(page);
  await openList(page);
  await page.getByTestId('list-select').click();
  for (const name of ['Du Pain et des Idées', 'Le Comptoir du Relais', 'Le Baron Rouge', 'Jardin du Luxembourg']) await page.getByTestId(`row-${name}`).click();
  await page.getByTestId('bulk-osm-link').click();

  await expect(page.getByTestId('osm-link-count')).toHaveText('4 selected places are not linked to OpenStreetMap.');
  await page.getByTestId('osm-link-start').click();
  const summary = page.getByTestId('osm-link-summary');
  await expect(summary).toBeVisible();
  await expect(summary.getByTestId('osm-link-confident')).toHaveText('2 confident matches');
  await expect(summary.getByTestId('osm-link-doubtful')).toHaveText('1 to check (several candidates)');
  await expect(summary.getByTestId('osm-link-none')).toHaveText('1 not found');
  await expect(summary.getByTestId('osm-link-match-Du Pain et des Idées')).toContainText('→ Du Pain et des Idées');
  await expect(summary.getByTestId('osm-link-shared-Du Pain et des Idées')).toHaveText('shared words: pain, idees');
  // Done (the second pass, a Photon search by name for the places not found, has run too).
  await expect(page.getByTestId('osm-link-again')).toBeVisible();
  // Each confident match is ticked; an unticked one is not linked.
  await expect(page.getByTestId('osm-link-confirm')).toHaveText('Link the 2 selected matches');
  const relais = page.getByTestId('osm-link-check-Le Comptoir du Relais');
  await expect(relais).toHaveAttribute('aria-checked', 'true');
  await relais.click();
  await expect(relais).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('osm-link-confirm')).toHaveText('Link the 1 selected match');
  await relais.click();
  // The four places in one batched bbox query: named elements, then only the kinds of places.
  expect(net.bbox.length).toBe(1);
  expect(net.bbox[0]).toContain(')->.n;');
  expect(net.bbox[0]).not.toContain('natural');

  await page.getByTestId('osm-link-confirm').click();
  await expect(page.getByTestId('osm-link-done')).toContainText('2 places linked to OpenStreetMap.');
  // The links just made, each with its own "Undo", and "Undo all".
  await expect(page.getByTestId('osm-link-linked-Le Comptoir du Relais')).toContainText('Le Comptoir du Relais → Le Comptoir du Relais');
  await page.getByTestId('osm-link-undo-Du Pain et des Idées').click();
  await expect(page.getByTestId('osm-link-undone')).toContainText('Undone: 1 place is back to your own point.');
  await expect(page.getByTestId('osm-link-done')).toContainText('1 place linked to OpenStreetMap.');
  await expect(page.getByTestId('osm-link-linked-Du Pain et des Idées')).toHaveCount(0);
  await page.getByTestId('osm-link-undo').click();
  await expect(page.getByTestId('osm-link-undone')).toContainText('Undone: 1 place is back to your own point.');
  await expect(page.getByTestId('osm-link-count')).toHaveText('4 selected places are not linked to OpenStreetMap.');

  // Again, and this time it stays: only the two places unlinked are searched again (the others
  // keep their result), and the cells answered before are kept on the device, so the servers are
  // not asked again.
  await expect(page.getByTestId('osm-link-retry')).toHaveText('Retry the 2 not checked');
  await page.getByTestId('osm-link-retry').click();
  await expect(page.getByTestId('osm-link-again')).toBeVisible();
  expect(net.bbox.length).toBe(1);
  await page.getByTestId('osm-link-confirm').click();
  await expect(page.getByTestId('osm-link-done')).toContainText('2 places linked to OpenStreetMap.');
  await expect(page.getByTestId('osm-link-count')).toHaveText('2 selected places are not linked to OpenStreetMap.');

  // The restaurant linked has a cuisine on OpenStreetMap ("french;regional"): listed with a check
  // box for it and one per cuisine, nothing ticked; only the ticked cuisine is added.
  await page.getByTestId('cuisine-bulk-offer').click();
  const row = page.getByTestId('cuisine-bulk-row-Le Comptoir du Relais');
  await expect(row).toContainText('Under “Restaurant”:');
  const french = row.getByRole('checkbox', { name: 'French (new)' });
  const regional = row.getByRole('checkbox', { name: 'Regional (new)' });
  await expect(french).toHaveAttribute('aria-checked', 'false');
  await expect(regional).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('cuisine-bulk-confirm')).toHaveText('Add');
  // The restaurant's box ticks both, ticking it again none; "Select all" ticks everything.
  await page.getByTestId('cuisine-bulk-place-Le Comptoir du Relais').click();
  await expect(regional).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('cuisine-bulk-place-Le Comptoir du Relais').click();
  await expect(french).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('cuisine-bulk-all').click();
  await expect(french).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('cuisine-bulk-all').click();
  await expect(french).toHaveAttribute('aria-checked', 'false');
  await french.click();
  await expect(page.getByTestId('cuisine-bulk-place-Le Comptoir du Relais')).toHaveAttribute('aria-checked', 'mixed');
  await page.getByTestId('cuisine-bulk-confirm').click();
  await expect(page.getByTestId('cuisine-bulk-done')).toHaveText('Cuisines added to 1 restaurant.');

  // Its card: the OpenStreetMap place, my tags kept, only the ticked sub-tag there.
  await page.waitForTimeout(1500); // the database file is written after a short debounce
  await page.goto(autostart('/place/osm%3Anode%2F9100000002'));
  const card = page.getByTestId('place-card');
  await expect(card).toContainText('Le Comptoir du Relais');
  await expect(card.getByTestId('card-tag-French')).toBeVisible();
  await expect(card.getByTestId('card-tag-Regional')).toHaveCount(0);
});

/** The bboxes of an Overpass bulk query (`nwr(s,w,n,e)`). */
const bboxesOf = (body: string) =>
  [...body.matchAll(/nwr\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/g)].map((m) => ({ s: Number(m[1]), w: Number(m[2]), n: Number(m[3]), e: Number(m[4]) }));
const BARON = { lat: 48.8496, lon: 2.3782 };
const holdsBaron = (b: { s: number; w: number; n: number; e: number }) => BARON.lat >= b.s && BARON.lat <= b.n && BARON.lon >= b.w && BARON.lon <= b.e;

test('servers failing for some places: retry only those, the counts update; opened again, the results are kept; each line of the summary opens its places', async ({ page }) => {
  const net = await prepare(page);
  // Every Overpass server fails (504) for the queries holding Le Baron Rouge, until it is back.
  let down = true;
  await page.route(OVERPASS, async (r: Route) => {
    const body = decodeURIComponent((r.request().postData() ?? '').replace(/\+/g, ' '));
    if (down && bboxesOf(body).some(holdsBaron)) return r.fulfill({ status: 504, headers: CORS, body: 'Gateway Timeout' });
    return r.fallback();
  });
  await openList(page);
  await page.getByTestId('list-select').click();
  for (const name of ['Du Pain et des Idées', 'Le Comptoir du Relais', 'Le Baron Rouge', 'Jardin du Luxembourg']) await page.getByTestId(`row-${name}`).click();
  await page.getByTestId('bulk-osm-link').click();
  await page.getByTestId('osm-link-start').click();

  // The first try, then the patient one: Le Baron Rouge could not be checked (never "not found").
  const summary = page.getByTestId('osm-link-summary');
  await expect(page.getByTestId('osm-link-again')).toBeVisible({ timeout: 60_000 });
  await expect(summary.getByTestId('osm-link-confident')).toHaveText('2 confident matches');
  await expect(summary.getByTestId('osm-link-doubtful')).toHaveText('0 to check (several candidates)');
  await expect(summary.getByTestId('osm-link-none')).toHaveText('1 not found');
  await expect(summary.getByTestId('osm-link-failed')).toHaveText('1 could not be checked: search again later');
  await expect(page.getByTestId('osm-link-retry')).toHaveText('Retry the 1 not checked');

  // Retry: only Le Baron Rouge is asked, one bbox per query; the counts update.
  down = false;
  const before = net.bbox.length;
  await page.getByTestId('osm-link-retry').click();
  await expect(summary.getByTestId('osm-link-doubtful')).toHaveText('1 to check (several candidates)');
  await expect(summary.getByTestId('osm-link-failed')).toHaveCount(0);
  await expect(summary.getByTestId('osm-link-confident')).toHaveText('2 confident matches');
  await expect(summary.getByTestId('osm-link-none')).toHaveText('1 not found');
  await expect(page.getByTestId('osm-link-retry')).toHaveCount(0);
  const retried = net.bbox.slice(before);
  expect(retried.length).toBeGreaterThan(0);
  for (const body of retried) expect(bboxesOf(body).every(holdsBaron)).toBe(true);

  // Opened again: the last search's results, kept on this device; nothing asked.
  await savedOnDevice(page);
  const asked = net.bbox.length;
  await page.reload();
  await expect(page.getByTestId('osm-link-last-run')).toContainText('Last search:', { timeout: 30_000 });
  await expect(summary.getByTestId('osm-link-confident')).toHaveText('2 confident matches');
  await expect(summary.getByTestId('osm-link-doubtful')).toHaveText('1 to check (several candidates)');
  await expect(summary.getByTestId('osm-link-none')).toHaveText('1 not found');
  await expect(page.getByTestId('osm-link-start')).toHaveCount(0);
  await expect(page.getByTestId('osm-link-retry')).toHaveCount(0);
  await expect(page.getByTestId('osm-link-retry-none')).toHaveText('Search again the 1 not found');
  expect(net.bbox.length).toBe(asked);

  // "1 to check": the review shows only that place; "Review one by one" opens it.
  await summary.getByTestId('osm-link-doubtful-open').click();
  await expect(page.getByTestId('osm-review-show-doubtful')).toHaveAttribute('aria-checked', 'true');
  const list = page.getByTestId('osm-review-list');
  await expect(list.locator('[data-testid^="osm-review-row-"]')).toHaveCount(1);
  await expect(list.getByTestId('osm-review-row-Le Baron Rouge')).toContainText('Baron Rouge');
  await page.getByTestId('osm-review-one-by-one').click();
  await expect(page.getByTestId('osm-review-card').getByTestId('osm-review-name')).toHaveText('Le Baron Rouge');
  await expect(page.getByTestId('osm-review-position')).toHaveText('1 of 1');

  // "1 not found": that place, "Search by name" (nothing either), "Keep all as my points", undo.
  await page.goBack();
  await summary.getByTestId('osm-link-none-open').click();
  await expect(page.getByTestId('osm-review-show-none')).toHaveAttribute('aria-checked', 'true');
  await expect(list.locator('[data-testid^="osm-review-row-"]')).toHaveCount(1);
  await page.getByTestId('osm-review-search-name-Jardin du Luxembourg').click();
  await expect(page.getByTestId('osm-review-name-result-Jardin du Luxembourg')).toHaveText('Nothing on OpenStreetMap by this name nearby either');
  await page.getByTestId('osm-review-keep-all').click();
  await expect(page.getByTestId('osm-review-kept-all')).toContainText('1 place kept as your own point.');
  await expect(list.getByTestId('osm-review-row-Jardin du Luxembourg')).toHaveCount(0);
  await page.getByTestId('osm-review-kept-undo').click();
  await expect(list.getByTestId('osm-review-row-Jardin du Luxembourg')).toBeVisible();

  // The confident matches: their list.
  await page.goBack();
  await summary.getByTestId('osm-link-confident-open').click();
  await expect(page.getByTestId('osm-review-show-confident')).toHaveAttribute('aria-checked', 'true');
  await expect(list.locator('[data-testid^="osm-review-row-"]')).toHaveCount(2);
  await expect(list.getByTestId('osm-review-row-Du Pain et des Idées')).toBeVisible();

  // The list of my places leads to the places to check too.
  await page.goto(autostart('/list'));
  await page.getByTestId('list-osm-review').click();
  await expect(page.getByTestId('osm-review-show-doubtful')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('osm-review-list').getByTestId('osm-review-row-Le Baron Rouge')).toBeVisible();
});

test('busy servers: a 429, a server the browser cannot reach (CORS), a 504: "busy, retrying", never "offline", and the places are found', async ({ page }) => {
  const calls: string[] = [];
  await page.addInitScript(() => localStorage.setItem('triangulair:e2e.osmLive', '1'));
  let dresel = 0;
  await page.route(OVERPASS, async (r: Route) => {
    const url = r.request().url();
    const body = decodeURIComponent((r.request().postData() ?? '').replace(/\+/g, ' '));
    if (/\(id:/.test(body)) return r.fulfill({ status: 504, headers: CORS, body: 'busy' });
    calls.push(url);
    if (url.startsWith('https://overpass-api.de/')) {
      if (url.endsWith('/status')) return r.fulfill({ status: 200, headers: CORS, contentType: 'text/plain', body: 'Rate limit: 2\nSlot available after: 2026-12-06T10:00:30Z, in 30 seconds.\n' });
      return r.fulfill({ status: 429, headers: CORS, body: 'Too Many Requests' });
    }
    // The browser refuses this one's answer (no CORS header), as a server gone would be.
    if (url.startsWith('https://overpass.private.coffee/')) return r.abort('failed');
    // The third one is busy once, then answers (slowly).
    if (dresel++ === 0) return r.fulfill({ status: 504, headers: CORS, body: 'Gateway Timeout' });
    await new Promise((res) => setTimeout(res, 1500));
    return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ elements: ELEMENTS }) });
  });
  await page.route('https://photon.komoot.io/**', (r) =>
    r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: [] }) }),
  );
  await openList(page);
  await page.getByTestId('list-select').click();
  for (const name of ['Du Pain et des Idées', 'Le Comptoir du Relais']) await page.getByTestId(`row-${name}`).click();
  await page.getByTestId('bulk-osm-link').click();
  await page.getByTestId('osm-link-start').click();
  await expect(page.getByTestId('osm-link-network')).toContainText(/busy/);
  await expect(page.getByTestId('osm-link-summary').getByTestId('osm-link-confident')).toHaveText('2 confident matches');
  await expect(page.getByTestId('osm-link-again')).toBeVisible();
  await expect(page.getByText(/offline/i)).toHaveCount(0);
  // The busy main server was asked when its next slot frees; the unreachable one was left aside.
  expect(calls).toContain('https://overpass-api.de/api/status');
  expect(calls.filter((u) => u.startsWith('https://overpass.private.coffee/')).length).toBeLessThanOrEqual(1);
});

test('review the places not linked: in a list, then one by one; kept on the device; the card shows no street-level picture', async ({ page }) => {
  const net = await prepare(page);
  await page.goto(autostart('/settings/advanced'));
  await page.getByTestId('settings-osm-link').click();
  await expect(page.getByTestId('osm-link-count')).toHaveText(/^\d+ of your places are not linked to OpenStreetMap\.$/);
  await page.getByTestId('osm-link-start').click();
  await expect(page.getByTestId('osm-link-confident')).toHaveText('3 confident matches');
  await page.getByTestId('osm-link-review').click();

  // The list: the place with a choice to make first, the others "Nothing found".
  const list = page.getByTestId('osm-review-list');
  await expect(list.getByTestId('osm-review-row-Le Baron Rouge')).toContainText('Baron Rouge');
  await expect(list.getByTestId('osm-review-row-Jardin du Luxembourg')).toContainText('Nothing found on OpenStreetMap');
  await list.getByTestId('osm-review-row-Jardin du Luxembourg').click();
  await list.getByTestId('osm-review-row-Sacré-Cœur steps').click();
  await page.getByTestId('osm-review-bulk-keep').click();
  await expect(list.getByTestId('osm-review-row-Jardin du Luxembourg')).toHaveCount(0);
  await expect(page.getByTestId('osm-review-progress')).toContainText('2 kept as your own points');
  await list.getByTestId('osm-review-row-Musée d’Orsay').click();
  await expect(page.getByTestId('osm-review-bulk-link')).toHaveText('Link to the suggestion (1)');
  await page.getByTestId('osm-review-bulk-link').click();
  await expect(page.getByTestId('osm-review-done')).toContainText('1 place linked to OpenStreetMap.');
  await expect(list.getByTestId('osm-review-row-Musée d’Orsay')).toHaveCount(0);

  // One by one: Le Baron Rouge and its two candidates on a small map.
  await page.getByTestId('osm-review-mode').getByText('One by one').click();
  const card = page.getByTestId('osm-review-card');
  await expect(card.getByTestId('osm-review-name')).toHaveText('Le Baron Rouge');
  await expect(card.getByTestId('osm-review-map')).toBeVisible();
  const first = await card.getByTestId('osm-review-chosen').textContent();
  await card.getByTestId('osm-review-another').click();
  await expect(card.getByTestId('osm-review-chosen')).not.toHaveText(first!);
  await expect(card.getByTestId('osm-review-chosen')).toContainText('% similar');
  await card.getByTestId('osm-review-link').click();
  await expect(page.getByTestId('osm-review-done')).toContainText('1 place linked to OpenStreetMap.');
  await expect(card.getByTestId('osm-review-name')).not.toHaveText('Le Baron Rouge');
  const next = await card.getByTestId('osm-review-name').textContent();
  await card.getByTestId('osm-review-next').click();
  await expect(card.getByTestId('osm-review-name')).not.toHaveText(next!);
  await card.getByTestId('osm-review-keep').click();
  await expect(page.getByTestId('osm-review-progress')).toContainText('3 kept as your own points');

  // Kept on this device: after a reload, the same review.
  await page.waitForTimeout(1500);
  await page.goto(autostart('/osm-review'));
  await expect(page.getByTestId('osm-review-progress')).toContainText('3 kept as your own points');
  await expect(page.getByTestId('osm-review-row-Jardin du Luxembourg')).toHaveCount(0);
  await expect(page.getByTestId('osm-review-row-Le Baron Rouge')).toHaveCount(0);

  // The museum linked: its card shows the image of its Wikidata item, credited; no street-level
  // picture (its image= is a Mapillary one), no category browsing.
  await page.goto(autostart('/place/osm%3Anode%2F9100000003'));
  const place = page.getByTestId('place-card');
  await expect(place.getByTestId('photos')).toBeVisible();
  await expect(place.getByTestId('photo-credit')).toHaveText('Photo: Jeanne Exemple, CC BY-SA 4.0, via Wikimedia Commons');
  await expect(place.getByTestId('photo-origin')).toHaveText('Image of its Wikidata item');
  expect(net.all.some((u) => /wikidata\.org/.test(u))).toBe(true);
  expect(net.all.filter((u) => /mapillary|panoramax|kartaview|openstreetcam/i.test(u))).toEqual([]);
  expect(net.all.filter((u) => u.includes('categorymembers'))).toEqual([]);
});

/** The review map's test hook: where it is (`data-center`) and where it was asked to fit (`data-fit-center`). */
async function reviewMapAt(map: Locator): Promise<{ placeId: string | null; center: [number, number] | null; fit: [number, number] | null }> {
  const pair = (v: string | null) => (v ? (v.split(',').map(Number) as [number, number]) : null);
  return { placeId: await map.getAttribute('data-place-id'), center: pair(await map.getAttribute('data-center')), fit: pair(await map.getAttribute('data-fit-center')) };
}

/** The review map has moved to the camera fitted for this place (my place and its candidates). */
async function settledOn(map: Locator, placeId?: string): Promise<[number, number]> {
  await expect
    .poll(async () => {
      const m = await reviewMapAt(map);
      if (!m.center || !m.fit || (placeId && m.placeId !== placeId)) return false;
      return Math.abs(m.center[0] - m.fit[0]) < 1e-4 && Math.abs(m.center[1] - m.fit[1]) < 1e-4;
    })
    .toBe(true);
  return (await reviewMapAt(map)).center!;
}

test('review one by one: my place and the numbered candidates on the map, their details; the map follows the next place', async ({ page }) => {
  await prepare(page);
  await page.goto(autostart('/settings/advanced'));
  await page.getByTestId('settings-osm-link').click();
  await page.getByTestId('osm-link-start').click();
  await expect(page.getByTestId('osm-link-confident')).toHaveText('3 confident matches');
  await page.getByTestId('osm-link-review').click();

  // Opened from the list's row: straight to that place, one by one.
  await page.getByTestId('osm-review-open-Le Baron Rouge').click();
  const card = page.getByTestId('osm-review-card');
  await expect(card.getByTestId('osm-review-name')).toHaveText('Le Baron Rouge');
  const map = card.getByTestId('osm-review-map');
  const placeId = await map.getAttribute('data-place-id');
  // Mine: my pin with its caption; the candidates: 1 and 2, the first one shown.
  const mine = map.locator('[data-kind="mine"]');
  await expect(mine).toHaveCount(1);
  await expect(mine).toHaveAttribute('aria-label', 'Le Baron Rouge (my place)');
  await expect(mine.locator('[data-caption]')).toHaveText('Mine');
  const numbers = map.locator('[data-kind="candidate"]');
  await expect(numbers).toHaveCount(2);
  await expect(numbers.and(page.locator('[data-selected="1"]'))).toHaveAttribute('data-number', '1');
  await expect(card.getByTestId('osm-review-legend')).toContainText('My place');
  const before = await settledOn(map, placeId!);

  // The details, side by side: mine and the candidate shown.
  await expect(card.getByTestId('osm-review-mine-name')).toHaveText('Le Baron Rouge');
  await expect(card.getByTestId('osm-review-mine-position')).toContainText(/Position: 48\.\d{5}, 2\.\d{5}/);
  await expect(card.getByTestId('osm-review-mine-source')).toContainText('Added on');
  const panel = card.getByTestId('osm-review-candidate');
  await expect(panel).toHaveAttribute('data-number', '1');
  await expect(panel).toContainText('Candidate 1 of 2');
  const firstName = await panel.getByTestId('osm-review-candidate-name').textContent();

  // Tap number 2 on the map: it is shown, its details too.
  await numbers.and(page.locator('[data-number="2"]')).click();
  await expect(panel).toHaveAttribute('data-number', '2');
  await expect(panel).toContainText('Candidate 2 of 2');
  await expect(panel.getByTestId('osm-review-candidate-name')).not.toHaveText(firstName!);
  await expect(numbers.and(page.locator('[data-selected="1"]'))).toHaveAttribute('data-number', '2');
  // The dashed line to it carries the distance (when long enough on the map: 40 m here).
  await expect(map.locator('[data-kind="distance"]')).toHaveAttribute('data-text', /^\d+ m$/);
  await expect(card.getByTestId('osm-review-chosen')).toContainText(firstName === 'Le Baron Rouge' ? 'Baron Rouge' : 'Le Baron Rouge');
  // "Another candidate" goes round: back to 1, the map follows.
  await card.getByTestId('osm-review-another').click();
  await expect(panel).toHaveAttribute('data-number', '1');
  await expect(numbers.and(page.locator('[data-selected="1"]'))).toHaveAttribute('data-number', '1');
  // The one with hours and a website (OpenStreetMap's own data).
  const baron = (await panel.getAttribute('data-osm-ref')) === 'node/9100000006' ? 1 : 2;
  if (baron === 2) await numbers.and(page.locator('[data-number="2"]')).click();
  await expect(panel).toHaveAttribute('data-osm-ref', 'node/9100000006');
  await expect(panel).toContainText('Hours: Tu-Su 10:00-22:00');
  await expect(panel).toContainText('Website: example.org');
  await expect(panel.getByTestId('osm-review-candidate-osm')).toHaveAttribute('data-href', 'https://www.openstreetmap.org/node/9100000006');
  await expect(panel.getByTestId('osm-review-candidate-distance')).toContainText('from my place');

  // Next: another place, its own markers, the map moved to it.
  await card.getByTestId('osm-review-next').click();
  await expect(card.getByTestId('osm-review-name')).not.toHaveText('Le Baron Rouge');
  const nextName = (await card.getByTestId('osm-review-name').textContent())!;
  await expect(map).not.toHaveAttribute('data-place-id', placeId!);
  const nextId = (await map.getAttribute('data-place-id'))!;
  await expect(mine).toHaveAttribute('aria-label', `${nextName} (my place)`);
  // The candidates of Le Baron Rouge are gone from the map.
  for (const id of [9_100_000_006, 9_100_000_016]) await expect(map.locator(`[data-pin-id="review:cand:node/${id}"]`)).toHaveCount(0);
  const after = await settledOn(map, nextId);
  expect(Math.abs(after[0] - before[0]) + Math.abs(after[1] - before[1])).toBeGreaterThan(1e-3);
  await expect(card.getByTestId('osm-review-mine-name')).toHaveText(nextName);

  // Keep it: the next one again, the map follows once more.
  await card.getByTestId('osm-review-keep').click();
  await expect(map).not.toHaveAttribute('data-place-id', nextId);
  const third = await settledOn(map, (await map.getAttribute('data-place-id'))!);
  expect(Math.abs(third[0] - after[0]) + Math.abs(third[1] - after[1])).toBeGreaterThan(1e-3);

  // Back to the list, another row opened: the map is on that place.
  await page.getByTestId('osm-review-mode').getByText('List').click();
  await page.getByTestId('osm-review-open-Le Baron Rouge').click();
  await expect(card.getByTestId('osm-review-name')).toHaveText('Le Baron Rouge');
  const back = await settledOn(map, placeId!);
  expect(Math.abs(back[0] - before[0]) + Math.abs(back[1] - before[1])).toBeLessThan(1e-3);
});

test('a city name in common is no match; "Not this one", "Keep as my point"; check the links made and unlink a wrong one, also from the card', async ({ page }) => {
  await prepare(page);
  await openList(page);
  await page.getByTestId('list-select').click();
  for (const name of ['Du Pain et des Idées', 'Le Comptoir du Relais', 'Le Baron Rouge', 'Philharmonie de Paris']) await page.getByTestId(`row-${name}`).click();
  await page.getByTestId('bulk-osm-link').click();
  await page.getByTestId('osm-link-start').click();
  await expect(page.getByTestId('osm-link-again')).toBeVisible();
  const summary = page.getByTestId('osm-link-summary');
  // "Philharmonie de Paris" / "Paris Kebab" (60 m): not a match, not even one to check.
  await expect(summary.getByTestId('osm-link-confident')).toHaveText('2 confident matches');
  await expect(summary.getByTestId('osm-link-none')).toHaveText('1 not found');
  await expect(summary.getByTestId('osm-link-row-Philharmonie de Paris')).toHaveCount(0);

  // "Not this one": that candidate is never proposed again for that place.
  await summary.getByTestId('osm-link-refuse-Le Comptoir du Relais').click();
  await expect(summary.getByTestId('osm-link-confident')).toHaveText('1 confident match');
  await expect(summary.getByTestId('osm-link-none')).toHaveText('2 not found');
  // "Keep as my point": out of the list, left out of the next runs.
  await summary.getByTestId('osm-link-keep-Du Pain et des Idées').click();
  await expect(summary.getByTestId('osm-link-row-Du Pain et des Idées')).toHaveCount(0);
  await expect(page.getByTestId('osm-link-confirm')).toHaveCount(0);
  await page.getByTestId('osm-link-again').click();
  await expect(page.getByTestId('osm-link-again')).toBeVisible();
  await expect(summary.getByTestId('osm-link-confident')).toHaveText('0 confident matches');
  await expect(page.getByTestId('osm-link-count')).toHaveText('3 selected places are not linked to OpenStreetMap.');

  // The review: the kebab only as a place nearby, never a suggestion to link in bulk.
  await page.getByTestId('osm-link-review').click();
  const list = page.getByTestId('osm-review-list');
  const phil = list.getByTestId('osm-review-row-Philharmonie de Paris');
  await expect(phil).toContainText('Nothing found on OpenStreetMap');
  await expect(list.getByTestId('osm-review-nearby-Philharmonie de Paris')).toContainText('Places nearby, no name in common: Paris Kebab');
  await phil.click();
  await expect(page.getByTestId('osm-review-bulk-link')).toHaveText('Link to the suggestions (0)');
  await phil.click();
  // Linked by hand all the same (one by one: "Link to Paris Kebab"): a wrong link, to check later.
  await page.getByTestId('osm-review-mode').getByText('One by one').click();
  const card = page.getByTestId('osm-review-card');
  for (let i = 0; i < 6 && (await card.getByTestId('osm-review-name').textContent()) !== 'Philharmonie de Paris'; i++) await card.getByTestId('osm-review-next').click();
  await expect(card.getByTestId('osm-review-name')).toHaveText('Philharmonie de Paris');
  await expect(card.getByTestId('osm-review-chosen')).toContainText('Paris Kebab');
  await expect(card.getByTestId('osm-review-chosen')).toContainText('nearby, no name in common');
  await card.getByTestId('osm-review-link').click();
  await expect(page.getByTestId('osm-review-done')).toContainText('1 place linked to OpenStreetMap.');

  // Check my links: the wrong one first, my name → the OSM name, the distance and the reason.
  await page.waitForTimeout(1500); // the database file is written after a short debounce
  await page.goto(autostart('/osm-audit'));
  const audit = page.getByTestId('osm-audit-list');
  const wrong = audit.getByTestId('osm-audit-row-Philharmonie de Paris');
  await expect(wrong).toContainText('Philharmonie de Paris → Paris Kebab');
  await expect(audit.getByTestId('osm-audit-reason-Philharmonie de Paris')).toContainText('no word in common but a place name or a generic word');
  await expect(audit.getByTestId('osm-audit-reason-Philharmonie de Paris')).toContainText('from your point');
  await expect(audit.locator('[data-testid^="osm-audit-row-"]').first()).toHaveAttribute('data-testid', 'osm-audit-row-Philharmonie de Paris');
  await expect(page.getByTestId('osm-audit-counts')).toContainText('1 suspicious');
  // Unlink: back to my own point (its name and position before the link); undo; unlink again from its card.
  await page.getByTestId('osm-audit-unlink-Philharmonie de Paris').click();
  await expect(page.getByTestId('osm-audit-done')).toContainText('1 place is back to its own point.');
  await expect(wrong).toHaveCount(0);
  await page.getByTestId('osm-audit-undo').click();
  await expect(wrong).toBeVisible();
  await page.waitForTimeout(1500);
  await page.goto(autostart('/place/osm%3Anode%2F9100000021'));
  const place = page.getByTestId('place-card');
  await place.getByTestId('card-manage').click();
  await place.getByTestId('card-unlink').click();
  await expect(place).toContainText('Philharmonie de Paris');
  await expect(place.getByTestId('card-unlink')).toHaveCount(0);
  await page.waitForTimeout(1500);
  await page.goto(autostart('/osm-audit'));
  await expect(page.getByTestId('osm-audit-list').getByTestId('osm-audit-row-Philharmonie de Paris')).toHaveCount(0);
});

/**
 * Beta feedback: my "Fiorito" (imported) was "Nothing found on OpenStreetMap" while the base map
 * showed "Fiorito - Argentine Restaurant" 20 m away. Here my place Le Baron Rouge is renamed
 * "Fiorito", the base map's tiles hold that restaurant next to it (OpenFreeMap's ids: osm id × 10
 * + 1 for a node), and every Overpass server fails.
 */
const FIORITO_OSM = 9_100_000_099;
const TILE_FEATURES: MockFeature[] = [
  {
    layer: 'poi',
    id: FIORITO_OSM * 10 + 1,
    point: [BARON.lon, BARON.lat + 0.00018],
    properties: { name: 'Fiorito - Argentine Restaurant', class: 'restaurant', subclass: 'restaurant', rank: 1 },
  },
];

async function fioritoWorld(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('triangulair:e2e.osmLive', '1'));
  await page.route('https://tiles.openfreemap.org/planet/test/**', (r) => {
    const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(new URL(r.request().url()).pathname);
    if (!m) return r.fulfill({ status: 404 });
    return r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: encodeTile(TILE_FEATURES, Number(m[1]), Number(m[2]), Number(m[3])) });
  });
  await page.route(OVERPASS, (r) => r.fulfill({ status: 504, headers: CORS, body: 'Gateway Timeout' }));
  await page.route('https://photon.komoot.io/**', (r) =>
    r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: [] }) }),
  );
  // My place, renamed "Fiorito".
  await openMap(page);
  await openPin(page, 'local:demoplace06', BARON.lat, BARON.lon);
  const card = page.getByTestId('place-card');
  await manageCard(card);
  await card.getByTestId('name-input').fill('Fiorito');
  await card.getByTestId('name-input').press('Enter');
  await card.getByTestId('card-done').click();
  await expect(card).toContainText('Fiorito');
  await card.getByTestId('card-close').click();
  await savedOnDevice(page);
}

test('Fiorito, servers down: the review offers the base map’s restaurant next to it (from the tiles, no network)', async ({ page }) => {
  await fioritoWorld(page);
  await page.goto(autostart('/osm-review?show=failed'));
  const list = page.getByTestId('osm-review-list');
  await expect(list.getByTestId('osm-review-row-Fiorito')).toContainText('Not searched yet', { timeout: 30_000 });
  await page.getByTestId('osm-review-open-Fiorito').click();
  const card = page.getByTestId('osm-review-card');
  await expect(card.getByTestId('osm-review-name')).toHaveText('Fiorito');
  // The small map loads the tiles around it: their restaurant is the candidate.
  await expect(card.getByTestId('osm-review-chosen')).toContainText('Fiorito - Argentine Restaurant', { timeout: 20_000 });
  await expect(card.getByTestId('osm-review-candidate')).toHaveAttribute('data-osm-ref', `node/${FIORITO_OSM}`);
  await expect(card.getByTestId('osm-review-no-candidate')).toHaveCount(0);
});

test('Fiorito, servers down: the bulk tool finds it in the base map’s tiles, never "not found"', async ({ page }) => {
  await fioritoWorld(page);
  // The map shows the place's area: its tiles are loaded on the device.
  await collapseFilters(page);
  await jump(page, BARON.lat, BARON.lon, 16);
  await expect
    .poll(() =>
      page.evaluate(() => {
        type GL = { getStyle(): { sources: Record<string, { type: string }> }; querySourceFeatures(s: string, o: unknown): { properties: { name?: string } }[] };
        const m = (window as unknown as { __tlMap: GL }).__tlMap;
        const vector = Object.entries(m.getStyle().sources).filter(([, v]) => v.type === 'vector').map(([k]) => k);
        return vector.flatMap((src) => m.querySourceFeatures(src, { sourceLayer: 'poi' })).filter((f) => f.properties.name?.startsWith('Fiorito')).length;
      }),
    )
    .toBeGreaterThan(0);
  await page.getByTestId('tab-places').click();
  await page.getByTestId('list-select').click();
  for (const name of ['Fiorito', 'Jardin du Luxembourg']) await page.getByTestId(`row-${name}`).click();
  await page.getByTestId('bulk-osm-link').click();
  await page.getByTestId('osm-link-start').click();
  const summary = page.getByTestId('osm-link-summary');
  await expect(page.getByTestId('osm-link-again')).toBeVisible({ timeout: 60_000 });
  await expect(summary.getByTestId('osm-link-confident')).toHaveText('1 confident match');
  await expect(summary.getByTestId('osm-link-match-Fiorito')).toContainText('Fiorito → Fiorito - Argentine Restaurant');
  // The other place, with no answer from the servers: not checked, never "not found".
  await expect(summary.getByTestId('osm-link-none')).toHaveText('0 not found');
  await expect(summary.getByTestId('osm-link-failed')).toHaveText('1 could not be checked: search again later');
});
