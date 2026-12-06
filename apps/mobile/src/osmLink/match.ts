/**
 * "Link to OpenStreetMap" in bulk: my places that are not linked to an OSM object, matched with the
 * import's engine (`matchPlaces`: POIs of small bboxes batched into a few Overpass queries on
 * three servers, classified by name and distance as each batch answers, then a Photon search by
 * name for the places not found), completed by the base map's places already loaded on the device
 * (tiles) and the cells kept from earlier runs, then sorted into
 *
 * - confident: one clear match, linkable at once ("Link the N confident matches");
 * - doubtful: several candidates, or one doubtful, or an OSM place already in my places;
 * - none: nothing on OpenStreetMap close enough with a similar name;
 * - failed: the servers could not be asked (offline): try again later.
 *
 * Linking is `relinkSave` (my tags, comment, status, rating, photos and lists stay; the position and
 * the name become OSM's), for every chosen place in one change of my document, undone in one too.
 * Pure, unit-tested; the screen passes the lookup and the tiles in.
 */
import {
  haversineM,
  type DataStore,
  type OsmType,
  type PlaceRecord,
  type PlaceSnapshotInput,
} from '@triangulair/data';
import { MATCH_RULES, classify, matchPlaces, type BBoxLike, type CellCache, type ImportedPlace, type MatchOptions, type MatchOutcome, type OsmCandidate, type OsmLookup, type ScoredCandidate } from '@triangulair/import';

import type { BasePoi } from '../places/basePoi';

export type MatchKind = 'confident' | 'doubtful' | 'none' | 'failed';

/** A possible OSM place for one of mine (what the review shows, what a link writes). */
export interface LinkCandidate {
  ref: { type: OsmType; id: number };
  name: string;
  lat: number;
  lon: number;
  /** `key=value`. */
  category: string | null;
  address?: string;
  /** Raw OSM tags (only in memory: not persisted with the review). */
  tags?: Record<string, string>;
  /** 0 to 1. */
  similarity: number;
  /** Meters from my place. */
  distanceM: number;
  /** This OSM place is already in my places: linking would merge the two saves. */
  alreadyMine?: boolean;
}

/** One of my places and what OpenStreetMap has for it; `candidates[0]` is the suggestion. */
export interface PlaceMatch {
  placeId: string;
  name: string;
  lat: number;
  lon: number;
  kind: MatchKind;
  candidates: LinkCandidate[];
}

export interface MatchSummary {
  total: number;
  confident: number;
  doubtful: number;
  none: number;
  failed: number;
}

/** My places that can be linked: saved by me (not in the trash), points not linked to OSM. */
export function linkablePlaces(
  places: readonly (PlaceRecord | null)[],
  opts: { kept?: ReadonlySet<string> } = {},
): PlaceRecord[] {
  return places.filter(
    (p): p is PlaceRecord => !!p && !p.osmType && p.kind === 'place' && p.geometry.type === 'Point' && !opts.kept?.has(p.id),
  );
}

/** One of my places as the import engine's input. */
export function toImported(p: Pick<PlaceRecord, 'id' | 'name' | 'lat' | 'lon' | 'category' | 'address'>): ImportedPlace {
  return {
    key: p.id,
    name: p.name,
    lat: p.lat,
    lon: p.lon,
    tags: [],
    ids: {},
    ...(p.category && { category: p.category }),
    ...(p.address && { address: p.address }),
  };
}

/** A place of the base map as a candidate of the engine (only those with an OSM reference). */
export function tileCandidate(p: BasePoi): OsmCandidate | null {
  if (!p.ref || !p.name.trim()) return null;
  return { ref: { type: p.ref.type, id: p.ref.id }, name: p.name, lat: p.lat, lon: p.lon, category: p.osmCategory };
}

const refKey = (r: { type: string; id: number }) => `${r.type}/${r.id}`;
const inBox = (b: BBoxLike, c: { lat: number; lon: number }) => c.lat >= b.south && c.lat <= b.north && c.lon >= b.west && c.lon <= b.east;

/**
 * The network lookup completed by the tiles' places: those in the asked bboxes that the answer
 * lacks are added (a failure of the network stays a failure: see `findMatches`).
 */
export function withTiles(lookup: OsmLookup | null, tiles: readonly OsmCandidate[]): OsmLookup | null {
  if (tiles.length === 0 || !lookup) return lookup;
  const merge = (net: OsmCandidate[], boxes: readonly BBoxLike[]) => {
    const seen = new Set(net.map((c) => refKey(c.ref)));
    return [...net, ...tiles.filter((c) => !seen.has(refKey(c.ref)) && boxes.some((b) => inBox(b, c)))];
  };
  return {
    async inBBox(bbox, signal) {
      return merge(await lookup.inBBox(bbox, signal), [bbox]);
    },
    ...(lookup.inBBoxes && {
      async inBBoxes(bboxes: BBoxLike[], o: { signal?: AbortSignal; lane?: number }) {
        const r = await lookup.inBBoxes!(bboxes, o);
        return { candidates: merge(r.candidates, bboxes), truncated: r.truncated };
      },
    }),
    // The second pass (Photon) goes to the network as is.
    ...(lookup.search && { search: lookup.search.bind(lookup) }),
  };
}

function lite(c: ScoredCandidate, isMine: (placeId: string) => boolean): LinkCandidate {
  return {
    ref: c.ref,
    name: c.name,
    lat: c.lat,
    lon: c.lon,
    category: c.category,
    ...(c.address && { address: c.address }),
    ...(c.tags && { tags: c.tags }),
    similarity: Math.round(c.similarity * 100) / 100,
    distanceM: Math.round(c.distanceM ?? 0),
    ...(isMine(`osm:${c.ref.type}/${c.ref.id}`) && { alreadyMine: true }),
  };
}

/** What the engine said about one place, in the tool's terms. */
export function matchOf(p: Pick<PlaceRecord, 'id' | 'name' | 'lat' | 'lon'>, o: MatchOutcome | undefined, isMine: (placeId: string) => boolean = () => false): PlaceMatch {
  const base = { placeId: p.id, name: p.name, lat: p.lat, lon: p.lon };
  if (!o) return { ...base, kind: 'failed', candidates: [] };
  const candidates = o.candidates.map((c) => lite(c, isMine));
  switch (o.kind) {
    case 'matched': {
      const best = lite(o.best, isMine);
      const rest = candidates.filter((c) => refKey(c.ref) !== refKey(best.ref));
      // Merging two of my saves is never automatic.
      return { ...base, kind: best.alreadyMine ? 'doubtful' : 'confident', candidates: [best, ...rest] };
    }
    case 'ambiguous':
      return { ...base, kind: 'doubtful', candidates };
    case 'manual':
      return { ...base, kind: o.lookupFailed ? 'failed' : 'none', candidates };
    default:
      return { ...base, kind: 'failed', candidates };
  }
}

export interface FindOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Each place's match as soon as it is known (it may come again, improved, after the second pass). */
  onMatch?: (m: PlaceMatch, final: boolean) => void;
  /** A request failed or succeeded (the status line: "servers busy, retrying…"). */
  onLookupError?: (error: unknown, what: 'bbox' | 'search') => void;
  onLookupOk?: (what: 'bbox' | 'search') => void;
  /** Is this place id one of my saves? (an OSM place already mine is never linked automatically) */
  isMine?: (placeId: string) => boolean;
  /** The base map's places loaded on the device. */
  tiles?: readonly BasePoi[];
  /** Search radius, meters (default: the import's). */
  radiusM?: number;
  /** The OSM places of the cells asked before (kept on the device). */
  cache?: CellCache;
  /** The engine's batching (tests). */
  batching?: Pick<MatchOptions, 'maxBBoxesPerRequest' | 'concurrency'>;
}

/**
 * Matches my places with the import engine, completed by the tiles. When the network could not
 * be asked for a place, the tiles alone may still give it a match (an OSM object all the same);
 * without one it stays "failed" (the tiles only hold the notable places). Order of the input.
 * Progressive: `onMatch` tells each place as soon as its batch has answered.
 */
export async function findMatches(places: readonly PlaceRecord[], lookup: OsmLookup | null, opts: FindOptions = {}): Promise<PlaceMatch[]> {
  const tiles = (opts.tiles ?? []).map(tileCandidate).filter((c): c is OsmCandidate => c !== null);
  const radius = opts.radiusM ?? MATCH_RULES.maxDistanceM;
  const byId = new Map(places.map((p) => [p.id, p]));
  const resolve = (p: PlaceRecord, o: MatchOutcome | undefined): PlaceMatch => {
    if ((!o || (o.kind === 'manual' && o.lookupFailed)) && tiles.length > 0) {
      const local = classify(toImported(p), tiles, radius);
      if (local.kind !== 'manual') o = local;
    }
    return matchOf(p, o, opts.isMine);
  };
  const outcomes = await matchPlaces(places.map(toImported), withTiles(lookup, tiles), {
    ...opts.batching,
    ...(opts.signal && { signal: opts.signal }),
    ...(opts.onProgress && { onProgress: opts.onProgress }),
    ...(opts.onLookupError && { onLookupError: opts.onLookupError }),
    ...(opts.onLookupOk && { onLookupOk: opts.onLookupOk }),
    ...(opts.cache && { cache: opts.cache }),
    ...(opts.onMatch && {
      onOutcome: (key: string, o: MatchOutcome, final: boolean) => {
        const p = byId.get(key);
        if (p) opts.onMatch!(resolve(p, o), final);
      },
    }),
    radiusM: radius,
  });
  return places.map((p) => resolve(p, outcomes.get(p.id)));
}

export function summarize(matches: readonly PlaceMatch[]): MatchSummary {
  const s: MatchSummary = { total: matches.length, confident: 0, doubtful: 0, none: 0, failed: 0 };
  for (const m of matches) s[m.kind]++;
  return s;
}

/** The place my save becomes on OpenStreetMap: its identity, name, category and position. */
export function snapshotFor(from: Pick<PlaceRecord, 'category'>, c: LinkCandidate): PlaceSnapshotInput {
  return {
    osm: c.ref,
    name: c.name,
    category: c.category ?? from.category,
    geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
  };
}

/** One link to make: my place (as it is now, for the undo) and the OSM place it becomes. */
export interface LinkChoice {
  from: PlaceRecord;
  to: LinkCandidate;
}

/** What `applyLinks` did, for its undo. */
export interface LinkBatch {
  links: { from: PlaceRecord; to: string; name: string }[];
}

/**
 * Links each chosen place to its OSM place, all in one change of my document (one undo, one
 * publication). A place already linked, or no longer mine, is skipped. The OSM tags a candidate
 * came with fill the card's cache at once (hours, address, website, phone).
 */
export function applyLinks(store: DataStore, choices: readonly LinkChoice[], now: number = Date.now()): LinkBatch {
  const live = choices.filter((c) => {
    const s = store.repo.getMySaveForPlace(c.from.id);
    return !!s && s.deletedAt === null && !c.from.osmType;
  });
  const links = store.change(
    (tx) => live.map((c) => ({ from: c.from, to: tx.relinkSave(c.from.id, snapshotFor(c.from, c.to)), name: c.to.name })),
    'link to OpenStreetMap',
  );
  live.forEach((c, i) => {
    const tags = c.to.tags;
    const id = links[i]!.to;
    if (!tags || !store.repo.getPlace(id)) return;
    store.repo.updatePlaceOsmData(id, {
      osmTags: tags,
      openingHours: tags.opening_hours ?? null,
      address: c.to.address ?? null,
      website: tags.website ?? tags['contact:website'] ?? null,
      phone: tags.phone ?? tags['contact:phone'] ?? null,
      osmSyncedAt: now,
    });
  });
  return { links };
}

/** Undoes a batch of links in one change: each save goes back to its own point, as it was. */
export function undoLinks(store: DataStore, batch: LinkBatch): number {
  const back = batch.links.filter((l) => {
    const s = store.repo.getMySaveForPlace(l.to);
    return !!s && s.deletedAt === null;
  });
  store.change((tx) => back.forEach((l) => tx.relinkSave(l.to, l.from)), 'undo link to OpenStreetMap');
  return back.length;
}

/** The confident matches as links to make. */
export function confidentChoices(matches: readonly PlaceMatch[], placeOf: (id: string) => PlaceRecord | null): LinkChoice[] {
  const out: LinkChoice[] = [];
  for (const m of matches) {
    const from = placeOf(m.placeId);
    const to = m.candidates[0];
    if (m.kind === 'confident' && from && to) out.push({ from, to });
  }
  return out;
}

/** Distance between my place and a candidate, meters (when not given). */
export function distanceTo(p: { lat: number; lon: number }, c: { lat: number; lon: number }): number {
  return Math.round(haversineM(p, c));
}

/** The reads `placesInScope` needs (a Repository satisfies it). */
export interface PlaceReader {
  queryPlaces(q: { source: 'mine' }): { id: string }[];
  getPlace(id: string): PlaceRecord | null;
  getMySaveForPlace(id: string): { deletedAt: number | null } | null;
}

/**
 * My places the tool works on: the selected ones (place ids), or all of mine; only those I save
 * (not in the trash) that are points not linked to OpenStreetMap, minus the ones I keep as mine.
 */
export function placesInScope(repo: PlaceReader, ids: readonly string[] | null, kept: ReadonlySet<string> = new Set()): PlaceRecord[] {
  const list = ids ?? repo.queryPlaces({ source: 'mine' }).map((h) => h.id);
  const mine = list.filter((id) => {
    const s = repo.getMySaveForPlace(id);
    return !!s && s.deletedAt === null;
  });
  return linkablePlaces(
    [...new Set(mine)].map((id) => repo.getPlace(id)),
    { kept },
  );
}
