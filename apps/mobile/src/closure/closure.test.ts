import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { DataStore, placeIdFromOsm, type PlaceRecord } from '@triangulair/data';
import { createOsmClient, type CheckResult, type ClosureSignal } from '@triangulair/osm';

import { FIXTURE_CLOSED_PLACE, FIXTURE_SAVED_PLACE, seedDemoData } from '../data/demo';
import { SqlJsDriver } from '../data/sqljsDriver';
import { translate } from '../i18n/core';
import { en } from '../i18n/en';
import { fr } from '../i18n/fr';
import { createFixtureFetch } from '../osm/fixtureFetch';
import { loadFixtures } from '../osm/fixtures';
import { TAGS } from '../theme/tags';
import { closureTagsHash } from '@triangulair/osm';
import { answeredNow, checkInputOf, closureCardShown, dueCandidates, hasUnconfirmedAbsence, remapTargetOf, mergeResolutions, RESOLUTIONS_KEY, falseFlagPatch, isDueOnCardOpen, isTemporary, noticeFor, openSignals, parseResolutions, patchFromResolution, patchFromResult, readSignals, reopeningOf, signalsSince, tagsHashOf } from './glue';
import { osmDate, signalText } from './labels';
import { relinkRemapped } from './remap';
import { applySyncedAnswers, clearFalseFlags, closureLogOf, loadResolutions, migrateResolutions, myOsmPlaces, recordDetections, resolveClosure, runDueChecks } from './run';
import { getSetting, setSetting } from '../data/deviceSettings';
import { SqliteStateStore } from '@triangulair/sync';
import { WhatsNewLog } from '../sync/whatsNew';

const DAY = 24 * 3600_000;
const NOW = new Date('2026-10-23T16:30:00Z');

const rec = (over: Partial<PlaceRecord>): PlaceRecord =>
  ({
    id: 'osm:node/1', osmType: 'node', osmId: 1, name: 'P', category: 'amenity=restaurant', kind: 'place', edge: 'sharp',
    geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35, bbox: [2.35, 48.85, 2.35, 48.85],
    address: null, openingHours: null, website: null, phone: null, osmTags: null, photos: null, status: 'open', closedSignals: null, osmSyncedAt: null,
    ...over,
  }) as PlaceRecord;

describe('closed-place schedule glue', () => {
  it('due places: OSM only, never-checked first, then the oldest; confirmed closed ones skipped', () => {
    const places = [
      rec({ id: 'osm:node/1', osmId: 1, osmSyncedAt: NOW.getTime() - 40 * DAY }),
      rec({ id: 'osm:node/2', osmId: 2, osmSyncedAt: null }),
      rec({ id: 'osm:node/3', osmId: 3, osmSyncedAt: NOW.getTime() - 3 * DAY }),
      rec({ id: 'local:abc', osmType: null, osmId: null, osmSyncedAt: null }),
      rec({ id: 'osm:node/5', osmId: 5, osmSyncedAt: null, status: 'closed' }),
      rec({ id: 'osm:node/6', osmId: 6, osmSyncedAt: NOW.getTime() - 90 * DAY }),
    ];
    expect(dueCandidates(places, NOW).map((c) => c.placeId)).toEqual(['osm:node/2', 'osm:node/6', 'osm:node/1']);
    expect(dueCandidates(places, NOW, 1).map((c) => c.placeId)).toEqual(['osm:node/2']);
    expect(isDueOnCardOpen(places[2]!, NOW)).toBe(false);
    expect(isDueOnCardOpen(places[0]!, NOW)).toBe(true);
  });

  it('the previous snapshot comes from the cached OSM tags', () => {
    const input = checkInputOf(rec({ name: 'Chez Paulette', osmTags: { amenity: 'restaurant', opening_hours: 'Mo 10:00-12:00' } }), { decision: 'still_open', decidedAt: '2026-01-01T00:00:00Z' })!;
    expect(input.ref).toEqual({ type: 'node', id: 1 });
    expect(input.previous).toMatchObject({ name: 'Chez Paulette', category: 'restaurant', openingHours: 'Mo 10:00-12:00' });
    expect(input.resolution?.decision).toBe('still_open');
    expect(checkInputOf(rec({ id: 'local:x', osmType: null, osmId: null }), undefined)).toBeNull();
  });

  it('results and answers become place-cache patches; stored signals are read defensively', () => {
    const signal: ClosureSignal = { code: 'lifecycle_prefix', reliability: 'high', source: 'osm', detail: 'x', observedAt: NOW.toISOString(), since: '2026-09-14T09:03:12Z', data: { key: 'disused:amenity', value: 'restaurant' } };
    const result = {
      ref: { type: 'node', id: 1 },
      checkedAt: NOW.toISOString(),
      observation: { kind: 'missing' },
      place: null,
      snapshot: undefined,
      signals: [signal],
      assessment: { status: 'maybe_closed', signals: [signal], suggestOsmEdit: false },
    } as unknown as CheckResult;
    expect(patchFromResult(result)).toEqual({ status: 'maybe_closed', closedSignals: [signal], osmSyncedAt: NOW.getTime() });
    expect(patchFromResolution('closed', [signal])).toEqual({ status: 'closed', closedSignals: [signal] });
    expect(patchFromResolution('still_open', [signal])).toEqual({ status: 'open', closedSignals: [] });
    expect(readSignals(rec({ closedSignals: [signal, { code: 'nope' }, null, 'x'] }))).toEqual([signal]);
    expect(signalsSince([signal])).toBe('2026-09-14T09:03:12Z');
    const tr = { t: (k: string, p?: Record<string, string | number>) => translate('fr', fr, en, k, p), has: (k: string) => k in fr, locale: 'fr' };
    expect(signalText(signal, tr)).toBe('Marqué « plus en activité » dans OpenStreetMap (disused:amenity=restaurant)');
  });

  it('temporary closures: "Got it" keeps the signs marked, the tags fingerprint goes with the answer', () => {
    const temp = { code: 'temporarily_closed', reliability: 'medium', source: 'osm', detail: 'Temporarily closed', observedAt: NOW.toISOString(), data: { reason: 'opening_date', reopening: '2027-06' } } as ClosureSignal;
    expect(patchFromResolution('acknowledged', [temp])).toEqual({ status: 'open', closedSignals: [{ ...temp, acknowledged: true }] });
    const acked = rec({ closedSignals: [{ ...temp, acknowledged: true }] });
    expect(readSignals(acked)).toHaveLength(1);
    expect(openSignals(acked)).toEqual([]);
    expect(isTemporary([temp])).toBe(true);
    expect(reopeningOf([temp])).toBe('2027-06');
    const tags = { name: 'Musée Imaginaire', 'disused:tourism': 'museum', opening_date: '2027-06' };
    expect(tagsHashOf(rec({ osmTags: tags }))).toBe(closureTagsHash(tags));
    expect(tagsHashOf(rec({ osmTags: tags, closedSignals: [{ ...temp, code: 'deleted' }] }))).toBe('gone');
    expect(tagsHashOf(rec({}))).toBeUndefined();
    expect(parseResolutions('{"a":{"decision":"acknowledged","decidedAt":"2026-10-01T00:00:00Z","tagsHash":"0badf00d"}}')).toEqual({
      a: { decision: 'acknowledged', decidedAt: '2026-10-01T00:00:00Z', tagsHash: '0badf00d' },
    });
    const tr = { t: (k: string, p?: Record<string, string | number>) => translate('fr', fr, en, k, p), has: (k: string) => k in fr, locale: 'fr' };
    expect(signalText({ ...temp, data: { reopening: '2027-06-15' } }, tr)).toBe('Fermé temporairement sur OpenStreetMap, réouverture prévue le 15 juin 2027');
    expect(osmDate('2027-06', 'fr')).toBe('juin 2027');
    expect(osmDate('2027', 'en')).toBe('2027');
    expect(osmDate('soon', 'en')).toBeNull();
  });

  it('resolutions parse defensively; the grouped notice comes at most once a month', () => {
    expect(parseResolutions('{"a":{"decision":"closed","decidedAt":"2026-10-01T00:00:00Z"},"b":{"decision":"x"},"c":3}')).toEqual({
      a: { decision: 'closed', decidedAt: '2026-10-01T00:00:00Z' },
    });
    expect(parseResolutions('nope')).toEqual({});
    const places = [{ id: 'a', name: 'A' }];
    expect(noticeFor(places, null, NOW)).toEqual({ places });
    expect(noticeFor(places, new Date(NOW.getTime() - 10 * DAY).toISOString(), NOW)).toBeNull();
    expect(noticeFor(places, new Date(NOW.getTime() - 31 * DAY).toISOString(), NOW)).toEqual({ places });
    expect(noticeFor([], null, NOW)).toBeNull();
  });
});

describe('closed-place check against the fixtures (run.ts)', () => {
  it('flags the disused restaurant, then "still open" sticks across the next monthly check', async () => {
    const SQL = await initSqlJs();
    let n = 0;
    const store = DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:test-owner', actor: 'bb'.repeat(16), newId: () => `id${++n}` });
    seedDemoData(store, { tagName: (id) => TAGS[id].label, fixtures: true, now: NOW.getTime() });
    const osm = createOsmClient({
      userAgent: 'TrianguLair-tests/0.0.1 (+https://github.com/ndx1905-github/TrianguLair)',
      fetch: createFixtureFetch(loadFixtures(), { delayMs: 0 }),
      platform: 'web',
      rateLimits: { overpass: { minIntervalMs: 0, maxConcurrent: 4 }, osmApi: { minIntervalMs: 0, maxConcurrent: 4 } },
      closure: { now: () => NOW },
    });
    const mutate = <T,>(fn: (s: DataStore) => T): T => fn(store);
    const closedId = placeIdFromOsm('node', FIXTURE_CLOSED_PLACE.osm.id);

    // Only my OSM places are candidates; the Trattoria was synced at the seed, so only Chez Paulette is due.
    expect(myOsmPlaces(store.repo).map((p) => p.id).sort()).toEqual([closedId, placeIdFromOsm('node', FIXTURE_SAVED_PLACE.osm.id)].sort());
    expect(await runDueChecks(store.repo, osm, mutate, new AbortController().signal, NOW)).toBe(1);
    let place = store.repo.getPlace(closedId)!;
    expect(place.status).toBe('maybe_closed');
    expect(readSignals(place).map((s) => s.code)).toContain('lifecycle_prefix');
    expect(place.osmTags?.['disused:amenity']).toBe('restaurant');
    // What's new: "may no longer exist according to OpenStreetMap", dated when detected, with the reason.
    expect(closureLogOf(store).entries()).toMatchObject([{ kind: 'closure', placeId: closedId, name: place.name, at: NOW.getTime(), signal: { code: 'lifecycle_prefix' } }]);

    resolveClosure(place, 'still_open', mutate, NOW);
    // In my document (all my devices), with the fingerprint of the tags it answered.
    expect(store.closureAnswers()[closedId]?.decision).toBe('still_open');
    expect(loadResolutions(store)[closedId]?.tagsHash).toBe(closureTagsHash(place.osmTags));
    // Answered: its What's new entry stays in the history, marked answered (never unread).
    expect(closureLogOf(store).entries()).toMatchObject([{ placeId: closedId, answered: true }]);
    expect(store.repo.getPlace(closedId)!.status).toBe('open');

    // A month later the same (older) evidence does not come back.
    const later = new Date(NOW.getTime() + 31 * DAY);
    expect(await runDueChecks(store.repo, osm, mutate, new AbortController().signal, later)).toBeGreaterThan(0);
    place = store.repo.getPlace(closedId)!;
    expect(place.status).toBe('open');
    expect(closureLogOf(store).entries()).toHaveLength(1);

    resolveClosure(place, 'closed', mutate, later);
    expect(store.repo.getPlace(closedId)!.status).toBe('closed');
    // Confirmed closed: never checked again.
    expect(dueCandidates(myOsmPlaces(store.repo), new Date(later.getTime() + 60 * DAY)).map((c) => c.placeId)).not.toContain(closedId);
  });
});

describe('closure answers on all my devices', () => {
  const openStore = async (actor: string) => {
    const SQL = await initSqlJs();
    let n = 0;
    const store = DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:test-owner', actor: actor.repeat(16), newId: () => `${actor}${++n}` });
    seedDemoData(store, { tagName: (id) => TAGS[id].label, fixtures: true, now: NOW.getTime() });
    return store;
  };
  const osm = () =>
    createOsmClient({
      userAgent: 'TrianguLair-tests/0.0.1 (+https://github.com/ndx1905-github/TrianguLair)',
      fetch: createFixtureFetch(loadFixtures(), { delayMs: 0 }),
      platform: 'web',
      rateLimits: { overpass: { minIntervalMs: 0, maxConcurrent: 4 }, osmApi: { minIntervalMs: 0, maxConcurrent: 4 } },
      closure: { now: () => NOW },
    });
  const closedId = placeIdFromOsm('node', FIXTURE_CLOSED_PLACE.osm.id);

  it('"Still open" on one device settles the flag and clears its What\'s new entry on the other (two devices)', async () => {
    const a = await openStore('a1');
    const b = await openStore('b2');
    b.merge(a.doc);
    const mutA = <T,>(fn: (s: DataStore) => T): T => fn(a);
    const mutB = <T,>(fn: (s: DataStore) => T): T => fn(b);
    // Both devices run their own check and flag the place (the place cache is per device).
    await runDueChecks(a.repo, osm(), mutA, new AbortController().signal, NOW);
    await runDueChecks(b.repo, osm(), mutB, new AbortController().signal, NOW);
    expect(b.repo.getPlace(closedId)!.status).toBe('maybe_closed');
    expect(closureLogOf(b).entries()).toHaveLength(1);
    expect(new WhatsNewLog(new SqliteStateStore(b.repo.db)).unseen()).toBe(1);
    expect(applySyncedAnswers(b)).toBe(false);

    resolveClosure(a.repo.getPlace(closedId)!, 'still_open', mutA, new Date(NOW.getTime() + 60_000));
    b.merge(a.exportDoc());
    expect(applySyncedAnswers(b)).toBe(true);
    expect(b.repo.getPlace(closedId)!.status).toBe('open');
    expect(closureLogOf(b).entries()).toMatchObject([{ placeId: closedId, answered: true }]);
    expect(new WhatsNewLog(new SqliteStateStore(b.repo.db)).unseen()).toBe(0);
    // Nothing more to do: no loop.
    expect(applySyncedAnswers(b)).toBe(false);
    // B's next monthly check does not raise the same flag again.
    const later = new Date(NOW.getTime() + 31 * DAY);
    await runDueChecks(b.repo, osm(), mutB, new AbortController().signal, later);
    expect(b.repo.getPlace(closedId)!.status).toBe('open');
    expect(closureLogOf(b).entries()).toHaveLength(1);
  });

  it('"Got it" and "Confirmed closed" apply as on the card; an answer to an older flag does not', () => {
    const signal: ClosureSignal = { code: 'lifecycle_prefix', reliability: 'high', source: 'osm', detail: 'x', observedAt: NOW.toISOString(), data: { key: 'disused:amenity', value: 'restaurant' } };
    const tags = { 'disused:amenity': 'restaurant' };
    const flagged = rec({ status: 'maybe_closed', closedSignals: [signal], osmTags: tags });
    const hash = closureTagsHash(tags);
    const at = new Date(NOW.getTime() + 1000).toISOString();
    expect(answeredNow(flagged, { decision: 'acknowledged', decidedAt: at, tagsHash: hash }, hash)).toEqual({ status: 'open', closedSignals: [{ ...signal, acknowledged: true }] });
    expect(answeredNow(flagged, { decision: 'closed', decidedAt: at, tagsHash: hash }, hash)).toEqual({ status: 'closed', closedSignals: [signal] });
    // Other tags (a newer flag): untouched; no fingerprint: by date.
    expect(answeredNow(flagged, { decision: 'still_open', decidedAt: at, tagsHash: 'other' }, hash)).toBeNull();
    expect(answeredNow(flagged, { decision: 'still_open', decidedAt: new Date(NOW.getTime() - 1000).toISOString() }, undefined)).toBeNull();
    expect(answeredNow(flagged, { decision: 'still_open', decidedAt: at }, undefined)).toEqual({ status: 'open', closedSignals: [] });
    // Already so: nothing.
    expect(answeredNow(rec({ status: 'closed', closedSignals: [signal], osmTags: tags }), { decision: 'closed', decidedAt: at, tagsHash: hash }, hash)).toBeNull();
  });

  it('the answers older versions kept on one device move into my document once (union, latest wins)', async () => {
    const a = await openStore('c3');
    a.editClosureAnswers({ 'osm:node/1': { decision: 'closed', decidedAt: '2026-10-05T00:00:00.000Z' }, 'osm:node/2': { decision: 'still_open', decidedAt: '2026-10-01T00:00:00.000Z' } });
    setSetting(RESOLUTIONS_KEY, JSON.stringify({
      'osm:node/1': { decision: 'still_open', decidedAt: '2026-10-01T00:00:00.000Z' },
      'osm:node/2': { decision: 'acknowledged', decidedAt: '2026-10-09T00:00:00.000Z', tagsHash: 'h' },
      'osm:node/3': { decision: 'moved', decidedAt: '2026-10-02T00:00:00.000Z' },
    }));
    expect(loadResolutions(a)['osm:node/2']?.decision).toBe('acknowledged');
    expect(migrateResolutions(a)).toBe(3);
    expect(getSetting(RESOLUTIONS_KEY)).toBeNull();
    expect(a.closureAnswers()).toEqual({
      'osm:node/1': { decision: 'closed', decidedAt: '2026-10-05T00:00:00.000Z' },
      'osm:node/2': { decision: 'acknowledged', decidedAt: '2026-10-09T00:00:00.000Z', tagsHash: 'h' },
      'osm:node/3': { decision: 'moved', decidedAt: '2026-10-02T00:00:00.000Z' },
    });
    expect(migrateResolutions(a)).toBe(0);
    expect(mergeResolutions({ x: { decision: 'closed', decidedAt: '2026-01-02T00:00:00Z' } }, { x: { decision: 'moved', decidedAt: '2026-01-01T00:00:00Z' } }).x?.decision).toBe('closed');
  });
});

describe('false closure flags of older versions (a former use next to an active feature)', () => {
  const wasPastry: ClosureSignal = {
    code: 'lifecycle_prefix', reliability: 'medium', source: 'osm', detail: 'Tagged was:shop=pastry', observedAt: NOW.toISOString(), data: { key: 'was:shop', value: 'pastry' },
  };
  const cafeTags = { amenity: 'cafe', opening_hours: 'Mo-Su 08:00-17:00', cuisine: 'coffee_shop;cake;tea', outdoor_seating: 'yes', internet_access: 'wlan', 'was:shop': 'pastry' };

  it('are not read, and are cleared: the place is open again', () => {
    const flagged = rec({ status: 'maybe_closed', closedSignals: [wasPastry], osmTags: cafeTags });
    expect(readSignals(flagged)).toEqual([]);
    expect(falseFlagPatch(flagged)).toEqual({ status: 'open', closedSignals: [] });
    // A real closure (`disused:` only, no active feature) stays.
    const disused = rec({ status: 'maybe_closed', closedSignals: [{ ...wasPastry, reliability: 'high' }], osmTags: { 'disused:shop': 'pastry' } });
    expect(readSignals(disused)).toHaveLength(1);
    expect(falseFlagPatch(disused)).toBeNull();
    // Another sign still waiting: kept, still "maybe closed".
    const named: ClosureSignal = { ...wasPastry, code: 'name_changed', detail: 'Name changed' };
    expect(falseFlagPatch(rec({ status: 'maybe_closed', closedSignals: [wasPastry, named], osmTags: cafeTags }))).toEqual({ status: 'maybe_closed', closedSignals: [named] });
  });

  it('on the next run: cleared in the place cache and removed from What\'s new', async () => {
    const SQL = await initSqlJs();
    let n = 0;
    const store = DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:test-owner', actor: 'dd'.repeat(16), newId: () => `id${++n}` });
    const mutate = <T,>(fn: (s: DataStore) => T): T => fn(store);
    const pt = { type: 'Point' as const, coordinates: [2.35, 48.85] as [number, number] };
    store.putSave({ place: { osm: { type: 'node', id: 501 }, name: 'Café Imaginaire', category: 'amenity=cafe', geometry: pt } });
    store.putSave({ place: { osm: { type: 'node', id: 502 }, name: 'Ancienne Librairie', category: 'shop=books', geometry: pt } });
    store.repo.updatePlaceOsmData('osm:node/501', { status: 'maybe_closed', closedSignals: [wasPastry], osmTags: cafeTags });
    store.repo.updatePlaceOsmData('osm:node/502', { status: 'maybe_closed', closedSignals: [{ ...wasPastry, reliability: 'high' }], osmTags: { 'disused:shop': 'books' } });
    recordDetections(store, [
      { placeId: 'osm:node/501', name: 'Café Imaginaire', signals: [wasPastry] },
      { placeId: 'osm:node/502', name: 'Ancienne Librairie', signals: [wasPastry] },
    ], 'check', NOW.getTime());
    expect(closureLogOf(store).entries()).toHaveLength(2);

    expect(clearFalseFlags(myOsmPlaces(store.repo), mutate)).toEqual(['osm:node/501']);
    expect(store.repo.getPlace('osm:node/501')).toMatchObject({ status: 'open', closedSignals: [] });
    expect(store.repo.getPlace('osm:node/502')!.status).toBe('maybe_closed');
    expect(closureLogOf(store).entries().map((e) => e.placeId)).toEqual(['osm:node/502']);
    // Nothing left to clear the next time.
    expect(clearFalseFlags(myOsmPlaces(store.repo), mutate)).toEqual([]);
  });
});

describe('"Not found in OpenStreetMap" flags of older versions (an empty or failed answer is never "absent")', () => {
  const notFound: ClosureSignal = { code: 'not_found', reliability: 'high', source: 'osm', detail: 'No longer in OpenStreetMap', observedAt: '2026-12-23T19:12:00Z' };
  const CHECK = new Date('2026-12-28T10:00:00Z');
  const tags = { amenity: 'restaurant', name: 'Le Comptoir Fictif', opening_hours: 'Mo-Sa 12:00-14:30,19:00-22:30' };
  const el = (type: 'node' | 'way', id: number, extra: Record<string, unknown> = {}) => ({ type, id, lat: 48.8601, lon: 2.3502, version: 3, timestamp: '2026-04-02T10:00:00Z', tags, ...extra });

  /** Overpass returns only 601; the OSM API: 602 there (200), 603 failing (500), 605 gone (410) and re-mapped as way 9001. */
  function fetchFake(calls: string[]) {
    return async (url: string, init?: RequestInit): Promise<Response> => {
      calls.push(url);
      const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('interpreter')) {
        const q = decodeURIComponent(String(init?.body ?? '').replace(/^data=/, '').replace(/\+/g, ' '));
        if (q.includes('around:')) return ok({ elements: [{ type: 'way', id: 9001, center: { lat: 48.86025, lon: 2.35035 }, tags: { ...tags, building: 'yes' } }] });
        return ok({ osm3s: { timestamp_osm_base: '2026-12-28T09:59:00Z' }, elements: q.includes('601') ? [el('node', 601)] : [] });
      }
      if (url.endsWith('/node/602.json')) return ok({ elements: [el('node', 602)] });
      if (url.endsWith('/node/603.json')) return new Response('oops', { status: 500 });
      if (url.endsWith('/node/605.json')) return new Response('', { status: 410 });
      if (url.endsWith('/node/605/history.json')) return ok({ elements: [el('node', 605), { type: 'node', id: 605, version: 4, visible: false, timestamp: '2026-12-22T08:00:00Z' }] });
      return new Response('no fixture', { status: 599 });
    };
  }

  it('checked again at once; cleared when OpenStreetMap has it (200), kept when it cannot tell, my "closed" kept; re-mapped proposes a link', async () => {
    const SQL = await initSqlJs();
    let n = 0;
    const store = DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:test-owner', actor: 'ee'.repeat(16), newId: () => `id${++n}` });
    const mutate = <T,>(fn: (s: DataStore) => T): T => fn(store);
    const pt = { type: 'Point' as const, coordinates: [2.3502, 48.8601] as [number, number] };
    for (const id of [601, 602, 603, 604, 605]) {
      store.putSave({ place: { osm: { type: 'node', id }, name: 'Le Comptoir Fictif', category: 'amenity=restaurant', geometry: pt } });
      // Flagged by the 23 December run, checked then (the monthly check would wait until January).
      store.repo.updatePlaceOsmData(`osm:node/${id}`, { status: 'maybe_closed', closedSignals: [notFound], osmTags: tags, osmSyncedAt: Date.parse('2026-12-23T19:12:00Z') });
    }
    // 604: I confirmed it closed: my answer stays, the place is not checked.
    resolveClosure(store.repo.getPlace('osm:node/604')!, 'closed', mutate, new Date('2026-12-24T09:00:00Z'));
    recordDetections(store, [601, 602, 603, 605].map((id) => ({ placeId: `osm:node/${id}`, name: 'Le Comptoir Fictif', signals: [notFound] })), 'check', Date.parse('2026-12-23T19:12:00Z'));
    expect(closureLogOf(store).entries()).toHaveLength(4);

    const places = myOsmPlaces(store.repo);
    expect(dueCandidates(places, CHECK).map((c) => c.placeId).sort()).toEqual(['osm:node/601', 'osm:node/602', 'osm:node/603', 'osm:node/605']);

    const calls: string[] = [];
    const osm = createOsmClient({
      userAgent: 'TrianguLair-tests/0.0.1 (+https://github.com/ndx1905-github/TrianguLair)',
      fetch: fetchFake(calls) as never,
      platform: 'web',
      endpoints: { overpass: ['https://overpass.test/api/interpreter'], osmApi: 'https://osmapi.test' },
      rateLimits: { overpass: { minIntervalMs: 0, maxConcurrent: 4 }, osmApi: { minIntervalMs: 0, maxConcurrent: 4 } },
      http: { maxRetryDelayMs: 0 },
      closure: { now: () => CHECK },
    });
    expect(await runDueChecks(store.repo, osm, mutate, new AbortController().signal, CHECK)).toBe(4);

    // Returned by Overpass, and present in the OSM API (200): the app's flag goes, What's new too.
    for (const id of ['osm:node/601', 'osm:node/602']) {
      expect(store.repo.getPlace(id)).toMatchObject({ status: 'open', closedSignals: [] });
      expect(store.repo.getPlace(id)!.osmSyncedAt).toBe(CHECK.getTime());
    }
    // The OSM API failed: nothing said, nothing changed, asked again on the next run.
    expect(store.repo.getPlace('osm:node/603')).toMatchObject({ status: 'maybe_closed' });
    expect(readSignals(store.repo.getPlace('osm:node/603')!).map((s) => s.code)).toEqual(['not_found']);
    // My "closed" stays.
    expect(store.repo.getPlace('osm:node/604')!.status).toBe('closed');
    expect(store.closureAnswers()['osm:node/604']?.decision).toBe('closed');
    // Deleted (410) and the same restaurant some 20 m away as a building: moved or redrawn, not closed.
    const moved = store.repo.getPlace('osm:node/605')!;
    expect(moved.status).toBe('open');
    expect(readSignals(moved).map((s) => s.code)).toEqual(['remapped']);
    expect(remapTargetOf(moved)).toMatchObject({ ref: { type: 'way', id: 9001 }, name: 'Le Comptoir Fictif' });
    expect(closureCardShown(moved)).toBe(false);
    // What's new: the false flags are gone; the undecided one stays.
    expect(closureLogOf(store).entries().map((e) => e.placeId).sort()).toEqual(['osm:node/603']);
    expect(dueCandidates(myOsmPlaces(store.repo), CHECK).map((c) => c.placeId)).toEqual(['osm:node/603']);

    // Nothing moves by itself: my save is still on the deleted node until I tap « Relier au nouveau ».
    expect(store.repo.getMySaveForPlace('osm:node/605')).toBeTruthy();
    const r = relinkRemapped(moved, mutate);
    expect(r).toMatchObject({ to: 'osm:way/9001', name: 'Le Comptoir Fictif' });
    expect(store.repo.getMySaveForPlace('osm:way/9001')).toBeTruthy();
    expect(store.repo.getMySaveForPlace('osm:node/605')).toBeFalsy();
  });

  it('the card box: one question, the checks, nothing for a place that is not in doubt', () => {
    expect(closureCardShown(rec({ status: 'maybe_closed', closedSignals: [notFound] }))).toBe(true);
    expect(closureCardShown(rec({ status: 'maybe_closed', closedSignals: [{ ...notFound, acknowledged: true }] }))).toBe(false);
    expect(closureCardShown(rec({ status: 'open', closedSignals: [] }))).toBe(false);
    expect(hasUnconfirmedAbsence(rec({ status: 'maybe_closed', closedSignals: [notFound] }))).toBe(true);
    expect(hasUnconfirmedAbsence(rec({ status: 'closed', closedSignals: [notFound] }))).toBe(false);
    expect(remapTargetOf(rec({ closedSignals: [{ ...notFound, code: 'remapped', data: { type: 'way', id: 'x', name: 'A', lat: '1', lon: '2' } }] }))).toBeNull();
  });
});
