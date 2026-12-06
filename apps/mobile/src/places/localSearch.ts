/**
 * Fast local search (places around a spot, by name near the map): instant results from the base
 * map's tiles already on the device (baseFeatures.ts), completed in parallel by the network
 * (Overpass raced on two endpoints, Photon), merged without duplicates as they arrive, and kept
 * for the session per ~100 m cell. Pure, unit-tested; the screens pass the sources in.
 */
import { haversineM, latinForms } from '@triangulair/data';
import { categoryForTag, type BBox as OsmBBox, type SearchResult } from '@triangulair/osm';

import type { TileFeatureLike } from '../components/map/poiDuplicates';
import { byDistance, fromSearch, type Candidate, type CandidateSource } from './add';
import { basePoiCandidate, basePoiFromFeature, normalizeName, type BasePoi } from './basePoi';

export type { TileFeatureLike };

export interface LatLon {
  lat: number;
  lon: number;
}

/** A place of the base map and its distance (m) from where the search is. */
export interface NearPoi extends BasePoi {
  distance: number;
}

function poiKey(p: BasePoi): string {
  return p.ref ? `${p.ref.type}/${p.ref.id}` : `${normalizeName(p.name)}@${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
}

/** The named places of the tiles, each once (a place is in every tile around it), with their distance. */
function tilePois(features: readonly TileFeatureLike[], from: LatLon): NearPoi[] {
  const best = new Map<string, NearPoi>();
  for (const f of features) {
    const poi = basePoiFromFeature(f);
    if (!poi) continue;
    const distance = haversineM(from, poi);
    const k = poiKey(poi);
    const cur = best.get(k);
    if (!cur || distance < cur.distance) best.set(k, { ...poi, distance });
  }
  return [...best.values()].sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name));
}

/** The base map's places within `radiusM` of a point, nearest first. */
export function tilePoisNear(features: readonly TileFeatureLike[], at: LatLon, radiusM: number): NearPoi[] {
  return tilePois(features, at).filter((p) => p.distance <= radiusM);
}

/** Every word of the text is in the name (accents, case and punctuation aside). */
export function nameMatches(name: string, text: string): boolean {
  const words = normalizeName(text).split(' ').filter(Boolean);
  if (!words.length) return false;
  const n = normalizeName(name);
  return words.every((w) => n.includes(w));
}

/** The name, or one of its Latin forms (names of the tile, transliteration), matches. */
export function anyNameMatches(p: Pick<BasePoi, 'name' | 'names'>, text: string): boolean {
  return nameMatches(p.name, text) || latinForms(p.name, p.names).some((n) => nameMatches(n, text));
}

/** The base map's places whose name matches, nearest to `from` first (inside `bbox` [w, s, e, n] when given). */
export function tilePoisMatching(
  features: readonly TileFeatureLike[],
  text: string,
  from: LatLon,
  opts: { bbox?: readonly [number, number, number, number]; limit?: number } = {},
): NearPoi[] {
  const b = opts.bbox;
  return tilePois(features, from)
    .filter((p) => (!b || (p.lon >= b[0] && p.lat >= b[1] && p.lon <= b[2] && p.lat <= b[3])) && anyNameMatches(p, text))
    .slice(0, opts.limit ?? 20);
}

/** The add candidate of a place of the base map (its category told from its `key=value`). */
export function candidateOfPoi(p: BasePoi, distance: number | null): Candidate {
  const c = basePoiCandidate(p);
  const [k, v] = (p.osmCategory ?? '').split('=');
  return { ...c, distance, category: k && v ? categoryForTag(k, v) : null };
}

/** A Photon result that is a place (an OSM object with a category), as a candidate; null otherwise. */
export function candidateOfPhoton(r: SearchResult, i = 0): Candidate | null {
  if (r.kind !== 'poi' || !r.ref) return null;
  return fromSearch(r, i);
}

/** The richer source wins a merge: Overpass (tags, address), Photon (address), then the tiles. */
const RICHNESS: Record<CandidateSource, number> = { nearby: 4, search: 3, basemap: 2, local: 1, manual: 0 };

/** Names that contain one another (as poiDuplicates.ts). */
export function similarNames(a: string, b: string): boolean {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  if (Math.min(x.length, y.length) < 3) return x === y;
  return x === y || x.includes(y) || y.includes(x);
}

/** My name is like the candidate's, or like one of its Latin forms ("Mirmitzeli", "Μιρμιτζέλι"). */
export function similarAnyName(name: string, c: Pick<Candidate, 'name' | 'tags' | 'names'>): boolean {
  return similarNames(name, c.name) || latinForms(c.name, { ...(c.names ?? {}), ...(c.tags ?? {}) }).some((n) => similarNames(name, n));
}

/** Two candidates for the same place: the same OSM object, or (one without a reference) a similar name close by. */
export function samePlace(a: Candidate, b: Candidate, radiusM = 80): boolean {
  if (a.key === b.key) return true;
  if (a.placeId && a.placeId === b.placeId) return true;
  // A place on this device (mine, a friend's) is only ever the same as itself: its card opens from it.
  if (a.ref && b.ref) return false;
  if (a.source === 'local' || b.source === 'local' || a.source === 'manual' || b.source === 'manual') return false;
  return similarNames(a.name, b.name) && haversineM(a, b) <= radiusM;
}

function mergeTwo(a: Candidate, b: Candidate): Candidate {
  const [rich, poor] = RICHNESS[b.source] > RICHNESS[a.source] || (!a.ref && b.ref) ? [b, a] : [a, b];
  return {
    ...rich,
    distance: rich.distance ?? poor.distance,
    address: rich.address ?? poor.address,
    category: rich.category ?? poor.category,
    osmCategory: rich.osmCategory ?? poor.osmCategory,
    tags: rich.tags ?? poor.tags,
    ...((rich.names ?? poor.names) ? { names: rich.names ?? poor.names } : {}),
    alreadyMine: rich.alreadyMine || poor.alreadyMine,
    friendsCount: Math.max(rich.friendsCount, poor.friendsCount),
  };
}

/** Adds the new candidates to the list, merging the ones already there (richer source kept), nearest first. */
export function mergeCandidates(current: readonly Candidate[], incoming: readonly Candidate[]): Candidate[] {
  const out = [...current];
  for (const c of incoming) {
    const i = out.findIndex((x) => samePlace(x, c));
    if (i >= 0) out[i] = mergeTwo(out[i]!, c);
    else out.push(c);
  }
  return out.sort(byDistance);
}

/** The ~`cellM` cell of a point (and the search radius): the session cache's key. */
export function cellKey(at: LatLon, radiusM: number, cellM = 100): string {
  const dLat = cellM / 111_320;
  const dLon = cellM / (111_320 * Math.max(0.2, Math.cos((at.lat * Math.PI) / 180)));
  return `${Math.round(radiusM)}@${Math.floor(at.lat / dLat)}:${Math.floor(at.lon / dLon)}`;
}

/** A small in-memory cache for the session: newest kept, oldest dropped past `max`, entries expire. */
export class SessionCache<T> {
  private readonly map = new Map<string, { value: T; at: number }>();
  constructor(
    private readonly max = 60,
    private readonly ttlMs = 30 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}
  get(key: string): T | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (this.now() - e.at > this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    // Most recently used last.
    this.map.delete(key);
    this.map.set(key, e);
    return e.value;
  }
  set(key: string, value: T): void {
    this.map.delete(key);
    this.map.set(key, { value, at: this.now() });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
  clear(): void {
    this.map.clear();
  }
}

/** The network's places around a point, per cell, for the session. */
export const nearbyCache = new SessionCache<Candidate[]>();

export interface NearbySources {
  /** The base map's places loaded now (instant). */
  tiles?: () => Promise<readonly TileFeatureLike[]>;
  /** Network sources, started at once, in parallel. */
  network: readonly ((signal: AbortSignal) => Promise<Candidate[]>)[];
}

export interface NearbyState {
  /** Everything found so far, merged, nearest first. */
  list: Candidate[];
  /** Network sources still running. */
  pending: number;
  /** Network sources that failed. */
  failed: number;
  /** The first network error (shown only when nothing at all was found). */
  error: unknown;
  /** Served from the session cache (no network). */
  cached: boolean;
}

/**
 * Runs the instant source and the network ones at once: `onUpdate` gets the merged list once the
 * instant one is in, then after each network answer (none waits for another); the last call has
 * `pending: 0`. Returns what the network found (merged), and how many network sources failed.
 */
async function gather(
  instant: () => Promise<Candidate[]>,
  network: NearbySources['network'],
  onUpdate: (s: NearbyState) => void,
  signal: AbortSignal | undefined,
  start: Candidate[] = [],
  cached = false,
): Promise<{ network: Candidate[]; failed: number }> {
  const state: NearbyState = { list: [...start], pending: network.length, failed: 0, error: undefined, cached };
  let instantIn = false;
  const emit = () => {
    if (instantIn && !signal?.aborted) onUpdate({ ...state, list: [...state.list] });
  };
  const ctrl = new AbortController();
  if (signal?.aborted) ctrl.abort();
  signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
  let found: Candidate[] = [];
  const runs = network.map((run) =>
    Promise.resolve()
      .then(() => run(ctrl.signal))
      .then(
        (list) => {
          found = mergeCandidates(found, list);
          state.list = mergeCandidates(state.list, list);
        },
        (e: unknown) => {
          state.failed++;
          state.error ??= e;
        },
      )
      .finally(() => {
        state.pending--;
        emit();
      }),
  );
  const first = await instant().catch(() => [] as Candidate[]);
  state.list = mergeCandidates(state.list, first);
  instantIn = true;
  emit();
  await Promise.all(runs);
  return { network: found, failed: state.failed };
}

/**
 * The places around a point: the tiles' at once, then each network source's as it answers (none
 * waits for another). `onUpdate` gets the whole list each time; the last call has `pending: 0`.
 * A cell searched earlier in the session is served from `cache` without the network.
 */
export async function searchNearby(
  at: LatLon,
  radiusM: number,
  sources: NearbySources,
  onUpdate: (s: NearbyState) => void,
  opts: { signal?: AbortSignal; cache?: SessionCache<Candidate[]> } = {},
): Promise<void> {
  const { signal, cache } = opts;
  const key = cellKey(at, radiusM);
  const hit = cache?.get(key);
  const tiles = async () =>
    sources.tiles ? tilePoisNear(await sources.tiles(), at, radiusM).map((p) => candidateOfPoi(p, p.distance)) : [];
  const r = await gather(tiles, hit ? [] : sources.network, onUpdate, signal, hit ?? [], !!hit);
  if (!hit && cache && !signal?.aborted && r.failed < sources.network.length) cache.set(key, r.network);
}

/**
 * Places by name around the visible area: the tiles' matching names at once (inside `bbox`
 * [w, s, e, n], nearest to `from` first), then each network source's as it answers.
 */
export async function searchAroundByName(
  text: string,
  from: LatLon,
  bbox: readonly [number, number, number, number] | null,
  sources: NearbySources,
  onUpdate: (s: NearbyState) => void,
  opts: { signal?: AbortSignal; limit?: number } = {},
): Promise<void> {
  const tiles = async () =>
    sources.tiles
      ? tilePoisMatching(await sources.tiles(), text, from, { ...(bbox ? { bbox } : {}), limit: opts.limit ?? 15 }).map((p) => candidateOfPoi(p, p.distance))
      : [];
  await gather(tiles, sources.network, onUpdate, opts.signal);
}

/** A bbox (osm package's shape) of `m` metres around a point. */
export function bboxAround(at: LatLon, m: number): OsmBBox {
  const dLat = m / 111_320;
  const dLon = m / (111_320 * Math.max(0.2, Math.cos((at.lat * Math.PI) / 180)));
  return { south: at.lat - dLat, west: at.lon - dLon, north: at.lat + dLat, east: at.lon + dLon };
}

/** "Link to this OpenStreetMap place": within this of my place, with a similar name. */
export const LINK_RADIUS_M = 40;

/**
 * The OpenStreetMap place my unlinked place most likely is: the nearest candidate with an OSM
 * reference and a similar name within LINK_RADIUS_M (null when none, or when it is already mine).
 */
export function linkTarget(place: { id: string; name: string; lat: number; lon: number }, list: readonly Candidate[], radiusM = LINK_RADIUS_M): Candidate | null {
  let best: Candidate | null = null;
  let bestD = Infinity;
  for (const c of list) {
    if (!c.ref || c.placeId === place.id || c.alreadyMine || !similarAnyName(place.name, c)) continue;
    const d = haversineM(place, c);
    if (d <= radiusM && d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best ? { ...best, distance: bestD } : null;
}
