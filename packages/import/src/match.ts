// SPDX-License-Identifier: MPL-2.0
/**
 * Matching imported places to OpenStreetMap (spec "Importing your places"):
 * by name and position, or by name (and address) alone when the source has
 * no coordinates. Confident matches are automatic, doubtful ones are offered
 * for a choice, and with no match the place becomes a manual point.
 *
 * Names are compared word by word over every OSM name variant (names.ts);
 * ways and relations count by their edge (roughly), a strong name is still
 * considered up to 600 m, the category breaks ties.
 *
 * Network use is kept low and fast: places are grouped into tiles of about
 * 1 km; each tile asks for the named POIs of a small bbox around its places
 * only (their extent widened by the search radius), and up to 25 such bboxes
 * go in one Overpass query. Three queries run at a time, on three different
 * servers; a server that fails is skipped at once, a failed batch is tried
 * again (split) at the end. Outcomes come per batch (`onOutcome`); a place not
 * matched confidently (or whose batch failed) gets a second pass at once, a
 * Photon search of its name near its position, beside the other batches. The
 * POIs of each grid cell can be kept (`cache`) so a second run is instant.
 * Text searches (places without coordinates) run two at a time. The lookup
 * is an interface: the app adapts its OSM client (`osmLookupFromClient`),
 * tests use fixtures.
 */
import { haversineM, normalizeText, type LatLon, type OsmType } from '@triangulair/data';

import type { ClosureSignalLike, ImportedPlace } from './model.ts';
import { NEARBY_SIMILARITY, categoryFit, categoryHints, headOf, localityWords, looksUnnamed, nameEvidence, nameForm, namesSimilarity, sameStreetAndNumber } from './names.ts';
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
  /**
   * Drawn on the base map near my pin (the app's vector tiles): a name match within
   * `MATCH_RULES.baseMapBoostM` counts a little more (`MATCH_RULES.baseMapBoost`). Its `tags`, if
   * any, are only the tile's names (not the OSM object's tags).
   */
  fromBaseMap?: true;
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
  /**
   * The distinctive words both names hold (not a place name of the area, not a generic word):
   * the reason it is offered. Absent for an address-only or unnamed place.
   */
  shared?: string[];
  /** How much of the shorter name's distinctive words the other holds (0 to 1). */
  coverage?: number;
  /** No distinctive word in common: only a place nearby, never a name match. */
  nearby?: true;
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
  /**
   * Each outcome as soon as it is known (by batch of the bbox queries, or from the cache at once).
   * A place may be told twice: after the bbox query, then after its second pass (`final`).
   */
  onOutcome?: (key: string, outcome: MatchOutcome, final: boolean) => void;
  /** Tile size in degrees (default 0.01, about 1.1 km north–south). */
  tileDeg?: number;
  /** Search radius around an imported point, meters (default 250). */
  radiusM?: number;
  /** Wider radius for a strong name match (second pass and ways), meters (default 600). */
  wideRadiusM?: number;
  /** Bbox requests in flight at a time, one per server (default 3). */
  concurrency?: number;
  /** Text searches in flight at a time (default 2). */
  searchConcurrency?: number;
  /** Most bboxes in one request (default 25). */
  maxBBoxesPerRequest?: number;
  /** Most total bbox area in one request, km² (default 6). */
  maxAreaPerRequestKm2?: number;
  /**
   * The second pass: a place not matched confidently by the bbox query is searched by name near
   * its position (Photon: fast, no Overpass). Default true when the lookup can search.
   */
  secondPass?: boolean;
  /** POIs per grid cell kept from earlier runs (the app keeps them on the device a few days). */
  cache?: CellCache;
  /** A request failed (it is retried or the place falls back on the text search): for the status line. */
  onLookupError?: (error: unknown, what: 'bbox' | 'search') => void;
  /** A request succeeded: the status line can say "busy" no more. */
  onLookupOk?: (what: 'bbox' | 'search') => void;
}

/**
 * Candidates by grid cell (`CELL_DEG` degrees), from earlier runs. `get` gives undefined for a cell
 * not cached (or too old); an empty list is a cell known to hold no named place.
 */
export interface CellCache {
  get(cell: string): OsmCandidate[] | undefined;
  set(cells: ReadonlyMap<string, OsmCandidate[]>): void;
}

/** Grid of the cell cache, degrees (about 220 m north–south). */
export const CELL_DEG = 0.002;

/** Defaults of the batching, exported for the tests and the README. */
export const FETCH_RULES = {
  concurrency: 3,
  searchConcurrency: 2,
  maxBBoxesPerRequest: 25,
  maxAreaPerRequestKm2: 6,
} as const;

/** Thresholds, exported for the tests and the README. */
export const MATCH_RULES = {
  /** The bbox query's radius around my point. */
  maxDistanceM: 200,
  /** A strong name match is still considered this far (second pass, ways' centers). */
  wideDistanceM: 600,
  /** A way's or relation's center may be this far from my pin (at its entrance) at no cost. */
  waySlackM: 120,
  relationSlackM: 250,
  /** Automatic match: a name this similar within this distance… */
  confident: [
    { similarity: 0.8, distanceM: 100 },
    { similarity: 0.9, distanceM: 250 },
  ],
  /** …or a near-certain name, unique in the area, not a chain's, farther. */
  farSimilarity: 0.95,
  /** A chain's branch (my name is its brand) only this close. */
  chainDistanceM: 80,
  /** …and the runner-up must be clearly less similar (or a branch much farther away). */
  confidentMargin: 0.15,
  /** Very close (same building) with a fairly similar name is also automatic. */
  closeDistanceM: 30,
  closeSimilarity: 0.65,
  closeMargin: 0.2,
  /** Below this similarity a candidate is not offered at all. */
  minSimilarity: 0.45,
  /** A pin without a name: the places this close are offered to check. */
  unnamedDistanceM: 60,
  maxOffered: 4,
  /** Automatic only when the distinctive words in common cover this much of the shorter name. */
  confidentCoverage: 0.6,
  /**
   * Automatic only within the plausible range of the candidate's category (its effective distance):
   * a café or a shop is where my pin is, a park or a museum may be large.
   */
  plausibleDistanceM: { small: 350, hotel: 400, large: 600 },
  /** A place of the base map this close whose name (or one of its names) matches… */
  baseMapBoostM: 50,
  /** …gains this much similarity (at most 1). */
  baseMapBoost: 0.08,
} as const;

const LARGE_CATEGORY = /^(tourism=(museum|attraction|zoo|theme_park|gallery|viewpoint|camp_site)|leisure=|historic=|natural=|boundary=|landuse=|amenity=(university|college|hospital|marketplace|place_of_worship|theatre|arts_centre)|building=|railway=|aeroway=|public_transport=)/;

/** The farthest an automatic match of this category may be (effective distance, meters). */
export function plausibleDistance(category: string | null): number {
  const r = MATCH_RULES.plausibleDistanceM;
  if (!category) return r.small;
  if (/^tourism=(hotel|hostel|guest_house|motel|apartment)$/.test(category)) return r.hotel;
  return LARGE_CATEGORY.test(category) ? r.large : r.small;
}

/** OSM tags naming the locality of a place: their words are no evidence of a name match. */
const LOCALITY_TAGS = /^(addr:(city|town|village|hamlet|suburb|district|subdistrict|quarter|neighbourhood|borough|municipality|county|province|state|region|place)|is_in(:.*)?)$/;
const LOCALITY_CATEGORY = /^(place|boundary)=/;

/** The names of the localities an OSM object tells (`addr:city`, `addr:suburb`, `is_in`…, its address's locality). */
export function localityNamesOf(c: Pick<OsmCandidate, 'tags' | 'address' | 'category' | 'name'>): string[] {
  const out = new Set<string>();
  for (const [k, v] of Object.entries(c.tags ?? {})) if (LOCALITY_TAGS.test(k)) for (const part of v.split(/[,;]/)) if (part.trim()) out.add(part.trim());
  if (c.address) {
    const parts = c.address.split(',');
    if (parts.length >= 2 && parts.at(-1)!.trim()) out.add(parts.at(-1)!.trim());
  }
  if (c.category && LOCALITY_CATEGORY.test(c.category)) out.add(c.name);
  return [...out];
}

/**
 * The stop-list of a place: the words of the place names of its area, from its own address (after
 * the street), the OSM objects around it (`addr:city`, `addr:suburb`, `is_in`…, the locality of
 * their address, the places such as a suburb among them), and any locality the text search found.
 */
export function localityStopList(p: Pick<ImportedPlace, 'address'>, pois: readonly OsmCandidate[], extra: Iterable<string> = []): Set<string> {
  const out = new Set<string>();
  const add = (s: string | undefined | null) => {
    for (const w of localityWords(s)) out.add(w);
  };
  if (p.address) for (const part of p.address.split(',').slice(1)) add(part);
  for (const c of pois) for (const n of localityNamesOf(c)) add(n);
  for (const x of extra) add(x);
  return out;
}

function addressBonus(p: ImportedPlace, c: Pick<OsmCandidate, 'address' | 'tags'>): number {
  if (!p.address) return 0;
  if (sameStreetAndNumber(p.address, c.tags)) return 0.15;
  if (!c.address) return 0;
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

/** The distance that counts: a way's or relation's center may be far from my pin at its edge. */
export function effectiveDistance(c: Pick<OsmCandidate, 'ref'>, d: number): number {
  const slack = c.ref.type === 'way' ? MATCH_RULES.waySlackM : c.ref.type === 'relation' ? MATCH_RULES.relationSlackM : 0;
  return Math.max(0, d - slack);
}

export function scoreCandidate(
  p: ImportedPlace,
  c: OsmCandidate,
  hints: readonly string[] = categoryHints(p.name, p.category),
  stop: ReadonlySet<string> = localityStopList(p, [c]),
): ScoredCandidate {
  let similarity: number;
  let why: Pick<ScoredCandidate, 'shared' | 'coverage' | 'nearby'> = {};
  if (p.nameFromAddress) {
    similarity = sameAddressLine(p.address ?? p.name, c.address) && !sameAddressLine(c.name, c.address) ? ADDRESS_ONLY_SIMILARITY : 0;
  } else if (looksUnnamed(p.name)) {
    similarity = 0;
  } else {
    const e = nameEvidence(p.name, c, stop);
    similarity = Math.min(1, e.similarity + addressBonus(p, c));
    // Only a place name or generic words in common ("Red Heron Lisbon" / "Lisbon Burger"): a place nearby.
    if (e.shared.length === 0) {
      similarity = Math.min(similarity, NEARBY_SIMILARITY);
      why = { shared: [], coverage: 0, nearby: true };
    } else {
      why = { shared: e.shared, coverage: e.coverage };
    }
  }
  const distanceM = p.lat !== undefined && p.lon !== undefined ? haversineM({ lat: p.lat, lon: p.lon }, c) : null;
  // Drawn on the base map right by my pin, with a name in common: very likely the one.
  if (c.fromBaseMap && !why.nearby && similarity > 0 && distanceM !== null && distanceM <= MATCH_RULES.baseMapBoostM) {
    similarity = Math.min(1, similarity + MATCH_RULES.baseMapBoost);
  }
  const eff = distanceM === null ? 0 : effectiveDistance(c, distanceM);
  const wide = MATCH_RULES.wideDistanceM;
  // Distance costs up to 0.25 at the edge of the wide radius; the category is a tie-breaker.
  const score = similarity - (0.25 * Math.min(eff, wide)) / wide + 0.03 * categoryFit(hints, c.category);
  return { ...c, similarity, distanceM, score, ...why };
}

const byScore = (a: ScoredCandidate, b: ScoredCandidate) =>
  b.score - a.score || (a.distanceM ?? 0) - (b.distanceM ?? 0) || (a.ref.type + a.ref.id < b.ref.type + b.ref.id ? -1 : 1);

const eff = (c: ScoredCandidate) => effectiveDistance(c, c.distanceM ?? Infinity);

/** A chain's branch: my name is its brand (another branch may be the one I mean). */
function isChain(p: ImportedPlace, c: ScoredCandidate): boolean {
  const brand = c.tags?.brand;
  return !!brand && namesSimilarity(headOf(p.name), brand) >= 0.85;
}

/**
 * Classifies one place with coordinates against the POIs around it (pure). Candidates within
 * `radiusM` (their effective distance: ways by their edge, roughly) are offered from a fair name
 * similarity; up to `wideRadiusM` only with a strong one. Automatic only when the name is strong
 * and the distance plausible, and no other candidate is nearly as good.
 */
export function classify(
  p: ImportedPlace,
  pois: readonly OsmCandidate[],
  radiusM: number = MATCH_RULES.maxDistanceM,
  wideRadiusM: number = Math.max(radiusM, MATCH_RULES.wideDistanceM),
  localities: Iterable<string> = [],
): MatchOutcome {
  const hints = categoryHints(p.name, p.category);
  const stop = localityStopList(p, pois, localities);
  const seen = new Set<string>();
  const scored = pois
    .filter((c) => {
      const k = `${c.ref.type}/${c.ref.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((c) => scoreCandidate(p, c, hints, stop))
    .filter((c) => c.distanceM !== null && eff(c) <= wideRadiusM)
    .sort(byScore);
  if (!p.nameFromAddress && looksUnnamed(p.name)) {
    // No name to tell which: the places at my pin, nearest first, to check.
    const near = scored
      .filter((c) => (c.distanceM ?? Infinity) <= MATCH_RULES.unnamedDistanceM)
      .sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0))
      .slice(0, 3);
    return near.length > 0 ? { kind: 'ambiguous', candidates: near } : { kind: 'manual', candidates: [] };
  }
  const offered = scored
    .filter((c) => !c.nearby && (eff(c) <= radiusM ? c.similarity >= MATCH_RULES.minSimilarity : c.similarity >= 0.85))
    .slice(0, MATCH_RULES.maxOffered);
  const best = offered[0];
  if (!best) {
    // Not found. The places around, to choose from by hand: those sharing a word first.
    const around = scored.filter((c) => eff(c) <= radiusM);
    return { kind: 'manual', candidates: [...around.filter((c) => !c.nearby), ...around.filter((c) => c.nearby)].slice(0, MATCH_RULES.maxOffered) };
  }
  const d = eff(best);
  const s = best.similarity;
  const others = scored.filter((c) => c !== best);
  const close = (margin: number) =>
    others.every((o) => {
      if (o.similarity <= s - margin) return true;
      // My very name, next to a longer one holding it ("Monbelsol" / "Monbelsol Nardpé"), no farther.
      if (s >= 0.98 && o.similarity <= s - 0.05 && d <= eff(o) + 50) return true;
      // Another branch of the same name, much farther: mine is the near one.
      return s >= 0.85 && d <= 60 && eff(o) >= 2 * d + 150;
    });
  // A chain's branch only when it is right there: my own branch may be missing from OpenStreetMap.
  const chain = isChain(p, best);
  const tier = MATCH_RULES.confident.some((t) => s >= t.similarity && d <= t.distanceM) && (!chain || d <= MATCH_RULES.chainDistanceM);
  // Far: a distinctive name only (two words, or a long one), not a short brand-like one.
  const core = nameForm(headOf(p.name)).core;
  const distinctive = core.length >= 2 || core.join('').length >= 8;
  const far = s >= MATCH_RULES.farSimilarity && d <= wideRadiusM && !chain && distinctive && others.every((o) => o.similarity < Math.min(0.75, s - 0.2));
  // Never automatic unless the distinctive words in common cover most of the shorter name, within
  // the plausible distance of its category.
  const evidence = (best.coverage ?? 1) >= MATCH_RULES.confidentCoverage && d <= plausibleDistance(best.category);
  if (!evidence) return { kind: 'ambiguous', candidates: offered };
  if ((tier && close(MATCH_RULES.confidentMargin)) || far) return { kind: 'matched', best, candidates: offered };
  if (s >= MATCH_RULES.closeSimilarity && d <= MATCH_RULES.closeDistanceM && close(MATCH_RULES.closeMargin)) {
    return { kind: 'matched', best, candidates: offered };
  }
  return { kind: 'ambiguous', candidates: offered };
}

/** Why a link already made looks wrong (`checkLink`). */
export type LinkConcern = 'no-shared-words' | 'partial-name' | 'far';

export interface LinkCheck {
  /** Suspicious: a concern at least; ok: the matching would link it automatically today. */
  verdict: 'ok' | 'suspicious';
  concerns: LinkConcern[];
  /** The distinctive words both names hold. */
  shared: string[];
  similarity: number;
  /** Meters from my position, when known. */
  distanceM: number | null;
}

/**
 * Checks a link already made with today's rules: my name for the place (and my position, when
 * known) against the OSM place. No distinctive word in common (only a place name of the area, or a
 * generic word), a name covered only in part, or farther than its category allows: suspicious.
 */
export function checkLink(p: ImportedPlace, c: OsmCandidate, localities: Iterable<string> = []): LinkCheck {
  const stop = localityStopList(p, [c], localities);
  const sc = scoreCandidate(p, c, categoryHints(p.name, p.category), stop);
  const concerns: LinkConcern[] = [];
  if (sc.nearby) concerns.push('no-shared-words');
  else if (!p.nameFromAddress && (sc.similarity < MATCH_RULES.confident[0]!.similarity || (sc.coverage ?? 1) < MATCH_RULES.confidentCoverage)) concerns.push('partial-name');
  if (sc.distanceM !== null && effectiveDistance(c, sc.distanceM) > plausibleDistance(c.category)) concerns.push('far');
  return { verdict: concerns.length > 0 ? 'suspicious' : 'ok', concerns, shared: sc.shared ?? [], similarity: sc.similarity, distanceM: sc.distanceM };
}

/** Places without coordinates: search by name (and address); never automatic. */
export function classifySearch(p: ImportedPlace, hits: readonly SearchHit[]): MatchOutcome {
  const pois = hits.filter((h): h is SearchHit & { ref: NonNullable<SearchHit['ref']> } => h.kind === 'poi' && h.ref !== null);
  const cands = pois.map(hitCandidate);
  const stop = localityStopList(p, cands, localitiesOfHits(hits));
  const scored = cands
    .map((c) => scoreCandidate(p, c, undefined, stop))
    .filter((c) => !c.nearby && c.similarity >= MATCH_RULES.minSimilarity)
    .sort(byScore)
    .slice(0, MATCH_RULES.maxOffered);
  const place = hits.find((h) => h.kind !== 'poi') ?? hits[0];
  const geocoded = place ? { lat: place.lat, lon: place.lon } : undefined;
  if (scored.length > 0) return { kind: 'ambiguous', candidates: scored, ...(geocoded && { geocoded }) };
  if (geocoded) return { kind: 'manual', candidates: [], geocoded };
  return { kind: 'unlocated', candidates: [] };
}

/** The localities a text search found (a city, a district, a region: their name and label). */
export function localitiesOfHits(hits: readonly SearchHit[]): string[] {
  return hits.filter((h) => h.kind === 'locality' || h.kind === 'region').flatMap((h) => [h.name, ...(h.address ? h.address.split(',') : [])]);
}

function hitCandidate(h: SearchHit & { ref: NonNullable<SearchHit['ref']> }): OsmCandidate {
  return { ref: h.ref, name: h.name, lat: h.lat, lon: h.lon, category: h.category, ...(h.address && { address: h.address }) };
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

/** The cell keys a bbox touches, and the bbox of those cells. */
export function cellsOf(b: BBoxLike, deg: number = CELL_DEG): { keys: string[]; bbox: BBoxLike } {
  const y0 = Math.floor(b.south / deg);
  const y1 = Math.floor(b.north / deg);
  const x0 = Math.floor(b.west / deg);
  const x1 = Math.floor(b.east / deg);
  const keys: string[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) keys.push(`${y}:${x}`);
  const r = (n: number) => Math.round(n * 1e7) / 1e7;
  return {
    keys,
    bbox: { south: r(Math.max(-90, y0 * deg)), north: r(Math.min(90, (y1 + 1) * deg)), west: r(Math.max(-180, x0 * deg)), east: r(Math.min(180, (x1 + 1) * deg)) },
  };
}

/** One bbox of a request and the places it serves. */
interface Area {
  bbox: BBoxLike;
  places: ImportedPlace[];
  /** Its grid cells, when the cell cache is used. */
  cells?: string[];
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
const MAX_REQUEST_DEG2 = 0.003;
/** Under the osm client's cap on one bbox (0.0006 deg²). */
const MAX_AREA_DEG2 = 0.0005;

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

/** A queue fed while its workers run: they wait for items until it is closed. */
class Feed<T> {
  private items: T[] = [];
  private waiting: (() => void)[] = [];
  private closed = false;
  push(x: T): void {
    this.items.push(x);
    this.waiting.shift()?.();
  }
  close(): void {
    this.closed = true;
    for (const w of this.waiting.splice(0)) w();
  }
  async next(): Promise<T | undefined> {
    for (;;) {
      const x = this.items.shift();
      if (x !== undefined) return x;
      if (this.closed) return undefined;
      await new Promise<void>((r) => this.waiting.push(r));
    }
  }
}

/** The words my place is searched by in the second pass (no appended description). */
export function searchTextOf(p: ImportedPlace): string | null {
  if (p.nameFromAddress || looksUnnamed(p.name)) return null;
  const head = headOf(p.name);
  const words = head.split(/\s+/).filter(Boolean);
  const text = words.slice(0, 6).join(' ');
  return nameForm(text).genericOnly ? null : text;
}

/**
 * Matches every place. Returns outcomes keyed by place key. Places the
 * source already ties to OSM, and zones, are not looked up.
 *
 * Places with coordinates: the named POIs of small bboxes around them (cells already in the cache
 * at once, the others batched in a few Overpass queries on three servers), each place classified as
 * soon as its batch answers (`onOutcome`). A place not matched confidently, or whose query failed,
 * then gets a second pass while the other batches run: a text search of its name near its
 * position (Photon), whose hits up to `wideRadiusM` join its candidates.
 */
export async function matchPlaces(places: readonly ImportedPlace[], lookup: OsmLookup | null, opts: MatchOptions = {}): Promise<Map<string, MatchOutcome>> {
  const out = new Map<string, MatchOutcome>();
  const deg = opts.tileDeg ?? 0.01;
  const radius = opts.radiusM ?? MATCH_RULES.maxDistanceM;
  const wide = Math.max(radius, opts.wideRadiusM ?? MATCH_RULES.wideDistanceM);
  const concurrency = Math.max(1, opts.concurrency ?? FETCH_RULES.concurrency);
  const searchConcurrency = Math.max(1, opts.searchConcurrency ?? FETCH_RULES.searchConcurrency);
  const secondPass = (opts.secondPass ?? true) && !!lookup?.search;
  const cache = opts.cache;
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

  /** Candidates of the first pass, kept for the second. */
  const firstCandidates = new Map<string, OsmCandidate[]>();
  /** Places whose bbox query failed: the search alone cannot tell they are not on OpenStreetMap. */
  const firstFailed = new Set<string>();
  const second = new Feed<ImportedPlace>();
  const emit = (p: ImportedPlace, o: MatchOutcome, final: boolean) => {
    out.set(p.key, o);
    opts.onOutcome?.(p.key, o, final);
    if (final) progress(1);
  };

  const fetchAreas = async (areas: Area[], lane: number): Promise<BBoxesAnswer> => {
    const boxes = areas.map((a) => a.bbox);
    const signal = opts.signal;
    if (lookup!.inBBoxes) return lookup!.inBBoxes(boxes, { lane, ...(signal && { signal }) });
    const candidates: OsmCandidate[] = [];
    for (const b of boxes) candidates.push(...(await lookup!.inBBox(b, signal)));
    return { candidates, truncated: false };
  };
  const settle = (areas: Area[], candidates: OsmCandidate[] | null) => {
    for (const a of areas) {
      for (const p of a.places) {
        if (!candidates) {
          firstCandidates.set(p.key, []);
          firstFailed.add(p.key);
          if (secondPass && searchTextOf(p)) {
            second.push(p);
            continue;
          }
          emit(p, { kind: 'manual', candidates: [], lookupFailed: true }, true);
        } else {
          // Only the candidates around this place: the request also holds other regions.
          const b = placesBBox([p], wide);
          const mine = candidates.filter((c) => inBox(b, c));
          const o = classify(p, mine, radius, wide);
          const again = secondPass && o.kind !== 'matched' && searchTextOf(p) !== null;
          if (again) firstCandidates.set(p.key, mine);
          emit(p, o, !again);
          if (again) second.push(p);
        }
      }
    }
  };

  const bboxPhase = async () => {
    const areas: Area[] = [];
    for (const ps of tiles.values()) areas.push(...tileAreas(ps, radius));
    if (!lookup) {
      settle(areas, null);
      return;
    }
    // The cell cache: areas snapped to the grid; those wholly cached settle at once.
    let toFetch = areas;
    if (cache) {
      toFetch = [];
      for (const a of areas) {
        const c = cellsOf(a.bbox);
        const snapped = (c.bbox.north - c.bbox.south) * (c.bbox.east - c.bbox.west) <= MAX_AREA_DEG2 ? c : null;
        const cached = c.keys.map((k) => cache.get(k));
        if (cached.every((x) => x !== undefined)) {
          settle([a], cached.flat() as OsmCandidate[]);
        } else if (snapped) {
          toFetch.push({ ...a, bbox: snapped.bbox, cells: snapped.keys });
        } else {
          toFetch.push(a);
        }
      }
    }
    const remember = (req: Area[], candidates: OsmCandidate[]) => {
      if (!cache) return;
      const cells = new Map<string, OsmCandidate[]>();
      for (const a of req) for (const k of a.cells ?? []) cells.set(k, []);
      if (cells.size === 0) return;
      for (const c of candidates) cells.get(tileKey(c.lat, c.lon, CELL_DEG))?.push(c);
      try {
        cache.set(cells);
      } catch {
        // a full storage: no cache this time
      }
    };
    const failed: Area[][] = [];
    const attempt = (retry: boolean) => async (req: Area[], lane: number) => {
      aborted(opts.signal);
      let answer: BBoxesAnswer;
      try {
        answer = await fetchAreas(req, lane);
        opts.onLookupOk?.('bbox');
      } catch (e) {
        aborted(opts.signal);
        opts.onLookupError?.(e, 'bbox');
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
      if (!answer.truncated) remember(req, answer.candidates);
      settle(req, answer.candidates);
    };
    const queue = packRequests(toFetch, opts.maxBBoxesPerRequest ?? FETCH_RULES.maxBBoxesPerRequest, opts.maxAreaPerRequestKm2 ?? FETCH_RULES.maxAreaPerRequestKm2);
    await runQueue(queue, concurrency, attempt(false));
    queue.push(...failed);
    await runQueue(queue, concurrency, attempt(true));
  };

  const secondPhase = async () => {
    const worker = async () => {
      for (let p = await second.next(); p !== undefined; p = await second.next()) {
        if (opts.signal?.aborted) continue;
        const first = firstCandidates.get(p.key) ?? [];
        firstCandidates.delete(p.key);
        const before = out.get(p.key);
        let hits: SearchHit[] | null = null;
        try {
          hits = await lookup!.search!(searchTextOf(p)!, { near: { lat: p.lat!, lon: p.lon! }, ...(opts.signal && { signal: opts.signal }) });
          opts.onLookupOk?.('search');
        } catch (e) {
          hits = null;
          if (!opts.signal?.aborted) opts.onLookupError?.(e, 'search');
        }
        if (opts.signal?.aborted) continue;
        if (hits === null) {
          emit(p, before ?? { kind: 'manual', candidates: [], lookupFailed: true }, true);
          continue;
        }
        const extra = hits.filter((h): h is SearchHit & { ref: NonNullable<SearchHit['ref']> } => h.kind === 'poi' && h.ref !== null).map(hitCandidate);
        const o = classify(p, [...first, ...extra], radius, wide, localitiesOfHits(hits));
        // The bbox query failed and the search found no match either: not "nothing on
        // OpenStreetMap", but a place not checked, to try again (with what the search found).
        const failedFirst = firstFailed.has(p.key) || (before?.kind === 'manual' && before.lookupFailed);
        if (failedFirst && o.kind === 'manual') emit(p, { ...o, lookupFailed: true }, true);
        else emit(p, o, true);
      }
    };
    await Promise.all(Array.from({ length: searchConcurrency }, () => worker()));
  };

  const searchPhase = async () => {
    const searchOpts = opts.signal ? { signal: opts.signal } : {};
    await runQueue([...toSearch], searchConcurrency, async (p) => {
      aborted(opts.signal);
      if (!lookup?.search) {
        emit(p, { kind: 'unlocated', candidates: [], lookupFailed: !lookup }, true);
      } else {
        try {
          const q = p.address && !p.nameFromAddress ? `${p.name}, ${p.address}` : (p.address ?? p.name);
          let hits = await lookup.search(q, searchOpts);
          if (hits.length === 0 && p.address && q !== p.address) hits = await lookup.search(p.address, searchOpts);
          emit(p, classifySearch(p, hits), true);
        } catch {
          aborted(opts.signal);
          emit(p, { kind: 'unlocated', candidates: [], lookupFailed: true }, true);
        }
      }
    });
  };

  // Overpass and Photon are different services: the phases run side by side; the second pass
  // takes each place as soon as its bbox query has answered.
  const secondDone = secondPass ? secondPhase() : Promise.resolve();
  try {
    await Promise.all([bboxPhase(), searchPhase()]);
  } finally {
    second.close();
    await secondDone;
  }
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
      opts?: { signal?: AbortSignal; mode?: 'autocomplete' | 'submit'; near?: LatLon; limit?: number; zoom?: number; locationBiasScale?: number },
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

/**
 * Per-request timeout of the bulk queries: short, so a busy server is left for another one soon
 * (the failed batch is retried in halves; its places meanwhile get the text search).
 */
export const IMPORT_QUERY_TIMEOUT_MS = 15_000;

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

/**
 * The import's lookup over `@triangulair/osm`. `timeoutMs`: per-request timeout of the bulk queries
 * (default `IMPORT_QUERY_TIMEOUT_MS`; the app's patient second try of the places not checked waits
 * longer).
 */
export function osmLookupFromClient(client: OsmClientLike, opts: { timeoutMs?: number } = {}): OsmLookup {
  const timeoutMs = opts.timeoutMs ?? IMPORT_QUERY_TIMEOUT_MS;
  const search = client.search;
  const overpass = client.overpass;
  return {
    async inBBox(bbox, signal) {
      return toCandidates(await overpass.inBBox(bbox, { limit: 500, ...(signal && { signal }) }));
    },
    ...(overpass.inBBoxes && {
      async inBBoxes(bboxes: BBoxLike[], o: { signal?: AbortSignal; lane?: number }) {
        const r = await overpass.inBBoxes!(bboxes, { timeoutMs, ...(o.lane !== undefined && { lane: o.lane }), ...(o.signal && { signal: o.signal }) });
        return { candidates: toCandidates(r.places), truncated: r.truncated };
      },
    }),
    ...(search && {
      async search(q: string, o: { near?: LatLon; signal?: AbortSignal }) {
        // Photon only ("autocomplete" mode): Nominatim's policy discourages bulk geocoding.
        // Near a point: biased to it (zoom 16), distance counting more than fame.
        const r = await search.search(q, {
          mode: 'autocomplete',
          limit: 8,
          ...(o.near && { near: o.near, zoom: 16, locationBiasScale: 0.2 }),
          ...(o.signal && { signal: o.signal }),
        });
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
