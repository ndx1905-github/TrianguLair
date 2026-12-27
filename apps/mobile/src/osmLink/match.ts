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
 * the name become OSM's), for every chosen place in one change of my document, undone in one too
 * (or place by place). A link can be undone later too (`unlinkPlaces`): my save goes back to its
 * own point, at its former position and with my name when this device remembers them.
 * Pure, unit-tested; the screen passes the lookup and the tiles in.
 */
import {
  haversineM,
  isLocalPlaceId,
  newLocalPlaceId,
  shownName,
  type DataStore,
  type OsmType,
  type PlaceRecord,
  type PlaceSnapshotInput,
} from '@triangulair/data';
import { MATCH_RULES, classify, localitiesOfHits, localityNamesOf, matchPlaces, searchTextOf, type BBoxLike, type CellCache, type ImportedPlace, type MatchOptions, type MatchOutcome, type OsmCandidate, type OsmLookup, type ScoredCandidate } from '@triangulair/import';

import type { BasePoi } from '../places/basePoi';
import type { LinkRecord } from './review';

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
  /** The distinctive words both names hold (the reason it is proposed). */
  shared?: string[];
  /** No distinctive word in common: only a place nearby, not a name match. */
  nearby?: true;
  /** The localities it tells (`addr:city`, `addr:suburb`…): kept without its tags, to check a link later. */
  localities?: string[];
  /** No name on OpenStreetMap: `name` is only a label ("Unnamed café"); linked, my place keeps my name. */
  unnamed?: true;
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

/**
 * My places that can be linked: saved by me (not in the trash), points not linked to OSM. With
 * `kept`, without the places I keep as mine: those of this device's review and those I marked
 * "not on OpenStreetMap" (my save's `osmAbsentAt`, synced: never proposed again on any device).
 */
export function linkablePlaces(
  places: readonly (PlaceRecord | null)[],
  opts: { kept?: ReadonlySet<string> } = {},
): PlaceRecord[] {
  return places.filter(
    (p): p is PlaceRecord =>
      !!p && !p.osmType && p.kind === 'place' && p.geometry.type === 'Point' && !(opts.kept && (opts.kept.has(p.id) || !!p.osmAbsentAt)),
  );
}

/** The places I keep as mine: this device's review, and those marked "not on OpenStreetMap" (synced). */
export function keptIds(reviewKept: readonly string[], places: readonly Pick<PlaceRecord, 'id' | 'osmAbsentAt'>[]): string[] {
  return [...new Set([...reviewKept, ...places.filter((p) => !!p.osmAbsentAt).map((p) => p.id)])];
}

/**
 * "Not on OpenStreetMap" on my saves (or no longer, `on` false: proposed again), in one change of
 * my document: synced to my devices, the automatic matching never proposes them again. A public
 * place: `personal` is set to false (decided: Google link, existence "Not on OpenStreetMap", may be
 * added to it), unless I chose "Personal place" for it (personal.ts). Before 0.9.0-beta.64 this
 * answer also made it a personal place.
 */
export function markNotOnOsm(store: DataStore, placeIds: readonly string[], on: boolean, now: number = Date.now()): number {
  const live = placeIds.filter((id) => {
    const s = store.repo.getMySaveForPlace(id);
    return !!s && s.deletedAt === null && !!s.osmAbsentAt !== on;
  });
  if (live.length === 0) return 0;
  store.change((tx) => {
    for (const id of live) {
      const s = store.repo.getMySaveForPlace(id)!;
      tx.updateSave(id, on ? { osmAbsentAt: now, ...(s.personal !== true && { personal: false }) } : { osmAbsentAt: null });
    }
  }, on ? 'not on OpenStreetMap' : 'proposed again on OpenStreetMap');
  return live.length;
}

/**
 * "Personal place" (`on`) on my saves: `personal` true, and "not on OpenStreetMap" so the matching
 * never proposes them again. `on` false, the card's "It is a public place": `personal` false and
 * proposed again on OpenStreetMap (`clearAbsent`, default) or still not on it (the list of personal
 * places: answered "Not on OpenStreetMap" in a review before 0.9.0-beta.64). One change, synced.
 */
export function markPersonal(store: DataStore, placeIds: readonly string[], on: boolean, opts: { clearAbsent?: boolean; now?: number } = {}): number {
  const now = opts.now ?? Date.now();
  const live = placeIds.filter((id) => {
    const s = store.repo.getMySaveForPlace(id);
    return !!s && s.deletedAt === null;
  });
  if (live.length === 0) return 0;
  store.change((tx) => {
    for (const id of live) {
      const s = store.repo.getMySaveForPlace(id)!;
      if (on) tx.updateSave(id, { personal: true, ...(!s.osmAbsentAt && { osmAbsentAt: now }) });
      else tx.updateSave(id, { personal: false, ...((opts.clearAbsent ?? true) && { osmAbsentAt: null }) });
    }
  }, on ? 'personal place' : 'public place');
  return live.length;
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
  // Its names in other languages (the tile's `name:xx`…): my name is compared with each of them.
  const names = { ...p.names, ...p.variants };
  return {
    ref: { type: p.ref.type, id: p.ref.id },
    name: p.name,
    lat: p.lat,
    lon: p.lon,
    category: p.osmCategory,
    ...(Object.keys(names).length > 0 && { tags: { name: p.name, ...names } }),
    fromBaseMap: true,
  };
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
    // A place of the base map's tags are only its names: not the OSM object's tags (the card's cache).
    ...(c.tags && !c.fromBaseMap && { tags: c.tags }),
    similarity: Math.round(c.similarity * 100) / 100,
    distanceM: Math.round(c.distanceM ?? 0),
    ...(isMine(`osm:${c.ref.type}/${c.ref.id}`) && { alreadyMine: true }),
    ...(c.shared && c.shared.length > 0 && { shared: c.shared }),
    ...(c.nearby && { nearby: true as const }),
    ...(localityNamesOf(c).length > 0 && { localities: localityNamesOf(c) }),
  };
}

/**
 * What the engine said about one place, in the tool's terms. Candidates I refused for this place
 * ("Not this one") are left out: a refused confident match leaves the others to check.
 */
export function matchOf(
  p: Pick<PlaceRecord, 'id' | 'name' | 'lat' | 'lon'>,
  o: MatchOutcome | undefined,
  isMine: (placeId: string) => boolean = () => false,
  refused: ReadonlySet<string> = new Set(),
): PlaceMatch {
  const base = { placeId: p.id, name: p.name, lat: p.lat, lon: p.lon };
  if (!o) return { ...base, kind: 'failed', candidates: [] };
  const candidates = o.candidates.filter((c) => !refused.has(refKey(c.ref))).map((c) => lite(c, isMine));
  if (o.kind === 'matched' && refused.has(refKey(o.best.ref))) {
    return { ...base, kind: candidates.some((c) => !c.nearby) ? 'doubtful' : 'none', candidates };
  }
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
  /** The candidates I refused for a place (`type/id`): never proposed again. */
  refused?: (placeId: string) => ReadonlySet<string>;
  /** The base map's places loaded on the device. */
  tiles?: readonly BasePoi[];
  /** Search radius, meters (default: the import's). */
  radiusM?: number;
  /** The OSM places of the cells asked before (kept on the device). */
  cache?: CellCache;
  /** The engine's batching (tests). */
  batching?: Pick<MatchOptions, 'maxBBoxesPerRequest' | 'concurrency' | 'searchConcurrency'>;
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
    return matchOf(p, o, opts.isMine, opts.refused?.(p.id));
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

/** A link candidate as the engine's input again (to classify it with others). */
const asOsm = (c: Omit<LinkCandidate, 'tags'> & { tags?: Record<string, string> }): OsmCandidate => ({
  ref: c.ref,
  name: c.name,
  lat: c.lat,
  lon: c.lon,
  category: c.category,
  ...(c.address && { address: c.address }),
  ...(c.tags && { tags: c.tags }),
});

/**
 * One place against the base map's places loaded on the device (no network), with the candidates
 * it already has: a match (confident or to check) when the tiles hold one, else null. The review
 * asks it when its small map has loaded the tiles around a place not found or not checked.
 */
export function matchWithTiles(
  p: PlaceRecord,
  tiles: readonly BasePoi[],
  prior: readonly (Omit<LinkCandidate, 'tags'> & { tags?: Record<string, string> })[] = [],
  o: { isMine?: (placeId: string) => boolean; refused?: ReadonlySet<string>; radiusM?: number } = {},
): PlaceMatch | null {
  const local = tiles.map(tileCandidate).filter((c): c is OsmCandidate => c !== null);
  if (local.length === 0) return null;
  const outcome = classify(toImported(p), [...prior.map(asOsm), ...local], o.radiusM ?? MATCH_RULES.maxDistanceM);
  if (outcome.kind !== 'matched' && outcome.kind !== 'ambiguous') return null;
  const m = matchOf(p, outcome, o.isMine, o.refused);
  return m.kind === 'confident' || m.kind === 'doubtful' ? m : null;
}

/** How far "Search by name" looks around my place (meters): farther than the bulk search. */
export const NAME_SEARCH_RADIUS_M = 2000;

/**
 * "Search by name" for one place not found: its name searched near it (Photon), the OSM places
 * found classified as in the bulk search but up to `NAME_SEARCH_RADIUS_M` away. Throws when the
 * search fails (the caller says so).
 */
export async function searchByName(
  p: PlaceRecord,
  lookup: OsmLookup,
  o: { signal?: AbortSignal; isMine?: (placeId: string) => boolean; refused?: ReadonlySet<string>; tiles?: readonly BasePoi[] } = {},
): Promise<PlaceMatch> {
  if (!lookup.search) throw new Error('search unavailable');
  const local = (o.tiles ?? []).map(tileCandidate).filter((c): c is OsmCandidate => c !== null);
  const imported = toImported(p);
  const hits = await lookup.search(searchTextOf(imported) ?? p.name, { near: { lat: p.lat, lon: p.lon }, ...(o.signal && { signal: o.signal }) });
  const pois: OsmCandidate[] = hits
    .filter((h) => h.kind === 'poi' && h.ref !== null)
    .map((h) => ({ ref: h.ref!, name: h.name, lat: h.lat, lon: h.lon, category: h.category, ...(h.address && { address: h.address }) }));
  const outcome = classify(imported, [...pois, ...local], MATCH_RULES.maxDistanceM, NAME_SEARCH_RADIUS_M, localitiesOfHits(hits));
  return matchOf(p, outcome, o.isMine, o.refused);
}

export function summarize(matches: readonly PlaceMatch[]): MatchSummary {
  const s: MatchSummary = { total: matches.length, confident: 0, doubtful: 0, none: 0, failed: 0 };
  for (const m of matches) s[m.kind]++;
  return s;
}

/** The place my save becomes on OpenStreetMap: its identity, name, category and position. */
export function snapshotFor(from: Pick<PlaceRecord, 'category' | 'name' | 'myName'>, c: LinkCandidate): PlaceSnapshotInput {
  return {
    osm: c.ref,
    // An OSM place without a name: mine (never the label shown for it).
    name: c.unnamed ? shownName(from) : c.name,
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
  /** `localities`: those the OSM place tells (to check the link later). */
  links: { from: PlaceRecord; to: string; name: string; localities?: string[] }[];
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
    (tx) =>
      live.map((c) => ({
        from: c.from,
        to: tx.relinkSave(c.from.id, snapshotFor(c.from, c.to)),
        name: c.to.unnamed ? shownName(c.from) : c.to.name,
        ...(c.to.localities && c.to.localities.length > 0 && { localities: c.to.localities }),
      })),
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

/** The match once this candidate is refused ("Not this one"): the others to check, or none. */
export function withoutCandidate(m: PlaceMatch, ref: { type: string; id: number }): PlaceMatch {
  const candidates = m.candidates.filter((c) => refKey(c.ref) !== refKey(ref));
  if (m.kind === 'failed') return { ...m, candidates };
  return { ...m, kind: candidates.some((c) => !c.nearby) ? 'doubtful' : 'none', candidates };
}

/** The confident matches as links to make (only the place ids given, when given: the ticked ones). */
export function confidentChoices(matches: readonly PlaceMatch[], placeOf: (id: string) => PlaceRecord | null, only?: ReadonlySet<string>): LinkChoice[] {
  const out: LinkChoice[] = [];
  for (const m of matches) {
    if (only && !only.has(m.placeId)) continue;
    const from = placeOf(m.placeId);
    const to = m.candidates[0];
    if (m.kind === 'confident' && from && to) out.push({ from, to });
  }
  return out;
}

/** The links of a batch as this device remembers them (review.ts `recordLinks`). */
export function linkRecordsOf(
  batch: LinkBatch,
  o: { auto: boolean; via: LinkRecord['via']; at: number },
): (LinkRecord & { to: string })[] {
  return batch.links.map((l) => ({
    to: l.to,
    from: { id: l.from.id, name: shownName(l.from), lat: l.from.lat, lon: l.from.lon, category: l.from.category },
    osmName: l.name,
    at: o.at,
    auto: o.auto,
    via: o.via,
    ...(l.localities && { localities: l.localities }),
  }));
}

/** The links an import made (its report), as this device remembers them. */
export function importLinkRecords(
  repo: { getPlace(id: string): PlaceRecord | null },
  report: { at: number; osmLinks?: { placeId: string; name: string; lat?: number; lon?: number; auto: boolean }[] },
): (LinkRecord & { to: string })[] {
  return (report.osmLinks ?? []).map((l) => {
    const p = repo.getPlace(l.placeId);
    return {
      to: l.placeId,
      from: { id: '', name: l.name, ...(l.lat !== undefined && l.lon !== undefined && { lat: l.lat, lon: l.lon }), ...(p && { category: p.category }) },
      osmName: p?.osmTags?.name ?? p?.name ?? l.name,
      at: report.at,
      auto: l.auto,
      via: 'import' as const,
    };
  });
}

/** One link to undo after the fact: my save on an OSM place, and what this device remembers of it. */
export interface UnlinkChoice {
  placeId: string;
  /** My place before the link, when this device remembers it. */
  before?: LinkRecord['from'];
}

/** What `unlinkPlaces` did, for its undo: the OSM place each save was on, and its own point now. */
export interface UnlinkBatch {
  unlinks: { from: PlaceRecord; to: string }[];
}

/**
 * Undoes links after the fact, in one change: each save leaves its OSM place for its own point (my
 * tags, comment, status, rating, photos and lists stay), at its former position and with my name
 * for it when known, else where the OSM place is, with my name for it or the place's.
 */
export function unlinkPlaces(store: DataStore, choices: readonly UnlinkChoice[], newId: () => string = newLocalPlaceId): UnlinkBatch {
  const live = choices
    .map((c) => ({ c, place: store.repo.getPlace(c.placeId), save: store.repo.getMySaveForPlace(c.placeId) }))
    .filter((x): x is typeof x & { place: PlaceRecord } => !!x.place && !!x.place.osmType && !!x.save && x.save.deletedAt === null);
  const unlinks = store.change(
    (tx) =>
      live.map(({ c, place }) => {
        const b = c.before;
        // The former point's id again, unless it is in use (a save of mine is on it).
        const free = (id: string) => isLocalPlaceId(id) && !store.repo.getMySaveForPlace(id);
        const id = b && free(b.id) ? b.id : newId();
        const at = b && b.lat !== undefined && b.lon !== undefined ? { lat: b.lat, lon: b.lon } : { lat: place.lat, lon: place.lon };
        const to = tx.relinkSave(place.id, {
          id,
          name: b?.name || shownName(place),
          category: b?.category ?? place.category,
          kind: 'place',
          geometry: { type: 'Point', coordinates: [at.lon, at.lat] },
        });
        return { from: place, to };
      }),
    'unlink from OpenStreetMap',
  );
  return { unlinks };
}

/** Undoes `unlinkPlaces`: each save back on its OSM place. */
export function undoUnlinks(store: DataStore, batch: UnlinkBatch): number {
  const back = batch.unlinks.filter((u) => {
    const s = store.repo.getMySaveForPlace(u.to);
    return !!s && s.deletedAt === null;
  });
  store.change((tx) => back.forEach((u) => tx.relinkSave(u.to, u.from)), 'undo unlink from OpenStreetMap');
  return back.length;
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
export function placesInScope(repo: PlaceReader, ids: readonly string[] | null, kept?: ReadonlySet<string>): PlaceRecord[] {
  const list = ids ?? repo.queryPlaces({ source: 'mine' }).map((h) => h.id);
  const mine = list.filter((id) => {
    const s = repo.getMySaveForPlace(id);
    return !!s && s.deletedAt === null;
  });
  return linkablePlaces(
    [...new Set(mine)].map((id) => repo.getPlace(id)),
    kept ? { kept } : {},
  );
}
