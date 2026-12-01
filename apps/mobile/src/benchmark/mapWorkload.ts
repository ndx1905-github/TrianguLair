import type { DataStore } from '@triangulair/data';

export const MAP_BENCHMARK_SCHEMA = 'triangulair-native-map-benchmark-v2';
export const MAP_BENCHMARK_SEED = 0x416;
export const BENCHMARK_OWNER = 'benchmark:owner';

export type WorkloadSize = 'full' | 'small';
export interface WorkloadCounts {
  ownPlaces: number;
  followedPeople: number;
  cachedPlaces: number;
  lists: number;
}

export const WORKLOAD_COUNTS: Record<WorkloadSize, WorkloadCounts> = {
  full: { ownPlaces: 10_000, followedPeople: 200, cachedPlaces: 50_000, lists: 500 },
  small: { ownPlaces: 100, followedPeople: 0, cachedPlaces: 0, lists: 5 },
};

export interface CameraState {
  center: [number, number];
  zoom: number;
}

export const CAMERA_TRACES = {
  clustered: [
    { center: [2.35, 48.86], zoom: 11 },
    { center: [2.33, 48.85], zoom: 12 },
    { center: [2.37, 48.87], zoom: 12 },
    { center: [2.35, 48.86], zoom: 11 },
  ],
  denseHighZoom: [
    { center: [2.35, 48.86], zoom: 16 },
    { center: [2.351, 48.861], zoom: 17 },
    { center: [2.349, 48.859], zoom: 17 },
    { center: [2.35, 48.86], zoom: 16 },
  ],
} satisfies Record<string, CameraState[]>;

/** Small deterministic PRNG; no device state, clocks, or network involved. */
export function seededRandom(seed = MAP_BENCHMARK_SEED): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function workloadId(size: WorkloadSize): string {
  const c = WORKLOAD_COUNTS[size];
  return `${MAP_BENCHMARK_SCHEMA}-s${MAP_BENCHMARK_SEED.toString(16)}-${c.ownPlaces}-${c.followedPeople}-${c.cachedPlaces}-${c.lists}`;
}

export async function replayCameraTrace(
  trace: readonly CameraState[],
  transitionMs: number,
  apply: (state: CameraState, index: number) => void,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  for (let i = 0; i < trace.length; i++) {
    apply(trace[i]!, i);
    await wait(transitionMs);
  }
}

/**
 * Populate a fresh disposable DataStore through its normal own-document and
 * foreign-cache write paths. Every cached save has exactly one followed owner;
 * every manual-list member refers to an existing own save.
 */
export function seedMapWorkload(store: DataStore, size: WorkloadSize): WorkloadCounts {
  if (store.meId !== BENCHMARK_OWNER) throw new Error('benchmark refuses a non-benchmark data owner');
  if (store.repo.queryPlaces({ limit: 1 }).length || store.repo.tags().length || store.repo.ownListIds().length) {
    throw new Error('benchmark seeding requires a fresh empty in-memory store');
  }
  const counts = WORKLOAD_COUNTS[size];
  const random = seededRandom();
  const category = 'amenity=cafe';
  const ownTag = store.createTag({ name: 'Benchmark', color: '#2563EB', osmCategories: [category] });
  const ownIds: string[] = [];
  const now = 1_700_000_000_000;
  const batch = size === 'full' ? 250 : 100;
  for (let start = 0; start < counts.ownPlaces; start += batch) {
    store.change((tx) => {
      for (let i = start; i < Math.min(start + batch, counts.ownPlaces); i++) {
        const id = `osm:node/${i + 1}`;
        ownIds.push(id);
        // Interleave a genuinely dense central subset and a city-wide spread.
        const dense = i < Math.floor(counts.ownPlaces / 4);
        const lon = dense ? 2.35 + (random() - 0.5) * 0.002 : 2.25 + random() * 0.2;
        const lat = dense ? 48.86 + (random() - 0.5) * 0.002 : 48.80 + random() * 0.12;
        tx.putSave({
          place: { osm: { type: 'node', id: i + 1 }, name: `Synthetic own ${i}`, category, geometry: { type: 'Point', coordinates: [lon, lat] } },
          status: i % 3 === 0 ? 'favorite' : null,
          tagIds: i % 2 === 0 ? [ownTag] : [],
        });
      }
    }, 'synthetic map benchmark seed');
  }

  for (let i = 0; i < counts.followedPeople; i++) {
    store.repo.upsertPerson({ id: `benchmark:person:${String(i).padStart(3, '0')}`, displayName: `Synthetic person ${i}`, iFollow: true });
  }
  for (let start = 0; start < counts.cachedPlaces; start += 250) {
    store.repo.transaction(() => {
      for (let i = start; i < Math.min(start + 250, counts.cachedPlaces); i++) {
        const dense = i < Math.floor(counts.cachedPlaces / 4);
        const lon = dense ? 2.35 + (random() - 0.5) * 0.001 : 2.25 + random() * 0.2;
        const lat = dense ? 48.86 + (random() - 0.5) * 0.001 : 48.80 + random() * 0.12;
        const ownerId = `benchmark:person:${String(i % counts.followedPeople).padStart(3, '0')}`;
        store.repo.upsertForeignSave({
          id: `benchmark:save:${i}`,
          ownerId,
          place: {
            id: `osm:node/${100_001 + i}`,
            osmType: 'node',
            osmId: 100_001 + i,
            name: `Synthetic cached ${i}`,
            category,
            kind: 'place',
            edge: 'sharp',
            geometry: { type: 'Point', coordinates: [lon, lat] },
          },
          createdAt: now,
          updatedAt: now,
        });
      }
    });
  }
  const memberships: string[][] = Array.from({ length: counts.lists }, (_, list) =>
    Array.from({ length: Math.min(20, counts.ownPlaces) }, (_, n) => ownIds[(list * 37 + n * 13) % ownIds.length]!),
  );
  for (let start = 0; start < counts.lists; start += 100) {
    store.change((tx) => {
      for (let i = start; i < Math.min(start + 100, counts.lists); i++) {
        tx.createList({ name: `Synthetic list ${i}`, kind: 'manual', items: memberships[i] });
      }
    }, 'synthetic map benchmark lists');
  }

  const actualOwn = store.repo.queryPlaces({ source: 'mine', limit: counts.ownPlaces + 1 }).length;
  const actualFriends = store.repo.queryPlaces({ source: 'friends', limit: counts.cachedPlaces + counts.ownPlaces + 1 }).filter((p) => !p.mine).length;
  const actualPeople = Number(store.repo.db.get<{ n: number }>(
    `SELECT count(*) AS n FROM people WHERE i_follow = 1 AND is_me = 0`,
  )?.n ?? 0);
  if (actualOwn !== counts.ownPlaces || actualFriends !== counts.cachedPlaces || actualPeople !== counts.followedPeople ||
      store.repo.ownListIds().length !== counts.lists) {
    throw new Error(`benchmark workload validation failed (${actualOwn}/${actualFriends}/${actualPeople}/${store.repo.ownListIds().length})`);
  }
  const ownIdSet = new Set(ownIds);
  for (const listId of store.repo.ownListIds()) {
    const list = store.repo.getList(listId);
    if (!list || list.manualItems.length === 0 || list.manualItems.some((id) => !ownIdSet.has(id))) {
      throw new Error(`benchmark list has invalid memberships: ${listId}`);
    }
  }
  return counts;
}
