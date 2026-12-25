/**
 * Linking one of my places to OpenStreetMap by hand, when the automatic matching missed it: from
 * the card ("Link to OpenStreetMap…": search another name, pick on the map) and from the one-by-one
 * review (a place of the base map tapped on its small map, named or drawn without a name: found
 * again by its position and category). The link keeps my name when I choose so, is never listed as suspicious by the check of my links, and can be undone ("Unlink").
 * The OSM services and the base map's tiles are answered here (`triangulair:e2e.osmLive`).
 */
import type { Locator, Page, Route } from '@playwright/test';

import { autostart, expect, manageCard, openMap, openPin, savedOnDevice, test } from './helpers';
import { encodeTile, type MockFeature } from './mvt';

const CORS = { 'access-control-allow-origin': '*' };
const OVERPASS = /^https:\/\/(overpass-api\.de|overpass\.private\.coffee|ovp\.dresel\.systems)\//;
/** My place "Le Baron Rouge" (src/data/demo.ts), not linked to OpenStreetMap. */
const BARON = { id: 'local:demoplace06', lat: 48.8496, lon: 2.3782 };
/** "Le 10": another name, 44 m away (never proposed by the automatic matching). */
const LE10 = { type: 'node', id: 9_200_000_010, lat: BARON.lat + 0.0004, lon: BARON.lon, tags: { amenity: 'bar', name: 'Le 10', opening_hours: 'Mo-Su 18:00-02:00' } };
const CAFE = { type: 'node', id: 9_200_000_011, lat: BARON.lat - 0.0003, lon: BARON.lon + 0.0002, tags: { amenity: 'cafe', name: 'Café Témoin' } };
/** A place drawn on the base map 13 m north of my place (OpenFreeMap's id: osm id × 10 + 1). */
const DIX_OSM = 9_200_000_020;
/** A café drawn without a name (no name on OSM, no reference in the tile) 12 m south-east of my place. */
const CUP_AT = { lat: BARON.lat - 0.00008, lon: BARON.lon + 0.0001 };
const CUP = { type: 'node', id: 9_200_000_030, lat: CUP_AT.lat + 0.00001, lon: CUP_AT.lon, tags: { amenity: 'cafe' } };
const TILE_FEATURES: MockFeature[] = [
  { layer: 'poi', id: DIX_OSM * 10 + 1, point: [BARON.lon, BARON.lat + 0.00012], properties: { name: 'Chez Dix', 'name:fr': 'Chez Dix', class: 'bar', subclass: 'bar', rank: 1 } },
  { layer: 'poi', point: [CUP_AT.lon, CUP_AT.lat], properties: { class: 'cafe', subclass: 'cafe', rank: 40 } },
];

async function world(page: Page): Promise<{ nameQueries: string[]; spotQueries: string[] }> {
  const nameQueries: string[] = [];
  const spotQueries: string[] = [];
  await page.addInitScript(() => localStorage.setItem('triangulair:e2e.osmLive', '1'));
  await page.route('https://tiles.openfreemap.org/planet/test/**', (r) => {
    const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(new URL(r.request().url()).pathname);
    if (!m) return r.fulfill({ status: 404 });
    return r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: encodeTile(TILE_FEATURES, Number(m[1]), Number(m[2]), Number(m[3])) });
  });
  await page.route(OVERPASS, async (r: Route) => {
    if (r.request().method() === 'GET') return r.fulfill({ status: 200, headers: CORS, body: 'Connected as: x\n2 slots available now.\n' });
    const body = decodeURIComponent((r.request().postData() ?? '').replace(/\+/g, ' '));
    // The search by name: the accent and case insensitive regular expression.
    if (/\[~"\^\(name\|/.test(body)) {
      nameQueries.push(body);
      const els = /\[lL[^\]]*\]\[eE[^\]]*\]\.\{0,3\}10/.test(body) ? [LE10] : [];
      return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ elements: els }) });
    }
    // A place drawn without a name, found again by its position and category (no name required).
    if (/\["amenity"="cafe"\]/.test(body) && !/\[name\]/.test(body)) {
      spotQueries.push(body);
      return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ elements: [CUP] }) });
    }
    if (/\(id:/.test(body)) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ elements: [LE10, CAFE].filter((e) => body.includes(String(e.id))) }) });
    // Around my place (the places nearby, the bulk search): no name in common with mine.
    return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ elements: [LE10, CAFE] }) });
  });
  await page.route('https://photon.komoot.io/**', (r) =>
    r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: [] }) }),
  );
  return { nameQueries, spotQueries };
}

async function openPicker(page: Page): Promise<Locator> {
  await openMap(page);
  await openPin(page, BARON.id, BARON.lat, BARON.lon);
  const card = page.getByTestId('place-card');
  await manageCard(card);
  await card.getByTestId('card-manual-link').click();
  const picker = card.getByTestId('manual-link');
  await expect(picker).toBeVisible();
  return picker;
}

test('card: "Search another name" finds "Le 10" around my place; linked with my name kept; never suspicious; unlink', async ({ page }) => {
  const { nameQueries } = await world(page);
  const picker = await openPicker(page);
  await expect(picker).toContainText('Link “Le Baron Rouge” to OpenStreetMap');
  await picker.getByTestId('manual-link-mode').getByText('Search another name').click();
  const q = picker.getByTestId('manual-link-query');
  await expect(q).toHaveValue('Le Baron Rouge');
  await q.fill('LE 10');
  await picker.getByTestId('manual-link-search').click();
  const first = picker.getByTestId('manual-result-1');
  await expect(first).toContainText('Le 10');
  await expect(first).toContainText('40 m');
  expect(nameQueries.length).toBeGreaterThan(0);
  await first.click();
  const picked = picker.getByTestId('manual-link-picked');
  await expect(picked.getByTestId('manual-link-picked-name')).toHaveText('Le 10');
  await expect(picked.getByTestId('manual-link-picked-details')).toContainText('40 m from my place');
  // The names differ: "Keep my name" is the default.
  await expect(picked.getByTestId('manual-link-keep-name')).toHaveAttribute('aria-checked', 'true');
  await expect(picked.getByTestId('manual-link-keep-name')).toContainText('Keep my name “Le Baron Rouge”');
  await expect(picked.getByTestId('manual-link-confirm-text')).toContainText('Link my place to “Le 10” on OpenStreetMap?');
  await picked.getByTestId('manual-link-confirm').click();

  // My save is on the OSM place now, shown with my name; my comment stays.
  const card = page.getByTestId('place-card');
  await expect(card).toContainText('Linked to “Le Baron Rouge” (OpenStreetMap).');
  await expect(card.getByRole('heading').first()).toHaveText('Le Baron Rouge');
  await expect(card).toContainText('Oysters on Sunday morning.');
  await manageCard(card);
  await expect(card.getByTestId('card-unlink')).toBeVisible();
  await expect(card.getByTestId('card-manual-link')).toHaveText('Change the OpenStreetMap place');
  await savedOnDevice(page);

  // The check of my links: "Le Baron Rouge" → "Le 10" is no word in common, but linked by hand: kept.
  await page.goto(autostart('/osm-audit'));
  await expect(page.getByTestId('osm-audit-list')).toContainText('Le Baron Rouge → Le 10');
  await expect(page.getByTestId('osm-audit-counts')).not.toContainText('1 suspicious');

  // Unlink from the card: back to my own point.
  await page.goto(autostart(`/place/${encodeURIComponent(`osm:node/${LE10.id}`)}`));
  const again = page.getByTestId('place-card');
  await manageCard(again);
  await again.getByTestId('card-unlink').click();
  await expect(again.getByTestId('card-unlink')).toHaveCount(0);
  await expect(again).toContainText('Le Baron Rouge');
});

test('card: "Pick on the map" lists the OSM places within 150 m whatever their name; the OSM name when I choose it', async ({ page }) => {
  await world(page);
  const picker = await openPicker(page);
  const near = picker.getByTestId('manual-link-nearby');
  await expect(near).toContainText('Le 10');
  await expect(near).toContainText('Café Témoin');
  await near.getByText(/Le 10/).click();
  const picked = picker.getByTestId('manual-link-picked');
  await expect(picked).toHaveAttribute('data-osm-ref', `node/${LE10.id}`);
  await picked.getByTestId('manual-link-osm-name').click();
  await picked.getByTestId('manual-link-confirm').click();
  const card = page.getByTestId('place-card');
  await expect(card.getByRole('heading').first()).toHaveText('Le 10');
  await expect(card).toContainText('Linked to “Le 10” (OpenStreetMap).');
});

test('card: a place of the base map tapped on the picker’s map is the one picked', async ({ page }) => {
  await world(page);
  const picker = await openPicker(page);
  const map = picker.getByTestId('manual-link-map');
  await expect(map.locator('canvas')).toBeVisible();
  const box = (await map.boundingBox())!;
  // 13 m north of my place at zoom 18 (MapLibre: 512 px tiles).
  const metersPerPx = (40_075_016 * Math.cos((BARON.lat * Math.PI) / 180)) / (512 * 2 ** 18);
  const dy = (0.00012 * 111_320) / metersPerPx;
  await expect
    .poll(
      async () => {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 - dy);
        return picker.getByTestId('manual-link-picked').getAttribute('data-osm-ref', { timeout: 1500 }).catch(() => null);
      },
      { timeout: 30_000 },
    )
    .toBe(`node/${DIX_OSM}`);
  await expect(picker.getByTestId('manual-link-picked-name')).toHaveText('Chez Dix');
});

test('card: a café drawn without a name on the picker’s map is tappable: "Unnamed café", found by its position, linked with my name', async ({ page }) => {
  const { spotQueries } = await world(page);
  const picker = await openPicker(page);
  const map = picker.getByTestId('manual-link-map');
  await expect(map.locator('canvas')).toBeVisible();
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  // At zoom 18 around my place (MapLibre: 512 px tiles).
  const metersPerPx = (40_075_016 * Math.cos((BARON.lat * Math.PI) / 180)) / (512 * 2 ** 18);
  const dx = ((CUP_AT.lon - BARON.lon) * 111_320 * Math.cos((BARON.lat * Math.PI) / 180)) / metersPerPx;
  const dy = ((CUP_AT.lat - BARON.lat) * 111_320) / metersPerPx;
  await expect
    .poll(
      async () => {
        await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 - dy);
        return picker.getByTestId('manual-link-picked').getAttribute('data-osm-ref', { timeout: 1500 }).catch(() => null);
      },
      { timeout: 30_000 },
    )
    .toBe(`node/${CUP.id}`);
  expect(spotQueries.length).toBeGreaterThan(0);
  const picked = picker.getByTestId('manual-link-picked');
  await expect(picked.getByTestId('manual-link-picked-name')).toHaveText('Unnamed café');
  await expect(picked.getByTestId('manual-link-picked-details')).toContainText('from my place');
  // No name on OpenStreetMap: mine stays, no "Use the OpenStreetMap name".
  await expect(picked.getByTestId('manual-link-unnamed-keep')).toContainText('my name “Le Baron Rouge” stays');
  await expect(picked.getByTestId('manual-link-osm-name')).toHaveCount(0);
  await picked.getByTestId('manual-link-confirm').click();
  const card = page.getByTestId('place-card');
  await expect(card).toContainText('Linked to “Le Baron Rouge” (OpenStreetMap).');
  await expect(card.getByRole('heading').first()).toHaveText('Le Baron Rouge');
  await expect(card).toContainText('Oysters on Sunday morning.');
});

async function openReview(page: Page): Promise<Locator> {
  await page.goto(autostart('/osm-review?show=failed'));
  await page.getByTestId('osm-review-open-Le Baron Rouge').click();
  const card = page.getByTestId('osm-review-card');
  await expect(card.getByTestId('osm-review-name')).toHaveText('Le Baron Rouge');
  return card;
}

test('review: a place of the base map tapped on the small map becomes the candidate, linked by hand (kept by the check of my links)', async ({ page }) => {
  await world(page);
  const card = await openReview(page);
  await expect(card.getByTestId('osm-review-tap-hint')).toHaveText('or tap a place on the map');
  const map = card.getByTestId('osm-review-map');
  await expect(map.locator('canvas')).toBeVisible();
  await expect(map).toHaveAttribute('data-zoom', /\d/);
  const box = (await map.boundingBox())!;
  await expect
    .poll(
      async () => {
        // Where "Chez Dix" is drawn, from the map's centre and zoom (MapLibre: 512 px tiles).
        const [lat, lon] = (await map.getAttribute('data-center'))!.split(',').map(Number) as [number, number];
        const zoom = Number(await map.getAttribute('data-zoom'));
        const scale = 512 * 2 ** zoom;
        const x = (l: number) => ((l + 180) / 360) * scale;
        const y = (l: number) => {
          const s = Math.sin((l * Math.PI) / 180);
          return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
        };
        await page.mouse.click(box.x + box.width / 2 + x(BARON.lon) - x(lon), box.y + box.height / 2 + y(BARON.lat + 0.00012) - y(lat));
        return card.getByTestId('osm-review-candidate').getAttribute('data-osm-ref', { timeout: 1500 }).catch(() => null);
      },
      { timeout: 30_000 },
    )
    .toBe(`node/${DIX_OSM}`);
  await expect(card.getByTestId('osm-review-chosen')).toContainText('Chez Dix');
  await card.getByTestId('osm-review-link').click();
  await expect(page.getByTestId('osm-review-done')).toContainText('1 place linked to OpenStreetMap.');
  await savedOnDevice(page);
  await page.goto(autostart('/osm-audit'));
  await expect(page.getByTestId('osm-audit-list')).toContainText('Le Baron Rouge → Chez Dix');
  await expect(page.getByTestId('osm-audit-counts')).not.toContainText('1 suspicious');
});

test('review: "Search another name" links the place found; undo', async ({ page }) => {
  await world(page);
  const card = await openReview(page);
  await card.getByTestId('osm-review-search-other').click();
  const picker = card.getByTestId('manual-link');
  await picker.getByTestId('manual-link-query').fill('le 10');
  await picker.getByTestId('manual-link-search').click();
  await picker.getByTestId('manual-result-1').click();
  await picker.getByTestId('manual-link-confirm').click();
  await expect(page.getByTestId('osm-review-done')).toContainText('1 place linked to OpenStreetMap.');
  await page.getByTestId('osm-review-undo').click();
  await expect(page.getByTestId('osm-review-done')).toHaveCount(0);
  // Back among the places not linked.
  await page.getByTestId('osm-review-mode').getByText('List').click();
  await expect(page.getByTestId('osm-review-list').getByTestId('osm-review-row-Le Baron Rouge')).toBeVisible();
});

test('review: "Delete this place" (confirmed) moves it to the trash; undo brings it back', async ({ page }) => {
  await world(page);
  const card = await openReview(page);
  await card.getByTestId('osm-review-delete').click();
  await expect(card.getByTestId('osm-review-confirm-delete')).toContainText('Delete “Le Baron Rouge”?');
  await card.getByTestId('osm-review-delete-yes').click();
  await expect(page.getByTestId('trash-notice')).toContainText('“Le Baron Rouge” moved to the trash.');
  await expect(page.getByTestId('osm-review-name')).not.toHaveText('Le Baron Rouge');
  await page.getByTestId('trash-undo').click();
  await expect(page.getByTestId('trash-notice')).toHaveCount(0);
  await page.getByTestId('osm-review-mode').getByText('List').click();
  await expect(page.getByTestId('osm-review-list').getByTestId('osm-review-row-Le Baron Rouge')).toBeVisible();
});

test('review: "Not on OpenStreetMap" keeps it unlinked, never proposed again; the card: no existence UI, "More": personal place, add to OpenStreetMap (a note)', async ({ page }) => {
  await world(page);
  const notes: string[] = [];
  await page.route('https://api.openstreetmap.org/api/0.6/notes.json', (r) => {
    notes.push(r.request().postData() ?? '');
    return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ type: 'Feature', properties: { id: 4242 } }) });
  });
  const card = await openReview(page);
  await expect(card.getByTestId('osm-review-keep')).toHaveText('Not on OpenStreetMap');
  await card.getByTestId('osm-review-keep').click();
  await expect(page.getByTestId('osm-review-progress')).toContainText('1 kept as your own points');
  await savedOnDevice(page);
  // Not in the automatic passes any more.
  await page.goto(autostart('/osm-review?show=failed'));
  await expect(page.getByTestId('osm-review-open-Le Baron Rouge')).toHaveCount(0);

  await openMap(page);
  await openPin(page, BARON.id, BARON.lat, BARON.lon);
  const pc = page.getByTestId('place-card');
  // Not on OpenStreetMap (a personal place): no existence line, no "I saw it open", no checks.
  await expect(pc.getByTestId('card-existence-section')).toHaveCount(0);
  await expect(pc.getByTestId('card-saw-open')).toHaveCount(0);
  await expect(pc.getByTestId('card-check-google')).toHaveCount(0);
  await expect(pc.getByTestId('card-google-discreet')).toHaveCount(0);
  await expect(pc.getByTestId('card-add-osm')).toHaveCount(0);
  // The card's "More" (manage mode): it is a personal place; "It is a public place" offers "Add to OpenStreetMap".
  await manageCard(pc);
  await pc.getByTestId('card-more-toggle').click();
  await expect(pc.getByTestId('card-personal-on')).toBeVisible();
  await pc.getByTestId('card-personal-undo').click();
  // No longer personal: the discreet "Check on Google Maps" text link beside Directions, anchored
  // at the place's position (never a button), as on every place card but personal ones and zones.
  const discreet = pc.getByTestId('card-google-discreet');
  await expect(discreet).toBeVisible();
  await expect(discreet).toHaveText('Check on Google Maps');
  await expect(discreet).toHaveAttribute('role', 'link');
  await pc.getByTestId('card-add-osm').click();
  const add = pc.getByTestId('add-osm');
  await expect(add.getByTestId('add-osm-licence')).toContainText('Never copy anything from Google Maps');
  await expect(add.getByTestId('add-osm-note-text')).toHaveText('Missing place: Le Baron Rouge\nBar\nSeen on site (noted with TrianguLair, from what I know first hand).');
  await expect(add.getByTestId('add-osm-editor')).toBeVisible();
  await add.getByTestId('add-osm-note-send').click();
  await expect(add.getByTestId('add-osm-note-sent')).toContainText('Note sent.');
  expect(notes).toHaveLength(1);
  expect(decodeURIComponent(notes[0]!)).toContain('text=Missing place: Le Baron Rouge');
  expect(notes[0]).toContain(`lat=${BARON.lat.toFixed(7)}`);

  // Personal again: out of the linking and re-checks for good.
  await pc.getByTestId('card-personal').click();
  await expect(pc.getByTestId('card-personal-on')).toBeVisible();
});
