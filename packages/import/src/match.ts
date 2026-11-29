// SPDX-License-Identifier: MPL-2.0
/**
 * Matching imported places to OpenStreetMap (spec "Importing your places"):
 * by name and position, or by name (and address) alone when the source has
 * no coordinates. Confident matches are automatic, doubtful ones are offered
 * for a choice, and with no match the place becomes a manual point.
 *
 * Network use is kept low and fast: places are grouped into tiles of about
 * 1 km; each tile asks for the named POIs of a small bbox around its places
 * only (their extent widened by the search radius), and up to 40 such bboxes
 * go in one Overpass query. Two queries run at a time, on two different
 * servers; a server that fails is skipped at once, a failed batch is tried
 * again (split) at the end, then its places become manual points to check.
 * Text searches (places without coordinates) run two at a time. The lookup
 * is an interface: the app adapts its OSM client (`osmLookupFromClient`),
 * tests use fixtures.
 */
import { haversineM, nameSimilarity, normalizeText, type LatLon, type OsmType } from '@triangulair/data';

import type { ClosureSignalLike, ImportedPlace } from './model.ts';
import { sameAddressLine } from './util.ts';

export interface OsmCandidate {
  ref: { type: OsmType; id: number };
  name: string;
  lat: number;
  lon: number;
  /** `key=value`. */
  category: string | null;
  address?: string;
  /** Raw OSM tags (cached on the place card when saved). */
  tags?: Record<string, string>;
}

export interface SearchHit {
  /** null for an address, a street or a locality (not a place card). */
  ref: { type: OsmType; id: number } | null;
  name: string;
  lat: number;
  lon: number;
  category: string | null;
  address?: string;
  kind: 'poi' | 'address' | 'street' | 'locality' | 'region' | 'other';
}

export interface BBoxLike {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface BBoxesAnswer {
  candidates: OsmCandidate[];
  /** The answer hit its element cap: some candidates may be missing. */
  truncated: boolean;
}

export interface OsmLookup {
  /** Named POIs in a bbox (at most about 1.5 km across). */
  inBBox(bbox: BBoxLike, signal?: AbortSignal): Promise<OsmCandidate[]>;
  /**
   * Named POIs in several such bboxes, in one request. `lane` (0, 1…) tells
   * parallel callers apart so they start on different servers. Optional:
   * without it, each bbox is one `inBBox` call.
   */
  inBBoxes?(bboxes: BBoxLike[], opts: { signal?: AbortSignal; lane?: number }): Promise<BBoxesAnswer>;
  /** Text search, for places without coordinates. Optional (offline: those places stay unlocated). */
  search?(query: string, opts: { near?: LatLon; signal?: AbortSignal }): Promise<SearchHit[]>;
}

export interface ScoredCandidate extends OsmCandidate {
  /** "Maybe closed" signals of this OSM object (lifecycle tags…), set by `buildPlan`. */
  closure?: ClosureSignalLike[];
  similarity: number;
  /** Meters from the imported point; null when the import had no coordinates. */
  distanceM: number | null;
  score: number;
}

export type MatchOutcome =
  /** The source named the OSM object (TrianguLair export, `@id` in GeoJSON). */
  | { kind: 'source'; candidates: ScoredCandidate[] }
  /** One clear OSM match. */
  | { kind: 'matched'; best: ScoredCandidate; candidates: ScoredCandidate[] }
  /** Several possible matches, or one doubtful: the user chooses. */
  | { kind: 'ambiguous'; candidates: ScoredCandidate[]; geocoded?: LatLon }
  /** No OSM match: becomes a manual point at the imported (or geocoded) position. */
  | { kind: 'manual'; candidates: ScoredCandidate[]; geocoded?: LatLon; lookupFailed?: boolean }
  /** No coordinates and nothing found: cannot be placed without the user. */
  | { kind: 'unlocated'; candidates: ScoredCandidate[]; lookupFailed?: boolean };

export interface MatchOptions {
  signal?: AbortSignal;
  /** Places looked up so far, out of the places to look up (those with coordinates or a name to search). */
  onProgress?: (done: number, total: number) => void;
  /** Tile size in degrees (default 0.01, about 1.1 km north–south). */
  tileDeg?: number;
  /** Search radius around an imported point, meters (default 250). */
  radiusM?: number;
  /** Requests in flight at a time, bbox queries and text searches each (default 2). */
  concurrency?: number;
  /** Most bboxes in one request (default 40). */
  maxBBoxesPerRequest?: number;
  /** Most total bbox area in one request, km² (default 12). */
  maxAreaPerRequestKm2?: number;
}

/** Defaults of the batching, exported for the tests and the README. */
export const FETCH_RULES = {
  concurrency: 2,
  maxBBoxesPerRequest: 40,
  maxAreaPerRequestKm2: 12,
} as const;

/** Thresholds, exported for the tests and the README. */
export const MATCH_RULES = {
  /** Beyond this, a candidate is not considered. */
  maxDistanceM: 250,
  /** Automatic match: name similarity and distance. */
  confidentSimilarity: 0.8,
  confidentDistanceM: 80,
  /** …and the runner-up must be clearly worse. */
  confidentMargin: 0.2,
  /** Very close (same building) with a fairly similar name is also automatic. */
  closeDistanceM: 25,
  closeSimilarity: 0.6,
  /** Below this similarity a candidate is not offered at all. */
  minSimilarity: 0.45,
  maxOffered: 4,
} as const;

function addressBonus(p: ImportedPlace, c: Pick<OsmCandidate, 'address'>): number {
  if (!p.address || !c.address) return 0;
  const a = normalizeText(p.address);
  const b = normalizeText(c.address);
  // The candidate's "12 rue de bretagne" inside the imported address, or the reverse.
  const first = b.split(/\s*,\s*/)[0] ?? '';
  return first.length >= 6 && (a.includes(first) || b.includes(normalizeText(p.address.split(',')[0] ?? ''))) ? 0.15 : 0;
}

/**
 * How alike a place whose only name is its address is to a candidate: the same address line
 * (street and number) counts as a confident name match, anything else not at all. Comparing the
 * address with the POI's name would never match.
 */
export const ADDRESS_ONLY_SIMILARITY = 0.85;

export function scoreCandidate(p: ImportedPlace, c: OsmCandidate): ScoredCandidate {
  const similarity = p.nameFromAddress
    ? sameAddressLine(p.address ?? p.name, c.address) && !sameAddressLine(c.name, c.address)
      ? ADDRESS_ONLY_SIMILARITY
      : 0
    : Math.min(1, nameSimilarity(p.name, c.name) + addressBonus(p, c));
  const distanceM = p.lat !== undefined && p.lon !== undefined ? haversineM({ lat: p.lat, lon: p.lon }, c) : null;
  // Distance costs up to 0.3 at the edge of the search radius.
  const score = similarity - (distanceM === null ? 0 : (0.3 * Math.min(distanceM, MATCH_RULES.maxDistanceM)) / MATCH_RULES.maxDistanceM);
  return { ...c, similarity, distanceM, score };
}

const byScore = (a: ScoredCandidate, b: ScoredCandidate) =>
  b.score - a.score || (a.distanceM ?? 0) - (b.distanceM ?? 0) || (a.ref.type + a.ref.id < b.ref.type + b.ref.id ? -1 : 1);

/** Classifies one place with coordinates against the POIs around it (pure). */
export function classify(p: ImportedPlace, pois: readonly OsmCandidate[], radiusM: number = MATCH_RULES.maxDistanceM): MatchOutcome {
  const scored = pois
    .map((c) => scoreCandidate(p, c))
    .filter((c) => c.distanceM !== null && c.distanceM <= radiusM)
    .sort(byScore);
  const offered = scored.filter((c) => c.similarity >= MATCH_RULES.minSimilarity).slice(0, MATCH_RULES.maxOffered);
  const best = offered[0];
  if (!best) return { kind: 'manual', candidates: scored.slice(0, MATCH_RULES.maxOffered) };
  const second = offered[1];
  const d = best.distanceM ?? Infinity;
  const clear = !second || best.similarity - second.similarity >= MATCH_RULES.confidentMargin;
  if (clear && best.similarity >= MATCH_RULES.confidentSimilarity && d <= MATCH_RULES.confidentDistanceM) {
    return { kind: 'matched', best, candidates: offered };
  }
  if (clear && best.similarity >= MATCH_RULES.closeSimilarity && d <= MATCH_RULES.closeDistanceM) {
    return { kind: 'matched', best, candidates: offered };
  }
  return { kind: 'ambiguous', candidates: offered };
}

/** Places without coordinates: search by name (and address); never automatic. */
export function classifySearch(p: ImportedPlace, hits: readonly SearchHit[]): MatchOutcome {
  const pois = hits.filter((h): h is SearchHit & { ref: NonNullable<SearchHit['ref']> } => h.kind === 'poi' && h.ref !== null);
  const scored = pois
    .map((h) => scoreCandidate(p, { ref: h.ref, name: h.name, lat: h.lat, lon: h.lon, category: h.category, ...(h.address && { address: h.address }) }))
    .filter((c) => c.similarity >= MATCH_RULES.minSimilarity)
    .sort(byScore)
    .slice(0, MATCH_RULES.maxOffered);
  const place = hits.find((h) => h.kind !== 'poi') ?? hits[0];
  const geocoded = place ? { lat: place.lat, lon: place.lon } : undefined;
  if (scored.length > 0) return { kind: 'ambiguous', candidates: scored, ...(geocoded && { geocoded }) };
  if (geocoded) return { kind: 'manual', candidates: [], geocoded };
  return { kind: 'unlocated', candidates: [] };
}

export function tileKey(lat: number, lon: number, deg: number): string {
  return `${Math.floor(lat / deg)}:${Math.floor(lon / deg)}`;
}

/** The bbox of a tile, widened by the search radius so places near its edge see their neighbors. */
export function tileBBox(key: string, deg: number, marginM: number): BBoxLike {
  const [y, x] = key.split(':').map(Number) as [number, number];
  const south = y * deg;
  const west = x * deg;
  const mLat = marginM / 111_320;
  const mLon = marginM / (111_320 * Math.max(0.2, Math.cos(((south + deg / 2) * Math.PI) / 180)));
  return {
    south: Math.max(-90, south - mLat),
    north: Math.min(90, south + deg + mLat),
    west: Math.max(-180, west - mLon),
    east: Math.min(180, west + deg + mLon),
  };
}

function aborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  // Hermes has no DOMException.
  const e = new Error('Import cancelled');
  e.name = 'AbortError';
  throw e;
}

/** Smallest bbox holding every place, widened by `marginM` (meters) on each side. */
export function placesBBox(ps: readonly { lat?: number; lon?: number }[], marginM: number): BBoxLike {
  let south = 90;
  let north = -90;
  let west = 180;
  let east = -180;
  for (const p of ps) {
    if (p.lat === undefined || p.lon === undefined) continue;
    south = Math.min(south, p.lat);
    north = Math.max(north, p.lat);
    west = Math.min(west, p.lon);
    east = Math.max(east, p.lon);
  }
  const mLat = marginM / 111_320;
  // The widest longitude margin of the box (at its latitude farthest from the equator).
  const maxAbsLat = Math.min(89, Math.max(Math.abs(south), Math.abs(north)) + mLat);
  const mLon = marginM / (111_320 * Math.max(0.2, Math.cos((maxAbsLat * Math.PI) / 180)));
  return {
    south: Math.max(-90, south - mLat),
    north: Math.min(90, north + mLat),
    west: Math.max(-180, west - mLon),
    east: Math.min(180, east + mLon),
  };
}

/** Approximate area of a bbox, km². */
export function bboxAreaKm2(b: BBoxLike): number {
  const mid = ((b.south + b.north) / 2) * (Math.PI / 180);
  return (b.north - b.south) * 111.32 * Math.abs(b.east - b.west) * 111.32 * Math.cos(mid);
}

const inBox = (b: BBoxLike, c: { lat: number; lon: number }) => c.lat >= b.south && c.lat <= b.north && c.lon >= b.west && c.lon <= b.east;

/** One bbox of a request and the places it serves. */
interface Area {
  bbox: BBoxLike;
  places: ImportedPlace[];
}

/**
 * The bboxes of a tile's places: one around all of them, or one per place
 * when they are far apart in the tile (so a tile with two distant places does
 * not fetch the whole tile).
 */
function tileAreas(ps: ImportedPlace[], radius: number): Area[] {
  const all = placesBBox(ps, radius);
  if (ps.length === 1) return [{ bbox: all, places: ps }];
  const single = (2 * radius) / 1000;
  if (bboxAreaKm2(all) <= 1.5 * ps.length * single * single) return [{ bbox: all, places: ps }];
  return ps.map((p) => ({ bbox: placesBBox([p], radius), places: [p] }));
}

/** Under the osm client's cap on one bulk query (0.006 deg²; it matters near the poles). */
const MAX_REQUEST_DEG2 = 0.005;

/** Packs areas, in spatial order, into requests under the bbox count and area caps. */
function packRequests(areas: Area[], maxBoxes: number, maxKm2: number): Area[][] {
  // Coarse cells of 0.25° first, so a request covers one region rather than a stripe of the world.
  const cell = (a: Area) => [Math.floor(a.bbox.south / 0.25), Math.floor(a.bbox.west / 0.25), a.bbox.south, a.bbox.west] as const;
  const sorted = [...areas].sort((a, b) => {
    const x = cell(a);
    const y = cell(b);
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3];
  });
  const out: Area[][] = [];
  let cur: Area[] = [];
  let km2 = 0;
  let deg2 = 0;
  for (const a of sorted) {
    const k = bboxAreaKm2(a.bbox);
    const d = (a.bbox.north - a.bbox.south) * (a.bbox.east - a.bbox.west);
    if (cur.length > 0 && (cur.length >= maxBoxes || km2 + k > maxKm2 || deg2 + d > MAX_REQUEST_DEG2)) {
      out.push(cur);
      cur = [];
      km2 = 0;
      deg2 = 0;
    }
    cur.push(a);
    km2 += k;
    deg2 += d;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

function halves<T>(xs: T[]): T[][] {
  const mid = Math.ceil(xs.length / 2);
  return [xs.slice(0, mid), xs.slice(mid)];
}

/** Runs `work` over a queue with `n` workers (worker index = lane); the queue may grow while running. */
async function runQueue<T>(queue: T[], n: number, work: (item: T, lane: number) => Promise<void>): Promise<void> {
  const worker = async (lane: number) => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item, lane);
  };
  await Promise.all(Array.from({ length: Math.max(1, n) }, (_, i) => worker(i)));
}

/**
 * Matches every place. Returns outcomes keyed by place key. Places the
 * source already ties to OSM, and zones, are not looked up.
 */
export async function matchPlaces(places: readonly ImportedPlace[], lookup: OsmLookup | null, opts: MatchOptions = {}): Promise<Map<string, MatchOutcome>> {
  const out = new Map<string, MatchOutcome>();
  const deg = opts.tileDeg ?? 0.01;
  const radius = opts.radiusM ?? MATCH_RULES.maxDistanceM;
  const concurrency = Math.max(1, opts.concurrency ?? FETCH_RULES.concurrency);
  const tiles = new Map<string, ImportedPlace[]>();
  const toSearch: ImportedPlace[] = [];
  for (const p of places) {
    if (p.ids.osm || p.ids.placeId) {
      out.set(p.key, { kind: 'source', candidates: [] });
    } else if (p.shape) {
      out.set(p.key, { kind: 'manual', candidates: [] });
    } else if (p.lat !== undefined && p.lon !== undefined) {
      const k = tileKey(p.lat, p.lon, deg);
      (tiles.get(k) ?? tiles.set(k, []).get(k)!).push(p);
    } else {
      toSearch.push(p);
    }
  }
  let located = 0;
  for (const ps of tiles.values()) located += ps.length;
  const total = located + toSearch.length;
  let done = 0;
  const progress = (n: number) => {
    done += n;
    opts.onProgress?.(done, total);
  };
  opts.onProgress?.(0, total);
  aborted(opts.signal);

  const fetchAreas = async (areas: Area[], lane: number): Promise<BBoxesAnswer> => {
    const boxes = areas.map((a) => a.bbox);
    const signal = opts.signal;
    if (lookup!.inBBoxes) return lookup!.inBBoxes(boxes, { lane, ...(signal && { signal }) });
    const candidates: OsmCandidate[] = [];
    for (const b of boxes) candidates.push(...(await lookup!.inBBox(b, signal)));
    return { candidates, truncated: false };
  };
  const settle = (areas: Area[], candidates: OsmCandidate[] | null) => {
    let n = 0;
    for (const a of areas) {
      for (const p of a.places) {
        if (!candidates) {
          out.set(p.key, { kind: 'manual', candidates: [], lookupFailed: true });
        } else {
          // Only the candidates in the place's own bbox: the request also holds other regions.
          const b = a.places.length === 1 ? a.bbox : placesBBox([p], radius);
          out.set(p.key, classify(p, candidates.filter((c) => inBox(b, c)), radius));
        }
        n++;
      }
    }
    progress(n);
  };

  const bboxPhase = async () => {
    const areas: Area[] = [];
    for (const ps of tiles.values()) areas.push(...tileAreas(ps, radius));
    if (!lookup) {
      settle(areas, null);
      return;
    }
    const failed: Area[][] = [];
    const attempt = (retry: boolean) => async (req: Area[], lane: number) => {
      aborted(opts.signal);
      let answer: BBoxesAnswer;
      try {
        answer = await fetchAreas(req, lane);
      } catch {
        aborted(opts.signal);
        if (retry) settle(req, null);
        // Tried again at the end, in halves (a smaller query is likelier to pass a busy server).
        else failed.push(...(req.length > 1 ? halves(req) : [req]));
        return;
      }
      if (answer.truncated && req.length > 1) {
        // Too many POIs for one answer: ask again in two halves.
        queue.unshift(...halves(req));
        return;
      }
      settle(req, answer.candidates);
    };
    const queue = packRequests(areas, opts.maxBBoxesPerRequest ?? FETCH_RULES.maxBBoxesPerRequest, opts.maxAreaPerRequestKm2 ?? FETCH_RULES.maxAreaPerRequestKm2);
    await runQueue(queue, concurrency, attempt(false));
    queue.push(...failed);
    await runQueue(queue, concurrency, attempt(true));
  };

  const searchPhase = async () => {
    const searchOpts = opts.signal ? { signal: opts.signal } : {};
    await runQueue([...toSearch], concurrency, async (p) => {
      aborted(opts.signal);
      if (!lookup?.search) {
        out.set(p.key, { kind: 'unlocated', candidates: [], lookupFailed: !lookup });
      } else {
        try {
          const q = p.address && !p.nameFromAddress ? `${p.name}, ${p.address}` : (p.address ?? p.name);
          let hits = await lookup.search(q, searchOpts);
          if (hits.length === 0 && p.address && q !== p.address) hits = await lookup.search(p.address, searchOpts);
          out.set(p.key, classifySearch(p, hits));
        } catch {
          aborted(opts.signal);
          out.set(p.key, { kind: 'unlocated', candidates: [], lookupFailed: true });
        }
      }
      progress(1);
    });
  };

  // Overpass and Photon are different services: both phases run side by side.
  await Promise.all([bboxPhase(), searchPhase()]);
  aborted(opts.signal);
  // Same order as the input, whatever order the answers came in.
  return new Map(places.filter((p) => out.has(p.key)).map((p) => [p.key, out.get(p.key)!]));
}

// ------------------------------------------------------------------ adapter for @triangulair/osm

/** The parts of `@triangulair/osm`'s client the import uses (structural, so this package does not depend on it). */
/** A place as `@triangulair/osm` returns it (the fields the import reads). */
export interface OsmPlaceLike {
  ref: { type: OsmType; id: number };
  name?: string;
  location: LatLon | null;
  primaryTag?: { key: string; value: string };
  address: { formatted?: string };
  tags: Record<string, string>;
}

export interface OsmClientLike {
  overpass: {
    /** Bulk query, fail-fast across servers (osm ≥ the import speed-up). Optional for older clients and tests. */
    inBBoxes?(
      bboxes: BBoxLike[],
      opts?: { signal?: AbortSignal; lane?: number; limit?: number; timeoutMs?: number },
    ): Promise<{ places: OsmPlaceLike[]; truncated: boolean }>;
    inBBox(bbox: BBoxLike, opts?: { signal?: AbortSignal; limit?: number }): Promise<OsmPlaceLike[]>;
  };
  search?: {
    search(
      q: string,
      opts?: { signal?: AbortSignal; mode?: 'autocomplete' | 'submit'; near?: LatLon; limit?: number },
    ): Promise<
      {
        ref?: { type: OsmType; id: number };
        name: string;
        label: string;
        location: LatLon;
        kind: SearchHit['kind'];
        osmKey?: string;
        osmValue?: string;
      }[]
    >;
  };
}

/** Per-request timeout of the import's bulk queries (the Overpass query itself has `[timeout:25]`). */
export const IMPORT_QUERY_TIMEOUT_MS = 30_000;

const toCandidates = (r: OsmPlaceLike[]): OsmCandidate[] =>
  r
    .filter((p) => p.location && p.name)
    .map((p) => ({
      ref: p.ref,
      name: p.name!,
      lat: p.location!.lat,
      lon: p.location!.lon,
      category: p.primaryTag ? `${p.primaryTag.key}=${p.primaryTag.value}` : null,
      ...(p.address.formatted && { address: p.address.formatted }),
      tags: p.tags,
    }));

export function osmLookupFromClient(client: OsmClientLike): OsmLookup {
  const search = client.search;
  const overpass = client.overpass;
  return {
    async inBBox(bbox, signal) {
      return toCandidates(await overpass.inBBox(bbox, { limit: 500, ...(signal && { signal }) }));
    },
    ...(overpass.inBBoxes && {
      async inBBoxes(bboxes: BBoxLike[], o: { signal?: AbortSignal; lane?: number }) {
        const r = await overpass.inBBoxes!(bboxes, { timeoutMs: IMPORT_QUERY_TIMEOUT_MS, ...(o.lane !== undefined && { lane: o.lane }), ...(o.signal && { signal: o.signal }) });
        return { candidates: toCandidates(r.places), truncated: r.truncated };
      },
    }),
    ...(search && {
      async search(q: string, o: { near?: LatLon; signal?: AbortSignal }) {
        // Photon only ("autocomplete" mode): Nominatim's policy discourages bulk geocoding.
        const r = await search.search(q, { mode: 'autocomplete', limit: 8, ...(o.near && { near: o.near }), ...(o.signal && { signal: o.signal }) });
        return r.map((h) => ({
          ref: h.ref ?? null,
          name: h.name,
          lat: h.location.lat,
          lon: h.location.lon,
          category: h.osmKey && h.osmValue ? `${h.osmKey}=${h.osmValue}` : null,
          ...(h.label && { address: h.label }),
          kind: h.kind,
        }));
      },
    }),
  };
}
