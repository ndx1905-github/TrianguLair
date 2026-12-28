import { describe, expect, it } from 'vitest';
import { ClosureChecker } from '../src/closure/checker.ts';
import {
  CHECK_INTERVAL_DAYS,
  isCheckDue,
  nextCheckAt,
  placesDueForCheck,
  shouldShowClosureNotice,
} from '../src/closure/schedule.ts';
import {
  type ClosureSignal,
  assessClosure,
  closureTagsHash,
  endDatePassed,
  temporaryClosure,
  osmSignals,
  reportSignals,
  sameName,
  snapshotOf,
} from '../src/closure/signals.ts';
import { OsmApiClient } from '../src/osmapi.ts';
import { OverpassClient } from '../src/overpass.ts';
import type { OsmElement } from '../src/types.ts';
import { fakeFetch, fixture, fixtureJson, json, testHttp } from './support/fake.ts';

const NOW = new Date('2026-10-26T09:00:00Z');
const refresh = fixtureJson<{ elements: OsmElement[] }>('overpass/elements-refresh.json').elements;
const el = (id: number) => refresh.find((e) => e.id === id)!;
const present = (id: number) => ({ kind: 'present' as const, element: el(id) });
const codes = (s: ClosureSignal[]) => s.map((x) => `${x.code}:${x.reliability}`);

describe('osmSignals on recorded OSM cases', () => {
  it('unchanged place: no signal', () => {
    const e = el(9123456702);
    expect(osmSignals(present(9123456702), snapshotOf(e), NOW)).toEqual([]);
  });

  it('disused:amenity=restaurant with the name moved to old_name: high, no duplicate name signal', () => {
    const s = osmSignals(present(9123456720), { name: 'Chez Paulette', category: 'restaurant', openingHours: 'Mo-Fr 12:00-14:00' }, NOW);
    expect(codes(s)).toEqual(['lifecycle_prefix:high']);
    expect(s[0]).toMatchObject({
      detail: 'Tagged disused:amenity=restaurant',
      since: '2026-09-14T09:03:12Z',
      osmVersion: 8,
      observedAt: NOW.toISOString(),
    });
  });

  it('shop=vacant: high', () => {
    expect(codes(osmSignals(present(9123456721), { name: 'Librairie Fictive', category: 'bookshop' }, NOW))).toEqual(['shop_vacant:high']);
  });

  it('new business at the same element: name and category changed (medium)', () => {
    const s = osmSignals(present(9123456722), { name: 'Café du Coin', category: 'cafe' }, NOW);
    expect(codes(s)).toEqual(['name_changed:medium', 'category_changed:medium']);
    expect(s[0]!.data).toEqual({ previous: 'Café du Coin', current: 'Tapioca Corner' });
    expect(s[1]!.data).toEqual({ previous: 'cafe', current: 'fast_food' });
  });

  it('end_date in the past: high', () => {
    expect(codes(osmSignals(present(9123456723), { name: 'Le Zinc Fictif', category: 'bar' }, NOW))).toEqual(['end_date_past:high']);
  });

  it('opening hours removed (low) or set to off (low, temporarily closed)', () => {
    const e = el(9123456702);
    const noHours: OsmElement = { ...e, tags: { ...e.tags, opening_hours: undefined as unknown as string } };
    delete noHours.tags!.opening_hours;
    expect(codes(osmSignals({ kind: 'present', element: noHours }, snapshotOf(e), NOW))).toEqual(['opening_hours_removed:low']);
    const off: OsmElement = { ...e, tags: { ...e.tags, opening_hours: 'off' } };
    expect(codes(osmSignals({ kind: 'present', element: off }, snapshotOf(e), NOW))).toEqual(['temporarily_closed:low']);
  });

  it('a lifecycle prefix next to an active main tag is a former use: no closure signal', () => {
    const e: OsmElement = { type: 'node', id: 1, tags: { amenity: 'cafe', name: 'New', 'was:shop': 'books' } };
    expect(codes(osmSignals({ kind: 'present', element: e }, undefined, NOW))).toEqual([]);
    // An active café with hours, cuisine and Wi-Fi, once a pastry shop.
    const cafe: OsmElement = {
      type: 'node',
      id: 2,
      tags: { amenity: 'cafe', name: 'Café Imaginaire', opening_hours: 'Mo-Su 08:00-17:00', cuisine: 'coffee_shop', outdoor_seating: 'yes', internet_access: 'wlan', 'was:shop': 'pastry' },
    };
    expect(osmSignals({ kind: 'present', element: cafe }, snapshotOf(cafe), NOW)).toEqual([]);
    expect(assessClosure(osmSignals({ kind: 'present', element: cafe }, undefined, NOW)).status).toBe('open');
    // Every lifecycle prefix is ignored next to an active feature, healthcare included.
    for (const prefix of ['disused', 'abandoned', 'demolished', 'razed', 'closed']) {
      const t: OsmElement = { type: 'node', id: 3, tags: { healthcare: 'doctor', name: 'Dr Invented', [`${prefix}:shop`]: 'books' } };
      expect(osmSignals({ kind: 'present', element: t }, undefined, NOW)).toEqual([]);
    }
  });

  it('lifecycle prefixes alone (or next to a vacant shop) still signal a closure', () => {
    const disused: OsmElement = { type: 'node', id: 4, tags: { name: 'Old Books', 'disused:shop': 'books' } };
    expect(codes(osmSignals({ kind: 'present', element: disused }, undefined, NOW))).toEqual(['lifecycle_prefix:high']);
    const demolished: OsmElement = { type: 'way', id: 5, tags: { 'demolished:amenity': 'restaurant', 'demolished:building': 'yes' } };
    expect(codes(osmSignals({ kind: 'present', element: demolished }, undefined, NOW))).toEqual(['lifecycle_prefix:high']);
    expect(assessClosure(osmSignals({ kind: 'present', element: demolished }, undefined, NOW)).status).toBe('maybe_closed');
    const vacant: OsmElement = { type: 'node', id: 6, tags: { shop: 'vacant', 'was:shop': 'pastry' } };
    expect(codes(osmSignals({ kind: 'present', element: vacant }, undefined, NOW))).toEqual(['lifecycle_prefix:high', 'shop_vacant:high']);
  });

  it('a renamed accent or case is not a new business', () => {
    const e: OsmElement = { type: 'node', id: 1, tags: { amenity: 'cafe', name: 'CAFE PENDULE' } };
    expect(osmSignals({ kind: 'present', element: e }, { name: 'Café Pendule', category: 'cafe' }, NOW)).toEqual([]);
    expect(sameName("L'Écume", 'l ecume')).toBe(true);
  });

  it('deleted (confirmed), re-mapped, and unknown (never a signal)', () => {
    expect(osmSignals({ kind: 'deleted', deletedAt: '2026-09-03T17:41:20Z' }, undefined, NOW)).toEqual([
      { code: 'deleted', reliability: 'high', source: 'osm', detail: 'Deleted from OpenStreetMap', since: '2026-09-03T17:41:20Z', observedAt: NOW.toISOString() },
    ]);
    for (const reason of ['api_failed', 'api_skipped', 'api_not_found', 'overpass_empty'] as const) {
      expect(osmSignals({ kind: 'unknown', reason }, undefined, NOW)).toEqual([]);
    }
    const moved = osmSignals(
      { kind: 'remapped', replacement: { ref: { type: 'way', id: 77 }, name: 'Le Petit Fictif', location: { lat: 48.8589, lon: 2.3619 }, category: 'amenity=restaurant', distance: 24.4 } },
      undefined,
      NOW,
    );
    expect(codes(moved)).toEqual(['remapped:medium']);
    expect(moved[0]!.data).toMatchObject({ type: 'way', id: '77', name: 'Le Petit Fictif', category: 'amenity=restaurant', distance: '24' });
    // Moved or redrawn is not a closure.
    expect(assessClosure(moved).status).toBe('open');
    expect(assessClosure(moved).signals).toHaveLength(1);
  });

  it('endDatePassed handles years, months, days', () => {
    expect(endDatePassed('2026-06-30', NOW)).toBe(true);
    expect(endDatePassed('2026-10', NOW)).toBe(false);
    expect(endDatePassed('2026', NOW)).toBe(false);
    expect(endDatePassed('2025', NOW)).toBe(true);
    expect(endDatePassed('soon', NOW)).toBe(false);
  });
});

describe('reports and assessment', () => {
  it('one report is medium, two distinct reporters are high; latest report per person wins', () => {
    expect(codes(reportSignals([{ by: 'me', kind: 'closed', reportedAt: '2026-10-01T00:00:00Z' }], NOW))).toEqual(['user_report:medium']);
    expect(
      codes(
        reportSignals(
          [
            { by: 'me', kind: 'closed', reportedAt: '2026-10-01T00:00:00Z' },
            { by: 'alice', kind: 'closed', reportedAt: '2026-10-02T00:00:00Z' },
            { by: 'bob', kind: 'closed', reportedAt: '2026-10-02T00:00:00Z' },
            { by: 'bob', kind: 'open', reportedAt: '2026-10-05T00:00:00Z' },
          ],
          NOW,
        ),
      ),
    ).toEqual(['user_report:high', 'friend_report:high']);
  });

  it('no signal: open; any signal: maybe closed; never closed without the user', () => {
    expect(assessClosure([]).status).toBe('open');
    const s = osmSignals(present(9123456720), undefined, NOW);
    expect(assessClosure(s)).toMatchObject({ status: 'maybe_closed', reliability: 'high', since: '2026-09-14T09:03:12Z', suggestOsmEdit: false });
    expect(assessClosure(s, { decision: 'closed', decidedAt: '2026-10-26T10:00:00Z' }).status).toBe('closed');
  });

  it('"still open" dismisses signals up to the answer, but not newer evidence', () => {
    const s = osmSignals(present(9123456720), undefined, NOW);
    expect(assessClosure(s, { decision: 'still_open', decidedAt: '2026-10-01T00:00:00Z' }).status).toBe('open');
    expect(assessClosure(s, { decision: 'still_open', decidedAt: '2026-09-01T00:00:00Z' }).status).toBe('maybe_closed');
    // Undated evidence was seen by the user when answering.
    expect(assessClosure(osmSignals({ kind: 'deleted' }, undefined, NOW), { decision: 'still_open', decidedAt: '2026-01-01T00:00:00Z' }).status).toBe('open');
  });

  it('offers to fix OSM when only people report the closure', () => {
    const r = reportSignals([{ by: 'alice', kind: 'closed', reportedAt: '2026-10-02T00:00:00Z' }], NOW);
    expect(assessClosure(r)).toMatchObject({ status: 'maybe_closed', suggestOsmEdit: true });
    expect(assessClosure([], { decision: 'closed', decidedAt: '2026-10-02T00:00:00Z' }).suggestOsmEdit).toBe(true);
  });

  it('minReliability filters weak signals', () => {
    const e = el(9123456702);
    const off: OsmElement = { ...e, tags: { ...e.tags, opening_hours: 'off' } };
    const s = osmSignals({ kind: 'present', element: off }, snapshotOf(e), NOW);
    expect(assessClosure(s, undefined, { minReliability: 'medium' }).status).toBe('open');
  });
});

describe('monthly schedule', () => {
  const ref = { type: 'node' as const, id: 1 };
  const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

  it('due when never checked or older than a month; never for manual or confirmed-closed places', () => {
    expect(isCheckDue({ ref }, NOW)).toBe(true);
    expect(isCheckDue({ ref, lastCheckedAt: daysAgo(CHECK_INTERVAL_DAYS) }, NOW)).toBe(true);
    expect(isCheckDue({ ref, lastCheckedAt: daysAgo(29) }, NOW)).toBe(false);
    expect(isCheckDue({ ref: null }, NOW)).toBe(false);
    expect(isCheckDue({ ref, status: 'closed' }, NOW)).toBe(false);
    expect(isCheckDue({ ref, lastCheckedAt: daysAgo(-400) }, NOW)).toBe(true); // clock was wrong
  });

  it('batch: never-checked first, then oldest, capped', () => {
    const places = [
      { id: 'a', ref, lastCheckedAt: daysAgo(31) },
      { id: 'b', ref, lastCheckedAt: daysAgo(90) },
      { id: 'c', ref, lastCheckedAt: daysAgo(3) },
      { id: 'd', ref },
      { id: 'e', ref: null },
    ];
    expect(placesDueForCheck(places, NOW).map((p) => p.id)).toEqual(['d', 'b', 'a']);
    expect(placesDueForCheck(places, NOW, { maxBatch: 2 }).map((p) => p.id)).toEqual(['d', 'b']);
  });

  it('next check date and grouped notice at most once a month', () => {
    expect(nextCheckAt({ ref, lastCheckedAt: '2026-10-01T00:00:00.000Z' })?.toISOString()).toBe('2026-10-31T00:00:00.000Z');
    expect(shouldShowClosureNotice(null, 2, NOW)).toBe(true);
    expect(shouldShowClosureNotice(daysAgo(10), 2, NOW)).toBe(false);
    expect(shouldShowClosureNotice(daysAgo(31), 2, NOW)).toBe(true);
    expect(shouldShowClosureNotice(null, 0, NOW)).toBe(false);
  });
});

describe('ClosureChecker against recorded Overpass and OSM API responses', () => {
  const OP = 'https://overpass.test/api/interpreter';
  const API = 'https://osmapi.test';

  function setup(withApi = true) {
    const ff = fakeFetch()
      .on('node(id:', fixture('overpass/elements-refresh.json'))
      .on('around:20,48.85881,2.36177', fixture('overpass/successor-around.json'))
      .on('around:', fixture('overpass/empty.json'))
      .on(`${API}/api/0.6/node/9123456730.json`, new Response('', { status: 410 }))
      .on(`${API}/api/0.6/node/9123456730/history.json`, fixture('osmapi/history-node-9123456730.json'))
      .on(`${API}/api/0.6/node/9123456731.json`, fixture('osmapi/node-9123456731.json'));
    const http = testHttp(ff);
    const checker = new ClosureChecker({
      overpass: new OverpassClient({ http, endpoints: [OP] }),
      ...(withApi ? { osmApi: new OsmApiClient({ http, baseUrl: API }) } : {}),
      now: () => NOW,
    });
    return { ff, checker };
  }

  const inputs = [
    { ref: { type: 'node' as const, id: 9123456702 }, previous: snapshotOf(el(9123456702)) },
    { ref: { type: 'node' as const, id: 9123456720 }, previous: { name: 'Chez Paulette', category: 'restaurant' as const } },
    {
      ref: { type: 'node' as const, id: 9123456730 },
      previous: { name: 'Le Petit Fictif', category: 'restaurant' as const, location: { lat: 48.85881, lon: 2.36177 } },
    },
    { ref: { type: 'node' as const, id: 9123456731 }, previous: { name: 'Café Tout Neuf', category: 'cafe' as const } },
    { ref: { type: 'way' as const, id: 412345678 }, previous: { name: 'Musée des Cartes Anciennes', category: 'museum' as const } },
  ];

  it('one batch query, deletion confirmed with its date, successor found, cards refreshed', async () => {
    const { ff, checker } = setup();
    const r = await checker.check(inputs);
    const by = (id: number) => r.find((x) => x.ref.id === id)!;

    expect(ff.calls.filter((c) => c.url === OP && (c.body ?? '').includes('id%3A'))).toHaveLength(1);

    expect(by(9123456702).assessment.status).toBe('open');
    expect(by(9123456702).place?.name).toBe('Trattoria Da Lucia');
    expect(by(9123456702).snapshot).toMatchObject({ version: 5, category: 'restaurant' });

    expect(by(9123456720).assessment).toMatchObject({ status: 'maybe_closed', reliability: 'high' });

    const deleted = by(9123456730);
    expect(deleted.observation).toMatchObject({ kind: 'deleted', deletedAt: '2026-09-03T17:41:20Z' });
    expect(deleted.assessment).toMatchObject({ status: 'maybe_closed', since: '2026-09-03T17:41:20Z' });
    expect(deleted.successor?.name).toBe('Bao Fictif');
    expect(deleted.place).toBeNull();
    expect(deleted.snapshot?.name).toBe('Le Petit Fictif');

    // Missing from Overpass but present in the OSM API (Overpass lag): no signal.
    expect(by(9123456731).assessment.status).toBe('open');
    expect(by(9123456731).place?.name).toBe('Café Tout Neuf');

    expect(by(412345678).assessment.status).toBe('open');
    expect(r.every((x) => x.checkedAt === NOW.toISOString())).toBe(true);
  });

  it('without the OSM API, an element missing from Overpass is inconclusive, never "not found"', async () => {
    const { checker } = setup(false);
    const r = await checker.check([inputs[2]!]);
    expect(r[0]!.observation).toEqual({ kind: 'unknown', reason: 'api_skipped' });
    expect(r[0]!.inconclusive).toBe(true);
    expect(r[0]!.signals).toEqual([]);
    expect(r[0]!.assessment.status).toBe('open');
  });

  it('respects the OSM API budget: the rest is inconclusive', async () => {
    const { ff, checker } = setup();
    const c = new ClosureChecker({
      overpass: (checker as unknown as { o: { overpass: OverpassClient } }).o.overpass,
      osmApi: new OsmApiClient({ http: testHttp(ff), baseUrl: API }),
      maxDeletionChecks: 0,
      successorRadius: 0,
      now: () => NOW,
    });
    const r = await c.check([inputs[2]!]);
    expect(r[0]!.observation.kind).toBe('unknown');
    expect(r[0]!.signals).toEqual([]);
    expect(ff.calls.some((call) => call.url.startsWith(API))).toBe(false);
  });
});

describe('absent only on 410 Gone (the 23 December false "not found in OpenStreetMap")', () => {
  const OP = 'https://overpass.test/api/interpreter';
  const API = 'https://osmapi.test';
  const restaurant = (id: number, extra: Partial<OsmElement> = {}): OsmElement => ({
    type: 'node', id, lat: 48.8601, lon: 2.3502, version: 4, timestamp: '2026-05-01T10:00:00Z',
    tags: { amenity: 'restaurant', name: 'Le Comptoir Fictif' }, ...extra,
  });
  const overpassWith = (elements: OsmElement[]) => json({ version: 0.6, osm3s: { timestamp_osm_base: '2026-12-23T08:00:00Z' }, elements });
  const input = (id: number, type: 'node' | 'way' = 'node') => ({
    ref: { type, id },
    previous: { name: 'Le Comptoir Fictif', category: 'restaurant' as const, location: { lat: 48.8601, lon: 2.3502 } },
  });
  function checkerWith(ff: ReturnType<typeof fakeFetch>, extra: { maxDeletionChecks?: number } = {}) {
    const http = testHttp(ff);
    return new ClosureChecker({ overpass: new OverpassClient({ http, endpoints: [OP] }), osmApi: new OsmApiClient({ http, baseUrl: API }), now: () => NOW, ...extra });
  }

  it('200 from the OSM API: present, no signal, card refreshed', async () => {
    const ff = fakeFetch()
      .on('(id:', overpassWith([]))
      .on(`${API}/api/0.6/node/501.json`, json({ version: '0.6', elements: [restaurant(501)] }));
    const [r] = await checkerWith(ff).check([input(501)]);
    expect(r!.observation.kind).toBe('present');
    expect(r!.inconclusive).toBe(false);
    expect(r!.signals).toEqual([]);
    expect(r!.assessment.status).toBe('open');
    expect(r!.place?.name).toBe('Le Comptoir Fictif');
  });

  it('410 Gone, nothing of that name nearby: deleted (high)', async () => {
    const ff = fakeFetch()
      .on('around:', fixture('overpass/empty.json'))
      .on('(id:', overpassWith([]))
      .on(`${API}/api/0.6/node/502.json`, new Response('', { status: 410 }))
      .on(`${API}/api/0.6/node/502/history.json`, json({ elements: [restaurant(502, { version: 4 }), { type: 'node', id: 502, version: 5, visible: false, timestamp: '2026-12-20T09:00:00Z' }] }));
    const [r] = await checkerWith(ff).check([input(502)]);
    expect(r!.observation).toMatchObject({ kind: 'deleted', deletedAt: '2026-12-20T09:00:00Z' });
    expect(codes(r!.signals)).toEqual(['deleted:high']);
    expect(r!.assessment.status).toBe('maybe_closed');
  });

  it('visible: false in a 200 answer counts as deleted', async () => {
    const ff = fakeFetch()
      .on('around:', fixture('overpass/empty.json'))
      .on('(id:', overpassWith([]))
      .on(`${API}/api/0.6/node/503.json`, json({ elements: [{ type: 'node', id: 503, version: 6, visible: false, timestamp: '2026-12-21T09:00:00Z' }] }));
    const [r] = await checkerWith(ff).check([input(503)]);
    expect(r!.observation.kind).toBe('deleted');
  });

  it('410, re-mapped under a new id within 50 m (node merged into its building): "moved or redrawn", not closed', async () => {
    const building: OsmElement = { type: 'way', id: 88001, center: { lat: 48.86027, lon: 2.35041 }, tags: { amenity: 'restaurant', name: 'LE COMPTOIR FICTIF', building: 'yes' } };
    const ff = fakeFetch()
      .on('around:50,', overpassWith([building]))
      .on('around:', fixture('overpass/empty.json'))
      .on('(id:', overpassWith([]))
      .on(`${API}/api/0.6/node/504.json`, new Response('', { status: 410 }))
      .on(`${API}/api/0.6/node/504/history.json`, json({ elements: [restaurant(504), { type: 'node', id: 504, version: 5, visible: false, timestamp: '2026-12-19T09:00:00Z' }] }));
    const [r] = await checkerWith(ff).check([input(504)]);
    expect(r!.observation).toMatchObject({ kind: 'remapped', replacement: { ref: { type: 'way', id: 88001 }, name: 'LE COMPTOIR FICTIF', category: 'amenity=restaurant' } });
    expect(codes(r!.signals)).toEqual(['remapped:medium']);
    expect(r!.signals[0]!.data).toMatchObject({ type: 'way', id: '88001' });
    expect(r!.assessment.status).toBe('open');
    expect(r!.successor).toBeUndefined();
  });

  it('410 with another kind of place of that name nearby: still deleted', async () => {
    const shop: OsmElement = { type: 'node', id: 88002, lat: 48.8602, lon: 2.3503, tags: { shop: 'bakery', name: 'Le Comptoir Fictif' } };
    const ff = fakeFetch()
      .on('around:50,', overpassWith([shop]))
      .on('around:', fixture('overpass/empty.json'))
      .on('(id:', overpassWith([]))
      .on(`${API}/api/0.6/node/505.json`, new Response('', { status: 410 }))
      .on(`${API}/api/0.6/node/505/history.json`, json({ elements: [restaurant(505)] }));
    const [r] = await checkerWith(ff).check([input(505)]);
    expect(r!.observation.kind).toBe('deleted');
  });

  it('404, an OSM API error or a rate limit: inconclusive, no signal', async () => {
    const ff = fakeFetch()
      .on('(id:', overpassWith([]))
      .on(`${API}/api/0.6/node/506.json`, new Response('', { status: 404 }))
      .on(`${API}/api/0.6/node/507.json`, new Response('Bandwidth limit exceeded', { status: 509 }))
      .on(`${API}/api/0.6/node/508.json`, new Response('slow down', { status: 429, headers: { 'Retry-After': '1' } }));
    const r = await checkerWith(ff).check([input(506), input(507), input(508)]);
    expect(r.map((x) => x.observation)).toEqual([
      { kind: 'unknown', reason: 'api_not_found' },
      { kind: 'unknown', reason: 'api_failed' },
      { kind: 'unknown', reason: 'api_failed' },
    ]);
    expect(r.every((x) => x.inconclusive && x.signals.length === 0 && x.assessment.status === 'open')).toBe(true);
  });

  it('an empty Overpass answer for a whole batch: nothing concluded, the OSM API not asked', async () => {
    const ff = fakeFetch().on('(id:', overpassWith([]));
    const ids = [511, 512, 513, 514, 515, 516];
    const r = await checkerWith(ff).check(ids.map((id) => input(id)));
    expect(r.every((x) => x.observation.kind === 'unknown' && x.inconclusive && x.signals.length === 0)).toBe(true);
    expect(ff.calls.some((c) => c.url.startsWith(API))).toBe(false);
  });

  it('a failed Overpass query (runtime error remark, 504) throws: nothing is concluded', async () => {
    const remark = fakeFetch().on('(id:', fixture('overpass/runtime-error.json'));
    await expect(checkerWith(remark).check([input(521)])).rejects.toThrow();
    const busy = fakeFetch().on('(id:', new Response('Gateway Timeout', { status: 504 }));
    await expect(checkerWith(busy).check([input(522)])).rejects.toThrow();
    expect(busy.calls.some((c) => c.url.startsWith(API))).toBe(false);
  });
});

describe('temporary vs permanent closures (invented tag sets)', () => {
  const at = (tags: Record<string, string>, timestamp = '2026-09-01T10:00:00Z'): OsmElement => ({ type: 'node', id: 1, lat: 48.86, lon: 2.33, version: 7, timestamp, tags });
  const sig = (tags: Record<string, string>) => osmSignals({ kind: 'present', element: at(tags) }, { name: tags.name ?? 'Musée Imaginaire' }, NOW);
  const museum = { name: 'Musée Imaginaire', tourism: 'museum' };

  it('a museum closed for works with a reopening date is temporarily closed, with the date', () => {
    const s = sig({ name: 'Musée Imaginaire', 'disused:tourism': 'museum', opening_hours: 'off', opening_date: '2027-06-15', note: 'Fermé pour rénovation', check_date: '2026-09-01' });
    expect(codes(s)).toEqual(['temporarily_closed:medium']);
    expect(s[0]!.data).toEqual({ reason: 'opening_date', reopening: '2027-06-15' });
  });

  it('hours closed/off, construction tags, or disused with a works note: temporarily closed', () => {
    expect(codes(sig({ ...museum, opening_hours: 'closed "travaux"' }))).toEqual(['temporarily_closed:low']);
    expect(codes(sig({ name: 'Musée Imaginaire', 'construction:tourism': 'museum' }))).toEqual(['temporarily_closed:medium']);
    expect(codes(sig({ ...museum, building: 'construction' }))).toEqual(['temporarily_closed:medium']);
    expect(codes(sig({ name: 'Musée Imaginaire', 'disused:tourism': 'museum', description: 'Closed until spring for refurbishment' }))).toEqual(['temporarily_closed:medium']);
    expect(temporaryClosure({ ...museum, opening_date: '2027' }, NOW)).toEqual({ reason: 'opening_date', reopening: '2027' });
  });

  it('an opening date already past, or a museum with "temporary exhibitions", is not a closure', () => {
    expect(sig({ ...museum, opening_date: '2025-03-01' })).toEqual([]);
    expect(sig({ ...museum, description: 'Temporary exhibitions every spring', opening_hours: 'Tu-Su 10:00-18:00' })).toEqual([]);
  });

  it('lifecycle prefixes other than disused:, vacant shops and past end dates stay permanent', () => {
    expect(codes(sig({ name: 'Musée Imaginaire', 'was:tourism': 'museum', opening_date: '2027-06-15' }))).toEqual(['lifecycle_prefix:high']);
    expect(codes(sig({ name: 'Musée Imaginaire', 'demolished:tourism': 'museum', note: 'reopening someday' }))).toEqual(['lifecycle_prefix:high']);
    expect(codes(sig({ name: 'Musée Imaginaire', 'razed:building': 'yes', 'abandoned:tourism': 'museum' }))).toEqual(['lifecycle_prefix:high']);
    expect(codes(sig({ name: 'Musée Imaginaire', shop: 'vacant', opening_hours: 'off' }))).toEqual(['shop_vacant:high', 'opening_hours_off:low']);
    expect(codes(sig({ name: 'Musée Imaginaire', 'disused:tourism': 'museum' }))).toEqual(['lifecycle_prefix:high']);
    expect(codes(osmSignals({ kind: 'deleted' }, undefined, NOW))).toEqual(['deleted:high']);
  });

  it('the tags fingerprint ignores check_date, notes and unrelated tags, not the closure tags', () => {
    const base = { ...museum, opening_hours: 'off', opening_date: '2027-06-15' };
    const h = closureTagsHash(base);
    expect(closureTagsHash({ ...base, check_date: '2026-12-01', note: 'still closed', wheelchair: 'yes' })).toBe(h);
    expect(closureTagsHash({ ...base, opening_date: '2027-09-01' })).not.toBe(h);
    expect(closureTagsHash({ ...base, opening_hours: 'Tu-Su 10:00-18:00' })).not.toBe(h);
    expect(closureTagsHash({ ...base, 'was:tourism': 'museum' })).not.toBe(h);
    expect(closureTagsHash(null)).toBe('gone');
  });

  it('an acknowledged flag is not raised again while the tags stay the same, even after a new edit', () => {
    const tags = { name: 'Musée Imaginaire', 'disused:tourism': 'museum', opening_hours: 'off', opening_date: '2027-06-15' };
    const first = osmSignals({ kind: 'present', element: at(tags) }, undefined, NOW);
    const ack = { decision: 'acknowledged' as const, decidedAt: '2026-10-27T08:00:00Z', tagsHash: closureTagsHash(tags) };
    // Later: someone sets check_date (a new version, a newer timestamp): same closure tags.
    const later = new Date('2026-12-01T09:00:00Z');
    const edited = osmSignals({ kind: 'present', element: at({ ...tags, check_date: '2026-11-30' }, '2026-11-30T12:00:00Z') }, undefined, later);
    const a = assessClosure(edited, ack, { tagsHash: closureTagsHash({ ...tags, check_date: '2026-11-30' }) });
    expect(a.status).toBe('open');
    // Kept to describe the place, marked.
    expect(a.signals.map((s) => [s.code, s.acknowledged])).toEqual([['temporarily_closed', true]]);
    // Without the fingerprint (older answers), a newer edit raised it again: the old behaviour.
    expect(assessClosure(edited, { decision: 'still_open', decidedAt: ack.decidedAt }).status).toBe('maybe_closed');
    // The reopening date moves: flagged again.
    const moved = { ...tags, opening_date: '2027-12-01' };
    expect(assessClosure(osmSignals({ kind: 'present', element: at(moved, '2026-11-30T12:00:00Z') }, undefined, later), ack, { tagsHash: closureTagsHash(moved) }).status).toBe('maybe_closed');
    expect(first.length).toBe(1);
  });

  it('"Still open" (or "I saw it open") with the fingerprint drops the OSM signals entirely; a newer friend report still counts', () => {
    const tags = { ...museum, opening_hours: 'off' };
    const s = osmSignals({ kind: 'present', element: at(tags, '2026-11-30T12:00:00Z') }, undefined, NOW);
    const open = { decision: 'still_open' as const, decidedAt: '2026-10-27T08:00:00Z', tagsHash: closureTagsHash(tags) };
    expect(assessClosure(s, open, { tagsHash: closureTagsHash(tags) })).toMatchObject({ status: 'open', signals: [] });
    const friend = reportSignals([{ by: 'p1', kind: 'closed', reportedAt: '2026-11-01T00:00:00Z' }], NOW);
    expect(assessClosure([...s, ...friend], open, { tagsHash: closureTagsHash(tags) }).signals.map((x) => x.code)).toEqual(['friend_report']);
  });
});
