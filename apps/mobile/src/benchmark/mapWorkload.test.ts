import { afterAll, describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { DataStore } from '@triangulair/data';

import { SqlJsDriver } from '../data/sqljsDriver';
import { clusterPins, expansionZoom } from '../places/clustering';
import {
  CAMERA_TRACES,
  MAP_BENCHMARK_SEED,
  WORKLOAD_COUNTS,
  replayCameraTrace,
  seedMapWorkload,
  workloadId,
} from './mapWorkload';

const SQL = await initSqlJs();
const stores: DataStore[] = [];
function freshStore() {
  const store = DataStore.open({
    driver: new SqlJsDriver(new SQL.Database()),
    meId: 'benchmark:owner',
    actor: `benchmark-test-${stores.length}`,
    now: () => 1_700_000_000_000,
    newId: (() => { let n = 0; return () => `test-${++n}`; })(),
  });
  stores.push(store);
  return store;
}
afterAll(() => stores.forEach((store) => store.close()));

describe('disposable native map benchmark workload', () => {
  it('seeds exact full-volume counts with real followed-owner and list relationships', () => {
    const store = freshStore();
    expect(seedMapWorkload(store, 'full')).toEqual(WORKLOAD_COUNTS.full);
    expect(store.repo.queryPlaces({ source: 'mine', limit: 10_001 })).toHaveLength(10_000);
    const foreign = store.repo.queryPlaces({ source: 'friends', limit: 60_001 }).filter((p) => !p.mine);
    expect(foreign).toHaveLength(50_000);
    const people = store.repo.db.all<{ id: string }>('SELECT id FROM people WHERE i_follow = 1 AND is_me = 0');
    expect(people).toHaveLength(200);
    const ownerIds = new Set(people.map((p) => p.id));
    const associations = store.repo.db.all<{ owner_id: string; n: number }>(
      'SELECT owner_id, count(*) AS n FROM saves WHERE owner_id <> ? GROUP BY owner_id',
      [store.meId],
    );
    expect(associations).toHaveLength(200);
    expect(associations.reduce((n, row) => n + row.n, 0)).toBe(50_000);
    expect(associations.every((row) => ownerIds.has(row.owner_id) && row.n === 250)).toBe(true);

    const listIds = store.repo.ownListIds();
    expect(listIds).toHaveLength(500);
    const ownIds = new Set(store.repo.queryPlaces({ source: 'mine', limit: 10_001 }).map((p) => p.id));
    for (const id of listIds) {
      const list = store.repo.getList(id)!;
      expect(list.manualItems).toHaveLength(20);
      expect(list.manualItems.every((item) => ownIds.has(item))).toBe(true);
    }

    const bbox: [number, number, number, number] = [2.2, 48.75, 2.5, 48.95];
    const pins = store.repo.mapPins(bbox);
    expect(pins).toHaveLength(60_000);
    const densePins = pins.filter((p) => Math.abs(p.lon - 2.35) < 0.0015 && Math.abs(p.lat - 48.86) < 0.0015);
    expect(densePins.length).toBeGreaterThan(14_000);
    expect(pins.length - densePins.length).toBeGreaterThan(40_000);
    const clustered = clusterPins(densePins.map(({ id, lat, lon }) => ({ id, lat, lon, color: '#2563EB' })), { zoom: 11 });
    expect(clustered.clusters.length).toBeGreaterThan(0);
    expect(clusterPins(densePins.map(({ id, lat, lon }) => ({ id, lat, lon, color: '#2563EB' })), { zoom: 17 }).clusters).toHaveLength(0);
    expect(expansionZoom(clustered.clusters[0]!, 11, { width: 390, height: 800 })).toBeGreaterThan(11);
    const filtered = store.repo.queryPlaces({ bbox, text: 'Synthetic cached', limit: 60_001 });
    expect(filtered).toHaveLength(50_000);
    expect(filtered.every((p) => p.name.startsWith('Synthetic cached'))).toBe(true);
  }, 120_000);

  it('keeps the small control isolated and free of cached records', () => {
    const store = freshStore();
    expect(seedMapWorkload(store, 'small')).toEqual(WORKLOAD_COUNTS.small);
    expect(store.repo.queryPlaces({ source: 'mine', limit: 101 })).toHaveLength(100);
    expect(store.repo.queryPlaces({ source: 'friends', limit: 101 }).filter((p) => !p.mine)).toHaveLength(0);
    expect(store.repo.ownListIds()).toHaveLength(5);
    expect(store.repo.db.get<{ n: number }>('SELECT count(*) AS n FROM saves WHERE owner_id <> ?', [store.meId])?.n).toBe(0);
  });

  it('refuses to seed a non-benchmark owner or a previously populated store', () => {
    const other = DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'personal-owner', actor: 'not-benchmark' });
    stores.push(other);
    expect(() => seedMapWorkload(other, 'small')).toThrow(/non-benchmark/);
    const store = freshStore();
    store.createTag({ name: 'Existing' });
    expect(() => seedMapWorkload(store, 'small')).toThrow(/fresh empty/);
  });

  it('replays every fixed camera state in order and retains stable workload identifiers', async () => {
    expect(MAP_BENCHMARK_SEED).toBe(0x416);
    expect(workloadId('full')).toContain('10000-200-50000-500');
    const applied: number[] = [];
    const delays: number[] = [];
    await replayCameraTrace(CAMERA_TRACES.denseHighZoom, 1_000, (_state, index) => applied.push(index), async (ms) => { delays.push(ms); });
    expect(applied).toEqual([0, 1, 2, 3]);
    expect(delays).toEqual([1_000, 1_000, 1_000, 1_000]);
    expect(CAMERA_TRACES.denseHighZoom.at(-1)).toEqual(CAMERA_TRACES.denseHighZoom[0]);
  });
});
