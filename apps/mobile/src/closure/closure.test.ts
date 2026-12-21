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
import { checkInputOf, dueCandidates, falseFlagPatch, isDueOnCardOpen, isTemporary, noticeFor, openSignals, parseResolutions, patchFromResolution, patchFromResult, readSignals, reopeningOf, signalsSince, tagsHashOf } from './glue';
import { osmDate, signalText } from './labels';
import { clearFalseFlags, closureLogOf, loadResolutions, myOsmPlaces, recordDetections, resolveClosure, runDueChecks } from './run';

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
    expect(loadResolutions()[closedId]?.decision).toBe('still_open');
    // Stored with the fingerprint of the tags it answered.
    expect(loadResolutions()[closedId]?.tagsHash).toBe(closureTagsHash(place.osmTags));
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
