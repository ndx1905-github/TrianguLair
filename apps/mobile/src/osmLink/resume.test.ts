/**
 * Running the bulk search again (lastRun.ts, bulkRun.ts): only the places that could not be checked
 * (or moved, renamed, new, too old) are asked again, the others keep their result; the outcomes are
 * kept on the device and merged; the places still not checked get a second, patient try (one
 * request at a time); what each server answered is counted for the technical log (osm/netLog.ts);
 * "Search by name" for a place not found.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { PlaceRecord } from '@triangulair/data';
import { HttpError } from '@triangulair/osm';
import type { BBoxLike, OsmCandidate, OsmLookup } from '@triangulair/import';

import { beginNetLog, endNetLog, hostLine, netLogLine, recordingFetch } from '../osm/netLog';
import { bulkRun, cancelBulkMatch, startBulkMatch, type RunReport } from './bulkRun';
import { changedSince, emptyLastRun, parseLastRun, planResume, resumedMatches, withOutcomes, type LastRun } from './lastRun';
import { findMatches, matchWithTiles, searchByName, type PlaceMatch } from './match';
import type { BasePoi } from '../places/basePoi';
import { emptyReview, withMatches } from './review';
import { resetReviewCache, reviewState } from './useReview';

const place = (id: string, name: string, lat: number, lon: number) =>
  ({ id, name, lat, lon, osmType: null, osmId: null, kind: 'place', category: null, address: null, geometry: { type: 'Point', coordinates: [lon, lat] } }) as unknown as PlaceRecord;
const cand = (id: number, name: string, lat: number, lon: number): OsmCandidate => ({ ref: { type: 'node', id }, name, lat, lon, category: 'amenity=restaurant', tags: { name, amenity: 'restaurant' } });
const inside = (b: BBoxLike, c: { lat: number; lon: number }) => c.lat >= b.south && c.lat <= b.north && c.lon >= b.west && c.lon <= b.east;
const match = (p: PlaceRecord, kind: PlaceMatch['kind'], candidates: OsmCandidate[] = []): PlaceMatch => ({
  placeId: p.id,
  name: p.name,
  lat: p.lat,
  lon: p.lon,
  kind,
  candidates: candidates.map((c) => ({ ...c, similarity: 1, distanceM: 3 })),
});

const DAY = 24 * 3600_000;
const NOW = 100 * DAY;

// Three regions far apart: Paris, Lyon, Lille.
const PARIS = place('local:paris', 'Chez Volubel', 48.85, 2.35);
const LYON = place('local:lyon', 'Tisaro Rimano', 45.76, 4.83);
const LILLE = place('local:lille', 'Brasserie Quelvane', 50.63, 3.06);
const POIS = [cand(1, 'Chez Volubel', 48.85003, 2.35002), cand(2, 'Tisaro Rimano', 45.76002, 4.83001), cand(3, 'Brasserie Quelvane', 50.63002, 3.06001)];

/** A lookup that records what it is asked and fails (504) for the bboxes of the regions given. */
function servers(failFor: (b: BBoxLike) => boolean = () => false) {
  const asked: BBoxLike[][] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const lookup: OsmLookup = {
    async inBBox() {
      return [];
    },
    async inBBoxes(boxes) {
      asked.push(boxes);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      if (boxes.some(failFor)) throw new HttpError(504, 'https://overpass-api.de/api/interpreter', 'busy');
      return { candidates: POIS.filter((c) => boxes.some((b) => inside(b, c))), truncated: false };
    },
    async search() {
      return [];
    },
  };
  return { lookup, asked, maxInFlight: () => maxInFlight };
}
const isLyon = (b: BBoxLike) => b.south < 46 && b.north > 45.5;

afterEach(() => {
  cancelBulkMatch();
  resetReviewCache();
});

describe('the last run kept on the device', () => {
  it('records each outcome with my name, position and when; reads back; unreadable is nothing', () => {
    const r = withOutcomes(emptyLastRun(), [match(PARIS, 'confident'), match(LYON, 'failed')], NOW);
    const back = parseLastRun(JSON.stringify(r));
    expect(back).toEqual(r);
    expect(back.outcomes['local:lyon']).toEqual({ kind: 'failed', name: 'Tisaro Rimano', lat: 45.76, lon: 4.83, at: NOW });
    // Merged: a newer outcome replaces the older one of the same place, the others stay.
    const next = withOutcomes(back, [match(LYON, 'doubtful')], NOW + 1);
    expect(next.outcomes['local:lyon']!.kind).toBe('doubtful');
    expect(next.outcomes['local:paris']!.kind).toBe('confident');
    expect(next.at).toBe(NOW + 1);
    expect(parseLastRun('{nope')).toEqual(emptyLastRun());
    expect(parseLastRun(JSON.stringify({ v: 1, at: 1, outcomes: { x: { kind: 'weird', name: 'a', lat: 1, lon: 1, at: 1 } } })).outcomes).toEqual({});
  });

  it('a place moved more than a few meters or renamed has changed', () => {
    const o = { name: 'Chez Volubel', lat: 48.85, lon: 2.35 };
    expect(changedSince(PARIS, o)).toBe(false);
    expect(changedSince({ ...PARIS, lat: 48.85005 }, o)).toBe(false);
    expect(changedSince({ ...PARIS, lat: 48.851 }, o)).toBe(true);
    expect(changedSince({ ...PARIS, name: 'Chez Volubel (terrasse)' }, o)).toBe(true);
  });

  it('plans the retry: only the places not checked, changed, too old or never searched are asked again', () => {
    const ps = [
      place('a', 'Not checked', 48.1, 2.1),
      place('b', 'To check', 48.2, 2.2),
      place('c', 'Not found', 48.3, 2.3),
      place('d', 'Moved', 48.4, 2.4),
      place('e', 'Renamed now', 48.5, 2.5),
      place('f', 'Never searched', 48.6, 2.6),
      place('g', 'Too old', 48.7, 2.7),
      place('h', 'Found before this version', 48.8, 2.8),
      place('i', 'Not checked, found since by the review', 48.9, 2.9),
    ];
    const by = Object.fromEntries(ps.map((p) => [p.id, p]));
    let last: LastRun = withOutcomes(emptyLastRun(), [match(by.a!, 'failed'), match(by.b!, 'doubtful'), match(by.c!, 'none'), match(by.g!, 'confident'), match(by.i!, 'failed')], NOW - DAY);
    last = withOutcomes(last, [match({ ...by.d!, lat: 48.41 }, 'confident'), match({ ...by.e!, name: 'Renamed' }, 'confident')], NOW - DAY);
    let review = withMatches(emptyReview(), [match(by.b!, 'doubtful', [POIS[0]!, POIS[1]!]), match(by.c!, 'none'), match(by.d!, 'confident', [POIS[0]!]), match(by.e!, 'confident', [POIS[0]!]), match(by.h!, 'none')], NOW - DAY);
    review = withMatches(review, [match(by.g!, 'confident', [POIS[0]!])], NOW - 60 * DAY);
    review = withMatches(review, [match(by.i!, 'doubtful', [POIS[0]!])], NOW - 1000);

    const plan = planResume(ps, last, review, NOW);
    expect(plan.recheck.map((p) => p.id)).toEqual(['a', 'd', 'e', 'f', 'g']);
    expect(plan.why).toEqual({ a: 'failed', d: 'changed', e: 'changed', f: 'never', g: 'old' });
    expect(plan.kept.map((m) => [m.placeId, m.kind])).toEqual([
      ['b', 'doubtful'],
      ['c', 'none'],
      ['h', 'none'],
      ['i', 'doubtful'],
    ]);
    // The candidates come back from the review.
    expect(plan.kept[0]!.candidates.map((c) => c.ref.id)).toEqual([1, 2]);
    // As the tool shows it: the results kept, the others "not checked", in my order.
    expect(resumedMatches(plan, ps).map((m) => m.kind)).toEqual(['failed', 'doubtful', 'none', 'failed', 'failed', 'failed', 'failed', 'none', 'doubtful']);
  });
});

describe('retry only the places not checked', () => {
  it('a first run with a server failing for one region; the retry asks only for it; the counts update', async () => {
    const ps = [PARIS, LYON, LILLE];
    let last = emptyLastRun();
    const onOutcomes = (found: readonly PlaceMatch[], now: number) => {
      last = withOutcomes(last, found, now);
    };
    const reports: RunReport[] = [];
    // Lyon's server fails, the patient try too.
    const down = servers(isLyon);
    const first = await startBulkMatch(ps, {
      lookup: down.lookup,
      patient: { lookup: down.lookup },
      tiles: [],
      batching: { maxBBoxesPerRequest: 1 },
      onOutcomes,
      onReport: (r) => reports.push(r),
    });
    expect(first!.map((m) => [m.placeId, m.kind])).toEqual([
      ['local:paris', 'confident'],
      ['local:lyon', 'failed'],
      ['local:lille', 'confident'],
    ]);
    // Every outcome kept on the device, "not checked" included.
    expect(Object.fromEntries(Object.entries(last.outcomes).map(([id, o]) => [id, o.kind]))).toEqual({ 'local:paris': 'confident', 'local:lyon': 'failed', 'local:lille': 'confident' });
    expect(reports).toEqual([expect.objectContaining({ outcome: 'done', kept: 0, asked: 3, failedFirst: 1, failedAfter: 1 })]);

    // Opened again later: Lyon only is asked again, Paris and Lille keep their result.
    const plan = planResume(ps, last, reviewState(), Date.now());
    expect(plan.recheck.map((p) => p.id)).toEqual(['local:lyon']);
    const up = servers();
    const totals: number[] = [];
    const second = startBulkMatch(plan.recheck, { lookup: up.lookup, tiles: [], previous: plan.kept, order: ps.map((p) => p.id), onOutcomes, onReport: (r) => reports.push(r) });
    const s = bulkRun();
    // The results kept show at once, as done.
    if (s.status === 'running') totals.push(s.done, s.total, s.matches.length);
    const after = await second;
    expect(totals).toEqual([2, 3, 2]);
    expect(up.asked.flat().every(isLyon)).toBe(true);
    expect(up.asked.length).toBeGreaterThan(0);
    expect(after!.map((m) => [m.placeId, m.kind])).toEqual([
      ['local:paris', 'confident'],
      ['local:lyon', 'confident'],
      ['local:lille', 'confident'],
    ]);
    expect(last.outcomes['local:lyon']!.kind).toBe('confident');
    expect(reports[1]).toEqual(expect.objectContaining({ outcome: 'done', kept: 2, asked: 1, failedFirst: 0, failedAfter: 0 }));
    // Nothing left to ask.
    expect(planResume(ps, last, reviewState(), Date.now()).recheck).toEqual([]);
  });

  it('a place moved since is asked again even though it was found', async () => {
    let last = emptyLastRun();
    await startBulkMatch([PARIS, LILLE], { lookup: servers().lookup, tiles: [], onOutcomes: (f, now) => (last = withOutcomes(last, f, now)) });
    const moved = { ...PARIS, lat: 48.8505 } as PlaceRecord;
    const plan = planResume([moved, LILLE], last, reviewState(), Date.now());
    expect(plan.recheck.map((p) => p.id)).toEqual(['local:paris']);
    expect(plan.why['local:paris']).toBe('changed');
  });

  it('the patient try: the places not checked asked again one request at a time, with another lookup', async () => {
    const quick = servers(isLyon);
    const patient = servers();
    const reports: RunReport[] = [];
    const phases: string[] = [];
    const out = await startBulkMatch([PARIS, LYON, LILLE], {
      lookup: quick.lookup,
      patient: { lookup: patient.lookup },
      tiles: [],
      batching: { maxBBoxesPerRequest: 1 },
      onReport: (r) => reports.push(r),
    }).finally(() => phases.push(bulkRun().status));
    expect(out!.map((m) => m.kind)).toEqual(['confident', 'confident', 'confident']);
    // Only Lyon went to the patient servers, one request at a time.
    expect(patient.asked.flat().every(isLyon)).toBe(true);
    expect(patient.maxInFlight()).toBe(1);
    expect(reports[0]).toEqual(expect.objectContaining({ failedFirst: 1, failedAfter: 0 }));
    expect(bulkRun()).toMatchObject({ status: 'done', network: 'ok' });
  });
});

describe('what each server answered, for the technical log', () => {
  it('counts answers by status, network errors (CORS) and timeouts per host; no query, name or position', async () => {
    let t = 0;
    const inner = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url.includes('private.coffee')) throw new TypeError('Failed to fetch');
      if (url.includes('dresel')) {
        t += 20_000;
        const e = new Error('aborted');
        e.name = 'AbortError';
        throw e;
      }
      if (url.includes('photon')) return new Response('{"features":[]}', { status: 200 });
      return new Response('busy', { status: init?.method === 'POST' ? 429 : 200 });
    };
    const f = recordingFetch(inner, () => t);
    // Not recording: nothing counted.
    await f('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=secret' });
    beginNetLog();
    await f('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=secret' });
    await f('https://overpass-api.de/api/status');
    await expect(f('https://overpass.private.coffee/api/interpreter', { method: 'POST' })).rejects.toThrow();
    await expect(f('https://ovp.dresel.systems/api/interpreter', { method: 'POST' })).rejects.toThrow();
    await f('https://photon.komoot.io/api?q=Chez+Volubel&lat=48.85&lon=2.35');
    const stats = endNetLog();
    expect(stats.get('overpass-api.de')).toMatchObject({ requests: 2, status: { 200: 1, 429: 1 } });
    expect(stats.get('overpass.private.coffee')).toMatchObject({ requests: 1, networkErrors: 1 });
    expect(stats.get('ovp.dresel.systems')).toMatchObject({ requests: 1, timeouts: 1 });
    const line = netLogLine(stats);
    expect(line).toContain('overpass-api.de 2 req: 200×1, 429×1');
    expect(line).toContain('overpass.private.coffee 1 req: 1 network/CORS');
    expect(line).toContain('ovp.dresel.systems 1 req: 1 timeout');
    expect(line).not.toMatch(/secret|Volubel|48\.85/);
    expect(hostLine('x', { requests: 0, status: {}, serverTimeouts: 0, timeouts: 0, cancelled: 0, networkErrors: 0, slowestMs: 0 })).toBe('x 0 req: -');
  });
});

describe('search by name', () => {
  it('finds my place by its name farther than the bulk search looks', async () => {
    const p = place('local:x', 'Brasserie Quelvane', 50.62, 3.06);
    const lookup: OsmLookup = {
      async inBBox() {
        return [];
      },
      async search(q, o) {
        expect(q).toBe('Brasserie Quelvane');
        expect(o.near).toEqual({ lat: 50.62, lon: 3.06 });
        return [{ ref: { type: 'node', id: 3 }, name: 'Brasserie Quelvane', lat: 50.6295, lon: 3.06, category: 'amenity=restaurant', kind: 'poi' }];
      },
    };
    const m = await searchByName(p, lookup);
    expect(m.kind).not.toBe('failed');
    expect(m.kind).not.toBe('none');
    expect(m.candidates[0]!.ref.id).toBe(3);
    expect(m.candidates[0]!.distanceM).toBeGreaterThan(1000);
  });

  it('nothing by that name: not found, and a failed search throws', async () => {
    const p = place('local:x', 'Brasserie Quelvane', 50.62, 3.06);
    const empty: OsmLookup = { inBBox: async () => [], search: async () => [] };
    expect((await searchByName(p, empty)).kind).toBe('none');
    const down: OsmLookup = {
      inBBox: async () => [],
      search: async () => {
        throw new Error('down');
      },
    };
    await expect(searchByName(p, down)).rejects.toThrow();
  });
});

describe('no answer is never "not found"; the base map’s places count (beta feedback: "Fiorito")', () => {
  // My "Fiorito" (imported), and the base map's "Fiorito - Argentine Restaurant" 20 m away (invented coordinates).
  const FIORITO = place('local:fiorito', 'Fiorito', 25.82713, -80.19182);
  const TILE: BasePoi = { name: 'Fiorito - Argentine Restaurant', lat: 25.82731, lon: -80.19182, osmCategory: 'amenity=restaurant', ref: { type: 'node', id: 4242 } };
  const overpassDown = (search: OsmLookup['search']): OsmLookup => ({
    inBBox: async () => [],
    inBBoxes: async () => {
      throw new HttpError(504, 'https://overpass-api.de/api/interpreter', 'busy');
    },
    ...(search && { search }),
  });

  it('Overpass down, the name search answers with nothing: not checked, never "not found"', async () => {
    const [m] = await findMatches([FIORITO], overpassDown(async () => []));
    expect(m!.kind).toBe('failed');
  });

  it('Overpass down: the base map’s place loaded on the device makes it a confident match', async () => {
    const [m] = await findMatches([FIORITO], overpassDown(async () => []), { tiles: [TILE] });
    expect(m!.kind).toBe('confident');
    expect(m!.candidates[0]!.ref).toEqual({ type: 'node', id: 4242 });
  });

  it('the review: the tiles around a place not found give it its candidate; nothing near, nothing', () => {
    const m = matchWithTiles(FIORITO, [TILE]);
    expect(m?.kind).toBe('confident');
    expect(m?.candidates[0]!.name).toBe('Fiorito - Argentine Restaurant');
    expect(matchWithTiles(FIORITO, [{ ...TILE, lat: 25.9 }])).toBeNull();
    expect(matchWithTiles(FIORITO, [{ ...TILE, name: 'Casa Volubel' }])).toBeNull();
    expect(matchWithTiles(FIORITO, [])).toBeNull();
    // Refused ("Not this one"): not proposed again.
    expect(matchWithTiles(FIORITO, [TILE], [], { refused: new Set(['node/4242']) })).toBeNull();
  });
});
