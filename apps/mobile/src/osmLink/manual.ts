/**
 * Linking one of my places to an OpenStreetMap object by hand, when the automatic matching missed
 * it ("Link to OpenStreetMap…" on the card, "Pick on the map" / "Search another name" in the
 * one-by-one review):
 *
 * - picked on the map: a place of the base map tapped, named or not (its OSM reference from the
 *   tile; when the tile has none, found again around the tapped point by its name, `resolveTapped`,
 *   or, drawn without a name, by its position and category, `resolveUnnamed`), or one of
 *   the OpenStreetMap places within `PICK_RADIUS_M` listed under the map;
 * - searched by another name: a free text, searched around my place (Overpass, accents and case
 *   ignored, then Photon), the results with their distance (`mergePicks`, `queryMatches`);
 * - linked as the other links (`linkByHand`: my tags, comment, status, rating, photos and lists
 *   stay; the position becomes OpenStreetMap's), my name kept as the name shown when I choose so
 *   (`nameChoiceOf`), remembered on this device as a link made by hand (review.ts
 *   `recordManualLink`: "Unlink" and the check of my links work; never questioned again).
 *
 * Pure, unit-tested; the screens pass the network answers in.
 */
import { haversineM, shownName, type DataStore, type PlaceRecord } from '@triangulair/data';
import { localityNamesOf, scoreCandidate, type OsmCandidate } from '@triangulair/import';
import { categoryForTag } from '@triangulair/osm';

import type { Candidate } from '../places/add';
import type { BasePoi } from '../places/basePoi';
import { categoryLabel, type Translator } from '../places/card';
import { snapshotFor, toImported, type LinkCandidate } from './match';
import type { LinkRecord } from './review';

/** "Pick on the map": the OpenStreetMap places listed under the map, this far from my place (m). */
export const PICK_RADIUS_M = 150;
/** "Search another name": how far around my place (m). */
export const MANUAL_SEARCH_RADIUS_M = 2000;
/** A tapped place of the base map without an OSM reference: found again by its name this close to the tap (m). */
export const RESOLVE_RADIUS_M = 80;

/** A tapped place of the base map drawn without a name: the OSM object of its category this close to its point (m). */
export const UNNAMED_RESOLVE_RADIUS_M = 25;

/** `amenity=cafe` → `{ key: 'amenity', value: 'cafe' }` (null when not of this form). */
export function tagOf(osmCategory: string | null | undefined): { key: string; value: string } | null {
  const m = /^([a-z_:]+)=([a-z0-9_;:-]+)$/.exec(osmCategory ?? '');
  return m ? { key: m[1]!, value: m[2]! } : null;
}

/** The label of an OSM place without a name: "Unnamed café" / "Café sans nom" (its category, localized). */
export function unnamedLabel(osmCategory: string | null | undefined, tr: Translator): string {
  const tag = tagOf(osmCategory);
  const id = tag ? categoryForTag(tag.key, tag.value) : null;
  const raw = id && id !== 'other' ? categoryLabel(id, tr) : tag ? tag.value.replace(/_/g, ' ') : null;
  if (!raw) return tr.t('manualLink.unnamedPlace');
  const category = tr.locale.startsWith('en') ? raw.toLowerCase() : raw.charAt(0).toUpperCase() + raw.slice(1);
  return tr.t('manualLink.unnamed', { category });
}

/**
 * A tapped place of the base map drawn without a name (and without an OSM reference in its tile):
 * the OSM object of the same category (`key=value`; any place when the tile tells none) nearest its
 * point within `UNNAMED_RESOLVE_RADIUS_M`, those without a name first (it is drawn without one).
 * Found by position, never by name; null when there is none.
 */
export function resolveUnnamed(poi: Pick<BasePoi, 'lat' | 'lon' | 'osmCategory'>, found: readonly Pickable[]): Pickable | null {
  const tag = tagOf(poi.osmCategory);
  const same = (c: Pickable) => !tag || c.osmCategory === poi.osmCategory || c.tags?.[tag.key] === tag.value;
  const near = found
    .filter((c) => c.ref && same(c))
    .map((c) => ({ c, d: haversineM(poi, c), named: c.name.trim() ? 1 : 0 }))
    .filter((x) => x.d <= UNNAMED_RESOLVE_RADIUS_M)
    .sort((a, b) => a.named - b.named || a.d - b.d);
  return near[0]?.c ?? null;
}

/** Lower case, no accents, letters and digits only, single spaces (`L’Odéon-10` → `l odeon 10`). */
export function foldText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Every name of a candidate: its name, the tile's other names, the OSM name tags. */
export function namesOfCandidate(c: Pick<Candidate, 'name' | 'names' | 'tags'> & { variants?: Record<string, string> }): string[] {
  const out = [c.name, ...Object.values(c.names ?? {}), ...Object.values(c.variants ?? {})];
  for (const [k, v] of Object.entries(c.tags ?? {})) if (/^(name(:.+)?|int_name|alt_name|official_name|short_name|old_name|loc_name)$/.test(k)) out.push(v);
  return [...new Set(out.filter((n) => typeof n === 'string' && n.trim()))];
}

/** Each word of the search text is in one of the names (accents, case and punctuation ignored). */
export function queryMatches(query: string, names: readonly string[]): boolean {
  const words = foldText(query).split(' ').filter(Boolean);
  if (words.length === 0) return false;
  const folded = names.map(foldText);
  return folded.some((n) => words.every((w) => n.includes(w)));
}

const keyOf = (c: Candidate) => (c.ref ? `${c.ref.type}/${c.ref.id}` : c.key);

/**
 * The places found (base map, Overpass, Photon), each once (the first answer of an OSM object wins,
 * completed by the tags another gives), with their distance from my place, only OSM objects within
 * `radiusM`. With a search text: those whose names hold it first, each group nearest first.
 */
export function mergePicks(lists: readonly (readonly Pickable[])[], at: { lat: number; lon: number }, o: { radiusM: number; query?: string }): Pickable[] {
  const byKey = new Map<string, Pickable>();
  for (const list of lists) {
    for (const c of list) {
      if (!c.ref || !c.name.trim()) continue;
      const k = keyOf(c);
      const cur = byKey.get(k);
      if (!cur) byKey.set(k, { ...c, distance: Math.round(haversineM(at, c)) });
      else if (!cur.tags && c.tags) byKey.set(k, { ...cur, tags: c.tags, address: cur.address ?? c.address, osmCategory: cur.osmCategory ?? c.osmCategory });
    }
  }
  const all = [...byKey.values()].filter((c) => (c.distance ?? Infinity) <= o.radiusM);
  const rank = (c: Pickable) => (o.query && !queryMatches(o.query, namesOfCandidate(c)) ? 1 : 0);
  return all.sort((a, b) => rank(a) - rank(b) || (a.distance ?? 0) - (b.distance ?? 0));
}

/**
 * A tapped place of the base map whose tile gives no OSM reference: the OSM object of the same name
 * (accents and case ignored; or a name holding it) nearest the tapped point, within
 * `RESOLVE_RADIUS_M`; null when there is none.
 */
export function resolveTapped(poi: Pick<BasePoi, 'name' | 'lat' | 'lon'>, found: readonly Pickable[]): Pickable | null {
  const name = foldText(poi.name);
  if (!name) return null;
  const near = found
    .filter((c) => c.ref)
    .map((c) => ({ c, d: haversineM(poi, c), names: namesOfCandidate(c).map(foldText) }))
    .filter((x) => x.d <= RESOLVE_RADIUS_M);
  const exact = near.filter((x) => x.names.includes(name));
  const partial = near.filter((x) => x.names.some((n) => n.includes(name) || (n.length >= 3 && name.includes(n))));
  const best = (exact.length > 0 ? exact : partial).sort((a, b) => a.d - b.d)[0];
  return best ? best.c : null;
}

/** A place picked as the candidate to link (its similarity to my name, the words in common, its distance). */
export type Pickable = Candidate & { variants?: Record<string, string> };

export function pickOf(place: Pick<PlaceRecord, 'id' | 'name' | 'myName' | 'lat' | 'lon' | 'category' | 'address'>, c: Pickable, isMine: (placeId: string) => boolean = () => false): LinkCandidate | null {
  if (!c.ref) return null;
  const osm: OsmCandidate = {
    ref: c.ref,
    name: c.name,
    lat: c.lat,
    lon: c.lon,
    category: c.osmCategory,
    ...(c.address && { address: c.address }),
    ...(c.tags && { tags: c.tags }),
  };
  // Scored with my name (a renamed OSM place: my name for it).
  const mine = toImported({ ...place, name: shownName(place) });
  // A place of the base map: its names in other languages (the tile's) count too.
  const extra = { ...c.names, ...c.variants };
  const s = scoreCandidate(mine, Object.keys(extra).length > 0 ? { ...osm, tags: { name: c.name, ...extra, ...c.tags } } : osm);
  const localities = localityNamesOf(osm);
  return {
    ref: c.ref,
    name: c.name,
    lat: c.lat,
    lon: c.lon,
    category: c.osmCategory,
    ...(c.address && { address: c.address }),
    ...(c.tags && { tags: c.tags }),
    similarity: Math.round(s.similarity * 100) / 100,
    distanceM: Math.round(haversineM(place, c)),
    ...(isMine(`osm:${c.ref.type}/${c.ref.id}`) && { alreadyMine: true }),
    ...(s.shared && s.shared.length > 0 && { shared: s.shared }),
    ...(s.nearby && { nearby: true as const }),
    ...(localities.length > 0 && { localities }),
  };
}

/** My name for the place against the OSM one: whether to offer "Keep my name" (the default when they differ). */
export interface NameChoice {
  /** My name for it (a place of my own: its name; an OSM place: my custom name, if any). */
  mine: string | null;
  osm: string;
  /** The names differ (accents, case and punctuation aside): the choice is offered. */
  differ: boolean;
  /** The OSM place has no name: my name stays, no choice offered. */
  unnamed?: true;
}

export function nameChoiceOf(place: Pick<PlaceRecord, 'osmType' | 'name' | 'myName'>, osmName: string, unnamed = false): NameChoice {
  if (unnamed) return { mine: shownName(place), osm: '', differ: false, unnamed: true };
  const mine = place.osmType ? place.myName?.trim() || null : place.name.trim() || null;
  return { mine, osm: osmName, differ: mine !== null && foldText(mine) !== foldText(osmName) };
}

/**
 * The custom name my save gets after the link: mine when I keep it (and it differs), else none.
 * An OSM place without a name takes my name as its own (`snapshotFor`): no custom name needed.
 */
export function customNameAfter(choice: NameChoice, keepMine: boolean): string | null {
  return choice.differ && keepMine ? choice.mine : null;
}

/**
 * Links my save to this OSM object, in one change of my document: my tags, comment, status,
 * rating, photos and lists stay, the position and identity become the OSM object's; my custom name
 * is set (or cleared, `null`). Works for a place of my own and for a save already on another OSM
 * place (the link changed). The OSM tags it came with fill the card's cache. Returns the place id
 * my save is on now (null: nothing to do, already on it or no longer mine).
 */
export function linkByHand(store: DataStore, from: PlaceRecord, to: LinkCandidate, customName: string | null, now: number = Date.now()): string | null {
  const save = store.repo.getMySaveForPlace(from.id);
  if (!save || save.deletedAt !== null) return null;
  if (from.osmType === to.ref.type && from.osmId === to.ref.id) return null;
  const id = store.change((tx) => {
    const id = tx.relinkSave(from.id, snapshotFor(from, to));
    // My name: kept as the name shown, or the OSM one (a custom name carried over is cleared).
    if (customName !== null || from.osmType) tx.updateSave(id, { customName });
    return id;
  }, 'link to OpenStreetMap by hand');
  const tags = to.tags;
  if (tags && store.repo.getPlace(id)) {
    store.repo.updatePlaceOsmData(id, {
      osmTags: tags,
      openingHours: tags.opening_hours ?? null,
      address: to.address ?? null,
      website: tags.website ?? tags['contact:website'] ?? null,
      phone: tags.phone ?? tags['contact:phone'] ?? null,
      osmSyncedAt: now,
    });
  }
  return id;
}

/** What this device remembers of a link made by hand (review.ts `recordManualLink`). */
export function manualLinkRecord(from: PlaceRecord, to: string, c: LinkCandidate, via: LinkRecord['via'], at: number): LinkRecord & { to: string } {
  return {
    to,
    from: { id: from.id, name: shownName(from), lat: from.lat, lon: from.lon, category: from.category },
    osmName: c.name,
    at,
    auto: false,
    via,
    manual: true,
    ...(c.localities && c.localities.length > 0 && { localities: c.localities }),
  };
}

/** A place of the base map as a pick (its names in other languages kept for the matching). */
export function poiPickable(p: BasePoi, base: Candidate): Pickable {
  return p.variants ? { ...base, variants: p.variants } : base;
}

/** Overpass's bbox for "Search another name": a square around my place, within the server's area limit. */
export function searchBBox(at: { lat: number; lon: number }, radiusM: number, maxDeg2 = 0.00055): { south: number; west: number; north: number; east: number } {
  const cos = Math.max(0.2, Math.cos((at.lat * Math.PI) / 180));
  const fit = (111_320 * Math.sqrt(maxDeg2 * cos)) / 2;
  const r = Math.min(radiusM, fit);
  const dLat = r / 111_320;
  const dLon = r / (111_320 * cos);
  return { south: at.lat - dLat, north: at.lat + dLat, west: at.lon - dLon, east: at.lon + dLon };
}
