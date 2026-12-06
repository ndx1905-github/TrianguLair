/**
 * The bulk matching run (bulkRun.ts): progressive matches, the review filled as they come, the
 * status line (busy, not offline), the cell cache kept on the device (cellCache.ts), and the
 * cuisine values ticked one by one (tags/cuisine.ts).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { PlaceRecord } from '@triangulair/data';
import { RateLimitedError } from '@triangulair/osm';
import type { OsmCandidate, OsmLookup } from '@triangulair/import';

import { pickedPlans, toggleAll, togglePlace, toggleValue, type CuisinePlan } from '../tags/cuisine';
import { bulkRun, cancelBulkMatch, dropFromRun, networkKey, runListeners, startBulkMatch } from './bulkRun';
import { cellCacheOn, MAX_CELLS, trimCandidate, type KeyValue } from './cellCache';
import { findMatches, type PlaceMatch } from './match';
import { resetReviewCache, reviewState } from './useReview';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const place = (id: string, name: string, lat: number, lon: number) =>
  ({ id, name, lat, lon, osmType: null, osmId: null, kind: 'place', category: null, address: null, geometry: { type: 'Point', coordinates: [lon, lat] } }) as unknown as PlaceRecord;
const cand = (id: number, name: string, lat: number, lon: number): OsmCandidate => ({ ref: { type: 'node', id }, name, lat, lon, category: 'amenity=restaurant', tags: { name, amenity: 'restaurant' } });
const inside = (b: { south: number; north: number; west: number; east: number }, c: OsmCandidate) => c.lat >= b.south && c.lat <= b.north && c.lon >= b.west && c.lon <= b.east;

/** Two regions: Paris answers at once, Lyon late; Lyon fails once with a 429 first. */
function twoRegions(): OsmLookup & { searches: string[] } {
  const pois = [cand(1, 'Chez Volubel', 48.85003, 2.35002), cand(2, 'Tisaro Rimano', 45.76002, 4.83001)];
  let lyonTries = 0;
  const l = {
    searches: [] as string[],
    async inBBox() {
      return [];
    },
    async inBBoxes(boxes: { south: number; north: number; west: number; east: number }[]) {
      if (boxes.some((b) => b.south < 46)) {
        await sleep(300);
        if (lyonTries++ === 0) throw new RateLimitedError(429, 'https://overpass-api.de/api/interpreter', 'busy', undefined);
      }
      return { candidates: pois.filter((c) => boxes.some((b) => inside(b, c))), truncated: false };
    },
    async search(q: string) {
      l.searches.push(q);
      return [];
    },
  };
  return l;
}

const memoryKv = (): KeyValue & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
};

afterEach(() => {
  cancelBulkMatch();
  resetReviewCache();
});

describe('progressive matching', () => {
  it('findMatches tells each place as its batch answers, before the run ends', async () => {
    const seen: [string, PlaceMatch['kind'], number][] = [];
    const t0 = Date.now();
    const out = await findMatches([place('local:a', 'Chez Volubel', 48.85, 2.35), place('local:b', 'Tisaro Rimano', 45.76, 4.83)], twoRegions(), {
      onMatch: (m, final) => final && seen.push([m.placeId, m.kind, Date.now() - t0]),
      batching: { maxBBoxesPerRequest: 1 },
    });
    expect(out.map((m) => m.kind)).toEqual(['confident', 'confident']);
    const a = seen.find((x) => x[0] === 'local:a')!;
    const b = seen.find((x) => x[0] === 'local:b')!;
    expect(a[1]).toBe('confident');
    expect(a[2]).toBeLessThan(b[2]);
  });

  it('the run shows confident matches while it goes on, says "busy" (not offline) on a 429, and fills the review as it goes', async () => {
    const states: string[] = [];
    const listener = () => {
      const s = bulkRun();
      states.push(s.status === 'running' ? `running:${s.matches.filter((m) => m.kind === 'confident').length}:${s.network}` : s.status);
    };
    runListeners.add(listener);
    const p = startBulkMatch([place('local:a', 'Chez Volubel', 48.85, 2.35), place('local:b', 'Tisaro Rimano', 45.76, 4.83)], { lookup: twoRegions(), tiles: [], batching: { maxBBoxesPerRequest: 1 } });
    await sleep(280);
    // Paris is known while Lyon is still being asked.
    expect(states).toContain('running:1:ok');
    const matches = await p;
    runListeners.delete(listener);
    expect(matches!.map((m) => m.kind)).toEqual(['confident', 'confident']);
    // The 429 said "busy" for a while (the batch is retried, it never said "offline").
    expect(states.some((s) => s.endsWith(':busy'))).toBe(true);
    expect(states.some((s) => s.endsWith(':offline'))).toBe(false);
    expect(bulkRun()).toMatchObject({ status: 'done', network: 'ok' });
    expect(Object.keys(reviewState().matches).sort()).toEqual(['local:a', 'local:b']);
  });

  it('linked places leave the run’s list; cancel stops it', async () => {
    const p = startBulkMatch([place('local:a', 'Chez Volubel', 48.85, 2.35), place('local:b', 'Tisaro Rimano', 45.76, 4.83)], { lookup: twoRegions(), tiles: [], batching: { maxBBoxesPerRequest: 1 } });
    await sleep(280);
    dropFromRun(['local:a']);
    const s = bulkRun();
    expect(s.status === 'running' && s.matches.map((m) => m.placeId)).toEqual([]);
    cancelBulkMatch();
    expect(await p).toBeNull();
    expect(bulkRun().status).toBe('idle');
  });

  it('the status line: busy or unreachable while running, offline only when offline', () => {
    expect(networkKey('ok', true)).toBeNull();
    expect(networkKey('busy', true)).toBe('osmLink.netBusy');
    expect(networkKey('unavailable', true)).toBe('osmLink.netUnreachable');
    expect(networkKey('offline', true)).toBe('osmLink.netOffline');
    expect(networkKey('busy', false)).toBe('osmLink.netGaveUp');
  });
});

describe('cell cache on the device', () => {
  it('keeps the cells a few days, with only the tags a link uses, the oldest dropped past the cap', () => {
    const kv = memoryKv();
    let t = 1_000;
    const cache = cellCacheOn(kv, () => t, 10_000, 3);
    const c = { ...cand(1, 'Chez Volubel', 48.850031234567, 2.35), tags: { name: 'Chez Volubel', amenity: 'restaurant', cuisine: 'pizza', 'note:private': 'x', fixme: 'y' } };
    cache.set(new Map([['1:1', [c]], ['1:2', []]]));
    expect(cache.get('1:1')).toEqual([trimCandidate(c)]);
    expect(cache.get('1:1')![0]!.tags).toEqual({ name: 'Chez Volubel', amenity: 'restaurant', cuisine: 'pizza' });
    // An empty cell is known (nothing there), a cell never asked is not.
    expect(cache.get('1:2')).toEqual([]);
    expect(cache.get('9:9')).toBeUndefined();
    cache.set(new Map([['2:1', []], ['2:2', []]]));
    expect(cache.get('1:1')).toBeUndefined();
    expect([...kv.map.keys()].filter((k) => k.startsWith('osmLink:cell:'))).toHaveLength(3);
    // Too old: asked again.
    t += 20_000;
    expect(cache.get('2:2')).toBeUndefined();
    expect(MAX_CELLS).toBeGreaterThan(100);
  });

  it('a second run asks the servers nothing', async () => {
    const kv = memoryKv();
    const cache = cellCacheOn(kv);
    let calls = 0;
    const lookup: OsmLookup = {
      async inBBox() {
        return [];
      },
      async inBBoxes(boxes) {
        calls++;
        const pois = [cand(1, 'Chez Volubel', 48.85003, 2.35002)];
        return { candidates: pois.filter((c) => boxes.some((b) => inside(b, c))), truncated: false };
      },
    };
    const ps = [place('local:a', 'Chez Volubel', 48.85, 2.35)];
    const first = await findMatches(ps, lookup, { cache });
    const second = await findMatches(ps, lookup, { cache });
    expect(calls).toBe(1);
    expect(second.map((m) => [m.kind, m.candidates[0]?.ref.id])).toEqual(first.map((m) => [m.kind, m.candidates[0]?.ref.id]));
  });
});

describe('cuisine values ticked one by one', () => {
  const plan = (placeId: string, values: string[]): { placeId: string; name: string; plan: CuisinePlan } => ({
    placeId,
    name: placeId,
    plan: { parent: { id: 'r', name: 'Restaurant', parentId: null, osmCategories: [] }, items: values.map((value) => ({ value, name: value, tagId: null })) },
  });
  const plans = [plan('a', ['italian', 'pizza']), plan('b', ['thai'])];

  it('nothing is ticked at first: nothing to add', () => {
    expect(pickedPlans(plans, new Map())).toEqual([]);
  });

  it('only Pizza of "italian;pizza": only that sub-tag is added', () => {
    const picks = toggleValue(new Map(), 'a', 'pizza');
    expect(pickedPlans(plans, picks)).toEqual([{ ...plans[0]!, plan: { ...plans[0]!.plan, items: [plans[0]!.plan.items[1]] } }]);
    expect(toggleValue(picks, 'a', 'pizza').size).toBe(0);
  });

  it('a restaurant’s box ticks all its values (or none); "Select all" ticks everything (or nothing)', () => {
    let picks = togglePlace(new Map(), plans[0]!);
    expect([...picks.get('a')!]).toEqual(['italian', 'pizza']);
    picks = togglePlace(picks, plans[0]!);
    expect(picks.size).toBe(0);
    picks = toggleAll(toggleValue(new Map(), 'b', 'thai'), plans);
    expect(pickedPlans(plans, picks).flatMap((p) => p.plan.items.map((i) => i.value))).toEqual(['italian', 'pizza', 'thai']);
    expect(toggleAll(picks, plans).size).toBe(0);
  });
});
