/**
 * Overpass API client: places around a point or in a bbox (sorted by
 * distance, for the add screen), one element by type/id (place card), and
 * batches of elements (monthly refresh and closed-place check).
 *
 * Usage policy (overpass-api.de): few, small queries; about 2 concurrent
 * slots per IP; 429/504 mean "slow down". We keep one query in flight per
 * endpoint, cache results, fail over to the next configured endpoint, and
 * batch identifiers for refreshes.
 *
 * Bulk work (import matching) uses `inBBoxes`: many small bboxes in one
 * query, no retry on the same endpoint (an overloaded server is skipped at
 * once and set aside for a while), and a `lane` so two callers start on two
 * different endpoints.
 */
import { categorize } from './categories.ts';
import { BadResponseError, HttpError, InvalidArgumentError, NetworkError, RateLimitedError, TimeoutError, isAbortError } from './errors.ts';
import { assertBBox, assertLatLon, bboxCenter, distanceMeters, fmtCoord } from './geo.ts';
import type { HttpClient } from './http/client.ts';
import { type PlaceInfo, normalizeElement } from './normalize.ts';
import type { BBox, LatLon, OsmElement, OsmRef, RequestOptions } from './types.ts';
import { refKey } from './types.ts';
import { raceFirst } from './http/race.ts';

export interface OverpassResponse {
  version?: number;
  generator?: string;
  osm3s?: { timestamp_osm_base?: string; copyright?: string };
  elements: OsmElement[];
  remark?: string;
}

export interface NearbyPlace extends PlaceInfo {
  /** Meters from the search center. */
  distance: number;
}

export interface NearbyOptions extends RequestOptions {
  /** Meters, default 150, at most 1000. */
  radius?: number;
  /** Maximum places returned (nearest first). Default 50. */
  limit?: number;
}

export interface BBoxOptions extends RequestOptions {
  /** Distances are measured from here; default: the bbox center. */
  center?: LatLon;
  limit?: number;
}

export interface BBoxesOptions extends RequestOptions {
  /** Which endpoint to start with (`lane % endpoints`), so parallel callers use different servers. Default 0. */
  lane?: number;
  /** Per-attempt timeout, ms. Default 30 s; the query's own server timeout is a little shorter. */
  timeoutMs?: number;
  /** Element cap of the answer. Default 5000. */
  limit?: number;
  /** Cache lifetime; default 0 (bulk answers are large and not asked again). */
  ttlMs?: number;
}

export interface BBoxesResult {
  /** Named places in any of the bboxes (each once), in no particular order. */
  places: PlaceInfo[];
  /** The answer hit the element cap: some places may be missing (split the bboxes and ask again). */
  truncated: boolean;
}

export interface ElementsResult {
  /** Elements Overpass returned, by `type/id`. */
  found: Map<string, OsmElement>;
  /** Requested elements Overpass did not return (deleted, or never existed). */
  missing: OsmRef[];
  /** Data timestamp of the answering server (`osm3s.timestamp_osm_base`). */
  dataTimestamp?: string;
}

export interface OverpassClientOptions {
  http: HttpClient;
  /** Interpreter URLs in order of preference. */
  endpoints: string[];
  /** Server-side timeout of a query, seconds. Default 25. */
  queryTimeoutSec?: number;
  /** Cache lifetime of nearby/bbox results. Default 24 h. */
  nearbyTtlMs?: number;
  /** Cache lifetime of element lookups. Default 24 h (refreshes use `cache: 'reload'`). */
  elementTtlMs?: number;
}

/** Keys that make an element a candidate place (with a name). */
export const POI_KEYS = ['amenity', 'shop', 'tourism', 'leisure', 'historic', 'craft', 'office', 'natural'];
const MAX_RADIUS = 1000;
/** Rough cap on bbox queries (≈ 2 km × 2 km at mid latitudes). */
const MAX_BBOX_DEG2 = 0.0006;
/** Hard cap on elements per answer, as a safety net for dense areas. */
const MAX_OUT = 500;
export const ELEMENT_BATCH_SIZE = 100;
/** `inBBoxes`: most bboxes in one query, their total area (deg², ≈ 40 km² at mid latitudes), default element cap. */
export const MAX_BBOXES_PER_QUERY = 50;
const MAX_MULTI_BBOX_DEG2 = 0.006;
export const MULTI_BBOX_DEFAULT_LIMIT = 5000;
/** An endpoint that failed a bulk query is tried last for this long (doubling per failure, capped). */
const COOLDOWN_MS = 30_000;
const MAX_COOLDOWN_MS = 5 * 60_000;

/** Overpass "remark" values that mean the answer is incomplete. */
function checkRemark(data: unknown): void {
  const r = data as Partial<OverpassResponse> | null;
  if (!r || !Array.isArray(r.elements)) throw new BadResponseError('Overpass answer without elements');
  if (r.remark && /runtime error|timed out|out of memory/i.test(r.remark)) {
    throw new OverpassRuntimeError(r.remark);
  }
}

export class OverpassRuntimeError extends BadResponseError {
  constructor(readonly remark: string) {
    super(`Overpass runtime error: ${remark}`);
    this.name = 'OverpassRuntimeError';
  }
}

function failoverable(e: unknown): boolean {
  if (e instanceof RateLimitedError || e instanceof NetworkError || e instanceof TimeoutError) return true;
  if (e instanceof OverpassRuntimeError) return true;
  return e instanceof HttpError && e.status >= 500;
}

export function buildAroundQuery(center: LatLon, radius: number, timeoutSec = 25): string {
  assertLatLon(center);
  const r = Math.round(radius);
  const keys = POI_KEYS.join('|');
  return [
    `[out:json][timeout:${timeoutSec}];`,
    `nwr(around:${r},${fmtCoord(center.lat)},${fmtCoord(center.lon)})[name][~"^(${keys})$"~"."];`,
    `out tags center qt ${MAX_OUT};`,
  ].join('\n');
}

export function buildBBoxQuery(b: BBox, timeoutSec = 25): string {
  assertBBox(b);
  const keys = POI_KEYS.join('|');
  const bb = [b.south, b.west, b.north, b.east].map((n) => fmtCoord(n)).join(',');
  return [`[out:json][timeout:${timeoutSec}];`, `nwr(${bb})[name][~"^(${keys})$"~"."];`, `out tags center qt ${MAX_OUT};`].join('\n');
}

/** Keys of the bulk query (matching my places): the kinds of places people save, no `natural`. */
export const BULK_POI_KEYS = ['amenity', 'shop', 'tourism', 'leisure', 'historic', 'craft', 'office'];

/**
 * Several bboxes in one query (matching my places): their named elements once, then only those
 * with one of `BULK_POI_KEYS` (one clause per key: cheaper for the server than a regular
 * expression on every key), `out center tags`, at most `limit` elements.
 */
export function buildBBoxesQuery(boxes: BBox[], timeoutSec = 25, limit = MULTI_BBOX_DEFAULT_LIMIT): string {
  if (boxes.length === 0) throw new InvalidArgumentError('At least one bbox is required');
  const parts = boxes.map((b) => {
    assertBBox(b);
    const bb = [b.south, b.west, b.north, b.east].map((n) => fmtCoord(n)).join(',');
    return `nwr(${bb})[name];`;
  });
  const n = Math.max(1, Math.floor(limit));
  return [
    `[out:json][timeout:${timeoutSec}];`,
    '(',
    ...parts,
    ')->.n;',
    `(${BULK_POI_KEYS.map((k) => `nwr.n[${k}];`).join('')});`,
    `out center tags qt ${n};`,
  ].join('\n');
}

/**
 * Overpass `/api/status` text: how many slots this IP has now, or in how many seconds the next one
 * frees. Null when it says neither.
 */
export function parseOverpassStatus(text: string): { slotsNow: number; waitMs: number } | null {
  const now = /(\d+)\s+slots?\s+available\s+now/i.exec(text);
  const waits = [...text.matchAll(/Slot available after:[^,]*,\s*in\s+(-?\d+)\s+seconds?/gi)].map((m) => Math.max(0, Number(m[1])));
  if (!now && waits.length === 0) return null;
  const slotsNow = now ? Number(now[1]) : 0;
  return { slotsNow, waitMs: slotsNow > 0 ? 0 : waits.length ? Math.min(...waits) * 1000 : 0 };
}

/**
 * The fast "places around this spot" query: named places within `radius`, one clause per key
 * (cheaper for the server than a regular expression on keys), at most `limit` answers.
 */
export function buildNearbyFastQuery(center: LatLon, radius: number, limit = 50, timeoutSec = 8): string {
  assertLatLon(center);
  const r = Math.round(radius);
  const at = `around:${r},${fmtCoord(center.lat)},${fmtCoord(center.lon)}`;
  const n = Math.max(1, Math.floor(limit));
  return [`[out:json][timeout:${timeoutSec}];`, `(${POI_KEYS.map((k) => `nwr(${at})[name][${k}];`).join('')});`, `out tags center ${n};`].join('\n');
}

/**
 * The places at a spot whatever their name (a place of the base map drawn without one): those of
 * this `key=value` (or of any place key) within `radius` m, with their centre.
 */
export function buildAtSpotQuery(center: LatLon, radius: number, tag: { key: string; value: string } | null, limit = 20, timeoutSec = 8): string {
  assertLatLon(center);
  const at = `around:${Math.round(radius)},${fmtCoord(center.lat)},${fmtCoord(center.lon)}`;
  const n = Math.max(1, Math.floor(limit));
  const ok = (s: string) => /^[a-z0-9_:;-]+$/.test(s);
  const sel = tag && ok(tag.key) && ok(tag.value) ? [`nwr(${at})["${tag.key}"="${tag.value}"];`] : POI_KEYS.map((k) => `nwr(${at})[${k}];`);
  return [`[out:json][timeout:${timeoutSec}];`, `(${sel.join('')});`, `out tags center ${n};`].join('\n');
}

/** Letters, digits and spaces of a search text; anything else matches any character (no QL or regex injection). */
export function nameRegex(text: string): string {
  return [...text.trim().slice(0, 60)].map((ch) => (/[\p{L}\p{N} ]/u.test(ch) ? ch : '.')).join('');
}

/** Accented forms of the Latin letters (lower case; the upper case ones are added). */
const ACCENTS: Record<string, string> = {
  a: 'àáâãäåāăą',
  c: 'çćĉċč',
  d: 'ďđ',
  e: 'èéêëēĕėęě',
  g: 'ĝğġģ',
  h: 'ĥħ',
  i: 'ìíîïĩīĭįı',
  j: 'ĵ',
  k: 'ķ',
  l: 'ĺļľŀł',
  n: 'ñńņň',
  o: 'òóôõöøōŏő',
  r: 'ŕŗř',
  s: 'śŝşšș',
  t: 'ţťŧț',
  u: 'ùúûüũūŭůűų',
  w: 'ŵ',
  y: 'ýÿŷ',
  z: 'źżž',
};

/** The letter without its accent (`é` → `e`), lower case. */
function baseLetter(ch: string): string {
  return ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * As `nameRegex`, but each Latin letter matches its accented and upper-case forms too
 * (`Odeon` finds `Odéon`, `ODÉON`, `odeon`), apostrophes and hyphens match any character, and
 * spaces match any run of spaces or punctuation. For a manual search by name.
 */
export function foldedNameRegex(text: string): string {
  const words = text.trim().slice(0, 60).split(/[\s'’\-]+/).filter(Boolean);
  return words
    .map((w) =>
      [...w]
        .map((ch) => {
          if (!/[\p{L}\p{N}]/u.test(ch)) return '.';
          const b = baseLetter(ch);
          const acc = b.length === 1 ? ACCENTS[b] : undefined;
          if (!acc) return /[a-z]/.test(b) ? `[${b}${b.toUpperCase()}]` : ch;
          return `[${b}${b.toUpperCase()}${acc}${acc.toUpperCase()}]`;
        })
        .join(''),
    )
    .join('.{0,3}');
}

/** Named places whose name contains `text` (case-insensitive) in a bbox. */
/** The keys searched by name: `name`, `int_name`, `name:en`, `name:latin`, `name:xx-Latn…`. */
const NAME_KEYS = '^(name|int_name|name:en|name:latin|name:[a-z]{2,3}-Latn.*)$';
/** A manual search (`fold`): every name of the object, in any language, its other and former names. */
const ALL_NAME_KEYS = '^(name|int_name|alt_name|official_name|short_name|old_name|loc_name|name:.*)$';

export function buildNameInBBoxQuery(text: string, b: BBox, limit = 30, timeoutSec = 8, fold = false): string {
  assertBBox(b);
  const re = fold ? foldedNameRegex(text) : nameRegex(text);
  if (!re.trim()) throw new InvalidArgumentError('Empty search text');
  const bb = [b.south, b.west, b.north, b.east].map((n) => fmtCoord(n)).join(',');
  const n = Math.max(1, Math.floor(limit));
  // The name, or one of its Latin forms (a place named in Greek is found as "Mirmitzeli" when OSM has it).
  const keys = fold ? ALL_NAME_KEYS : NAME_KEYS;
  return [`[out:json][timeout:${timeoutSec}];`, `(${POI_KEYS.map((k) => `nwr(${bb})[~"${keys}"~"${re}",i][${k}];`).join('')});`, `out tags center ${n};`].join('\n');
}

export interface RacedQueryOptions extends RequestOptions {
  /** How many endpoints are asked at once. Default 2. */
  endpoints?: number;
  /** Overall limit, ms. Default 9 s. */
  timeoutMs?: number;
  /** Cache lifetime. Default 1 h. */
  ttlMs?: number;
}

export interface NearbyFastOptions extends RacedQueryOptions {
  /** Meters, default 150, at most 1000. */
  radius?: number;
  /** Default 50. */
  limit?: number;
}

export function buildElementsQuery(refs: OsmRef[], timeoutSec = 25): string {
  const ids = { node: [] as number[], way: [] as number[], relation: [] as number[] };
  for (const r of refs) {
    if (!Number.isSafeInteger(r.id) || r.id <= 0) throw new InvalidArgumentError(`Invalid OSM id ${r.id}`);
    if (!(r.type in ids)) throw new InvalidArgumentError(`Invalid OSM type ${String(r.type)}`);
    ids[r.type].push(r.id);
  }
  const parts: string[] = [];
  const sorted = (a: number[]) => [...new Set(a)].sort((x, y) => x - y).join(',');
  if (ids.node.length) parts.push(`node(id:${sorted(ids.node)});`);
  if (ids.way.length) parts.push(`way(id:${sorted(ids.way)});`);
  if (ids.relation.length) parts.push(`rel(id:${sorted(ids.relation)});`);
  return [`[out:json][timeout:${timeoutSec}];`, `(${parts.join('')});`, 'out meta center;'].join('\n');
}

/** An endpoint the device cannot reach while others answer (CORS refused, server gone): set aside this long. */
const UNREACHABLE_MS = 30 * 60_000;

export class OverpassClient {
  private readonly http: HttpClient;
  private readonly endpoints: string[];
  private readonly timeoutSec: number;
  private readonly nearbyTtlMs: number;
  private readonly elementTtlMs: number;
  /** Bulk-query health per endpoint: consecutive failures and until when it is tried last. */
  private readonly health = new Map<string, { failures: number; until: number; unreachable?: boolean }>();

  constructor(o: OverpassClientOptions) {
    if (o.endpoints.length === 0) throw new InvalidArgumentError('At least one Overpass endpoint is required');
    this.http = o.http;
    this.endpoints = o.endpoints;
    this.timeoutSec = o.queryTimeoutSec ?? 25;
    this.nearbyTtlMs = o.nearbyTtlMs ?? 24 * 3600_000;
    this.elementTtlMs = o.elementTtlMs ?? 24 * 3600_000;
  }

  /**
   * Records a failure of an endpoint: tried last for a while (doubling per failure). A network
   * error while some service answered lately means this endpoint is unreachable from here (a
   * browser refusing its CORS answer, a server gone), not that the device is offline: set aside
   * for long. A 429 without Retry-After asks the endpoint's `/api/status` when the next slot frees.
   */
  private failed(url: string, e: unknown): void {
    const now = this.http.clock.now();
    const failures = (this.health.get(url)?.failures ?? 0) + 1;
    const unreachable = e instanceof NetworkError && this.http.lastAnswerAt > 0 && now - this.http.lastAnswerAt < 120_000;
    const until = now + (unreachable ? UNREACHABLE_MS : Math.min(COOLDOWN_MS * 2 ** (failures - 1), MAX_COOLDOWN_MS));
    this.health.set(url, { failures, until, ...(unreachable && { unreachable }) });
    if (e instanceof RateLimitedError && e.status === 429 && e.retryAfterMs === undefined) void this.waitForSlot(url);
  }

  /**
   * The endpoints to try, in order: healthy ones first (rotated by `lane`, so parallel callers use
   * different servers), then those that failed lately. One paused by a 429 for more than a moment,
   * or unreachable from here, is skipped while another can be asked (never waited for); when every
   * one is in that state, the one free soonest is asked.
   */
  private order(lane = 0): string[] {
    const now = this.http.clock.now();
    const h = (u: string) => this.health.get(u);
    const pausedFor = (u: string) => this.http.limiter('overpass', u).pausedUntilMs - now;
    const cooling = (u: string) => (h(u)?.until ?? 0) > now || pausedFor(u) > 0;
    const rotate = (xs: string[]) => xs.map((_, i) => xs[(lane + i) % xs.length]!);
    const all = [...rotate(this.endpoints.filter((u) => !cooling(u))), ...rotate(this.endpoints.filter(cooling))];
    const usable = all.filter((u) => pausedFor(u) <= 2000 && !((h(u)?.until ?? 0) > now && h(u)?.unreachable));
    if (usable.length > 0) return usable;
    const reachable = all.filter((u) => !((h(u)?.until ?? 0) > now && h(u)?.unreachable));
    if (reachable.length > 0) return [...reachable].sort((a, b) => pausedFor(a) - pausedFor(b)).slice(0, 1);
    return all;
  }

  /** Asks an endpoint's `/api/status` and pauses our requests to it until a slot frees. Never throws. */
  async waitForSlot(url: string): Promise<number | null> {
    const statusUrl = url.replace(/\/interpreter\/?$/, '/status');
    if (statusUrl === url) return null;
    try {
      // Not through the endpoint's limiter (it is paused): a plain request, short timeout.
      const r = await this.http.request<string>({ service: 'overpass', url: statusUrl, ttlMs: 0, responseType: 'text', retries: 0, timeoutMs: 5000, key: `overpass-status\n${statusUrl}`, unlimited: true });
      const st = typeof r.data === 'string' ? parseOverpassStatus(r.data) : null;
      if (!st) return null;
      if (st.waitMs > 0) this.http.limiter('overpass', url).pauseUntil(this.http.clock.now() + Math.min(st.waitMs, MAX_COOLDOWN_MS));
      return st.waitMs;
    } catch {
      return null;
    }
  }

  /** Runs an Overpass QL query, failing over across endpoints. */
  async query(ql: string, opts: RequestOptions & { ttlMs?: number } = {}): Promise<OverpassResponse> {
    let lastError: unknown;
    // Endpoints that failed lately (or are paused by a 429) go last.
    const order = this.order();
    for (let i = 0; i < order.length; i++) {
      const url = order[i]!;
      const isLast = i === order.length - 1;
      try {
        return await this.http.getJson<OverpassResponse>(
          {
            service: 'overpass',
            url,
            method: 'POST',
            body: `data=${encodeURIComponent(ql)}`,
            contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
            ttlMs: opts.ttlMs ?? this.nearbyTtlMs,
            key: `overpass\n${ql}`,
            validate: checkRemark,
            ...(isLast ? {} : { retries: 0 }),
          },
          opts,
        ).then((r) => {
          this.health.delete(url);
          return r;
        });
      } catch (e) {
        if (!isAbortError(e) && failoverable(e)) this.failed(url, e);
        if (isAbortError(e) || !failoverable(e) || isLast) throw e;
        lastError = e;
      }
    }
    throw lastError;
  }

  /**
   * Runs a bulk query fast: starts on endpoint `lane % n`, then the others;
   * endpoints that failed recently (or are paused by a 429) go last. No
   * retry on the same endpoint: a 429, 5xx, timeout or network error moves to
   * the next one at once. Throws the last error when every endpoint failed.
   */
  async queryFast(ql: string, opts: RequestOptions & { lane?: number; timeoutMs?: number; ttlMs?: number } = {}): Promise<OverpassResponse> {
    const lane = Math.max(0, Math.floor(opts.lane ?? 0));
    // Lanes spread over the healthy endpoints first, so two callers keep using two servers.
    const order = this.order(lane);
    let lastError: unknown;
    for (const url of order) {
      try {
        const r = await this.http.getJson<OverpassResponse>(
          {
            service: 'overpass',
            url,
            method: 'POST',
            body: `data=${encodeURIComponent(ql)}`,
            contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
            ttlMs: opts.ttlMs ?? 0,
            key: `overpass\n${ql}`,
            validate: checkRemark,
            retries: 0,
            timeoutMs: opts.timeoutMs ?? 30_000,
          },
          opts,
        );
        this.health.delete(url);
        return r;
      } catch (e) {
        // An overloaded server may also answer with an HTML page: fail over on a bad answer too.
        if (isAbortError(e) || !(failoverable(e) || e instanceof BadResponseError)) throw e;
        this.failed(url, e);
        lastError = e;
      }
    }
    throw lastError;
  }

  /**
   * Runs one small query on several endpoints at once (healthy ones first): the first answer
   * wins and the other requests are aborted. Each endpoint keeps its own rate limit; an endpoint
   * that fails is tried last for a while (as with `queryFast`). Throws when every one failed, or
   * a TimeoutError after `timeoutMs`.
   */
  async queryRaced(ql: string, opts: RacedQueryOptions = {}): Promise<OverpassResponse> {
    // Never the same endpoint twice in one race.
    const order = this.order();
    const urls = order.slice(0, Math.max(1, Math.min(opts.endpoints ?? 2, order.length)));
    const timeoutMs = opts.timeoutMs ?? 9_000;
    const ttlMs = opts.ttlMs ?? 3600_000;
    return raceFirst(
      urls.map((url) => async (signal: AbortSignal) => {
        try {
          const r = await this.http.getJson<OverpassResponse>(
            {
              service: 'overpass',
              url,
              method: 'POST',
              body: `data=${encodeURIComponent(ql)}`,
              contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
              ttlMs,
              // One key per endpoint: the two requests must not be merged into one.
              key: `overpass\n${url}\n${ql}`,
              validate: checkRemark,
              retries: 0,
              timeoutMs,
            },
            { ...opts, signal },
          );
          this.health.delete(url);
          return r;
        } catch (e) {
          if (!isAbortError(e)) this.failed(url, e);
          throw e;
        }
      }),
      { ...(opts.signal ? { signal: opts.signal } : {}), timeoutMs, label: 'overpass' },
    );
  }

  /** "Places around this spot", fast: a minimal query raced on two endpoints, nearest first. */
  async nearbyFast(center: LatLon, opts: NearbyFastOptions = {}): Promise<NearbyPlace[]> {
    const radius = Math.min(Math.max(opts.radius ?? 150, 1), MAX_RADIUS);
    const limit = opts.limit ?? 50;
    const timeoutSec = Math.max(3, Math.ceil((opts.timeoutMs ?? 9_000) / 1000));
    const r = await this.queryRaced(buildNearbyFastQuery(center, radius, limit, timeoutSec), opts);
    return rankByDistance(r.elements, center, limit, radius);
  }

  /** The places at a spot, named or not (`buildAtSpotQuery`), raced on two endpoints, nearest first. */
  async atSpot(center: LatLon, opts: NearbyFastOptions & { tag?: { key: string; value: string } | null } = {}): Promise<NearbyPlace[]> {
    const radius = Math.min(Math.max(opts.radius ?? 25, 1), 200);
    const limit = opts.limit ?? 20;
    const timeoutSec = Math.max(3, Math.ceil((opts.timeoutMs ?? 9_000) / 1000));
    const r = await this.queryRaced(buildAtSpotQuery(center, radius, opts.tag ?? null, limit, timeoutSec), opts);
    return rankByDistance(r.elements, center, limit, radius);
  }

  /** Named places whose name contains `text` in a small bbox (the visible area), raced on two endpoints. */
  async searchNameInBBox(text: string, bbox: BBox, opts: RacedQueryOptions & { center?: LatLon; limit?: number; fold?: boolean } = {}): Promise<NearbyPlace[]> {
    assertBBox(bbox);
    const area = (bbox.north - bbox.south) * Math.abs(bbox.east - bbox.west);
    if (area > MAX_BBOX_DEG2) throw new InvalidArgumentError('Area too large for an Overpass query; zoom in');
    const limit = opts.limit ?? 30;
    const timeoutSec = Math.max(3, Math.ceil((opts.timeoutMs ?? 9_000) / 1000));
    const r = await this.queryRaced(buildNameInBBoxQuery(text, bbox, limit, timeoutSec, opts.fold === true), opts);
    return rankByDistance(r.elements, opts.center ?? bboxCenter(bbox), limit);
  }

  /**
   * Named places in several small bboxes, in one query (import matching).
   * Each bbox stays under the `inBBox` area limit; at most 50 bboxes and
   * about 40 km² in all. Fails fast across endpoints (`queryFast`).
   */
  async inBBoxes(boxes: BBox[], opts: BBoxesOptions = {}): Promise<BBoxesResult> {
    if (boxes.length > MAX_BBOXES_PER_QUERY) throw new InvalidArgumentError(`At most ${MAX_BBOXES_PER_QUERY} bboxes per query`);
    let total = 0;
    for (const b of boxes) {
      assertBBox(b);
      const area = (b.north - b.south) * Math.abs(b.east - b.west);
      if (area > MAX_BBOX_DEG2) throw new InvalidArgumentError('Area too large for an Overpass query; zoom in');
      total += area;
    }
    if (total > MAX_MULTI_BBOX_DEG2) throw new InvalidArgumentError('Areas too large for one Overpass query; split them');
    const limit = opts.limit ?? MULTI_BBOX_DEFAULT_LIMIT;
    // The server gives up a little before we do, so its answer (a "timed out" remark) still arrives.
    const serverSec = opts.timeoutMs ? Math.max(5, Math.min(this.timeoutSec, Math.floor(opts.timeoutMs / 1000) - 3)) : this.timeoutSec;
    const r = await this.queryFast(buildBBoxesQuery(boxes, serverSec, limit), opts);
    const places: PlaceInfo[] = [];
    for (const el of r.elements) {
      if (!el.tags || !categorize(el.tags)) continue;
      const p = normalizeElement(el);
      if (p?.location) places.push(p);
    }
    return { places, truncated: r.elements.length >= limit };
  }

  /** Named places around a point, nearest first (the add screen's list). */
  async nearby(center: LatLon, opts: NearbyOptions = {}): Promise<NearbyPlace[]> {
    const radius = Math.min(Math.max(opts.radius ?? 150, 1), MAX_RADIUS);
    const r = await this.query(buildAroundQuery(center, radius, this.timeoutSec), opts);
    return rankByDistance(r.elements, center, opts.limit ?? 50, radius);
  }

  /** Named places in the visible area, nearest to `center` first. */
  async inBBox(bbox: BBox, opts: BBoxOptions = {}): Promise<NearbyPlace[]> {
    assertBBox(bbox);
    const area = (bbox.north - bbox.south) * Math.abs(bbox.east - bbox.west);
    if (area > MAX_BBOX_DEG2) throw new InvalidArgumentError('Area too large for an Overpass query; zoom in');
    const r = await this.query(buildBBoxQuery(bbox, this.timeoutSec), opts);
    return rankByDistance(r.elements, opts.center ?? bboxCenter(bbox), opts.limit ?? 50);
  }

  /** Raw elements by reference, in batches. Missing ones are listed in `missing`. */
  async getElements(refs: OsmRef[], opts: RequestOptions & { batchSize?: number } = {}): Promise<ElementsResult> {
    const found = new Map<string, OsmElement>();
    const size = Math.max(1, Math.min(opts.batchSize ?? ELEMENT_BATCH_SIZE, 500));
    let dataTimestamp: string | undefined;
    for (let i = 0; i < refs.length; i += size) {
      const batch = refs.slice(i, i + size);
      const r = await this.query(buildElementsQuery(batch, this.timeoutSec), { ...opts, ttlMs: this.elementTtlMs });
      dataTimestamp ??= r.osm3s?.timestamp_osm_base;
      for (const el of r.elements) found.set(refKey(el), el);
    }
    const missing = dedupeRefs(refs).filter((r) => !found.has(refKey(r)));
    return { found, missing, ...(dataTimestamp ? { dataTimestamp } : {}) };
  }

  /** One element, raw (null if Overpass does not have it). */
  async getElement(ref: OsmRef, opts: RequestOptions = {}): Promise<OsmElement | null> {
    const r = await this.getElements([ref], opts);
    return r.found.get(refKey(ref)) ?? null;
  }

  /** One place card (null if missing or not a place). */
  async getPlace(ref: OsmRef, opts: RequestOptions = {}): Promise<PlaceInfo | null> {
    const el = await this.getElement(ref, opts);
    return el ? normalizeElement(el) : null;
  }
}

function dedupeRefs(refs: OsmRef[]): OsmRef[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const k = refKey(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Normalizes, drops non-places, sorts by distance and cuts to `limit`. */
export function rankByDistance(elements: OsmElement[], center: LatLon, limit: number, maxDistance = Infinity): NearbyPlace[] {
  const out: NearbyPlace[] = [];
  for (const el of elements) {
    if (!el.tags || !categorize(el.tags)) continue;
    const p = normalizeElement(el);
    if (!p?.location) continue;
    const distance = distanceMeters(center, p.location);
    // Overpass's `around` matches any part of a way; keep large ones by their center within a margin.
    if (distance > maxDistance * 2) continue;
    out.push({ ...p, distance });
  }
  out.sort((a, b) => a.distance - b.distance || (a.name ?? '').localeCompare(b.name ?? ''));
  return out.slice(0, limit);
}
