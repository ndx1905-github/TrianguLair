/**
 * What I contribute to a community map (spec "Community maps" > "What I contribute"): on any map I
 * contribute to, whoever created it, either "My places matching a filter" (a saved filter: tags,
 * categories, status, price, zones, like a filter list) or "Selected by hand". It is mine only:
 * kept in my community entry of that map (`contrib` key of my document, crdt/community.ts), so it
 * follows me on all my devices through my vault, and it is never published in the map's feed.
 *
 * With a filter, the places of mine matching it now and not in the map yet are offered ("N of your
 * places match and are not in the map yet — Add"), with a preview; never added by themselves. The
 * list editor's "Community map" output only pre-fills this filter when the map is made from a
 * saved filter (the places are copied once, community/fromMine.ts `bulkAddToMap`).
 *
 * Compatibility: 0.9.0-beta.46 kept the filter on one device only (device setting
 * `community-filter:<map id>`); it is read as "My places matching a filter" until my choice is
 * written, which moves it into the document and forgets the device setting.
 *
 * "Not yet in the map": no link kept on my place to a place of that map, and no place of the map
 * that is the same OpenStreetMap object or within 50 m with a similar name (the duplicate rule of
 * `planAdd`).
 */
import type { CommunityEntry, CommunityValue, ListFilter, Repository } from '@triangulair/data';
import type { CommunityPlace, MyPlaceLink } from '@triangulair/sync';

import { getSetting, removeSetting } from '../data/deviceSettings';
import { isPrivatePlace, planAdd, type MinePlace } from './fromMine';

/** My choice for one map. */
/** By hand, the filter chosen before is kept (switching back to the filter finds it again). */
export type Contribution = { mode: 'filter'; filter: ListFilter } | { mode: 'manual'; filter?: ListFilter };

/** The key of my community entry that holds it (JSON). */
export const CONTRIBUTION_KEY = 'contrib';
/** Where beta.46 kept the filter (this device only). */
export const legacyKey = (mapId: string) => `community-filter:${mapId}`;

type Reader = { community(id: string): CommunityEntry | null };
type Writer = { editCommunity(patches: Readonly<Record<string, Readonly<Record<string, CommunityValue | null>>>>): void };

function isFilter(v: unknown): v is ListFilter {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function parseContribution(v: unknown): Contribution | null {
  if (typeof v !== 'string') return null;
  try {
    const o = JSON.parse(v) as { mode?: unknown; filter?: unknown };
    if (o.mode === 'manual') return isFilter(o.filter) ? { mode: 'manual', filter: o.filter } : { mode: 'manual' };
    if (o.mode === 'filter' && isFilter(o.filter)) return { mode: 'filter', filter: o.filter };
  } catch {
    // An unreadable value counts as no choice.
  }
  return null;
}

function legacyFilter(mapId: string): ListFilter | null {
  try {
    const v = JSON.parse(getSetting(legacyKey(mapId)) ?? 'null') as unknown;
    return isFilter(v) ? v : null;
  } catch {
    return null;
  }
}

/** My contribution to a map: from my document, else the filter beta.46 kept on this device; null: none chosen. */
export function myContribution(store: Reader, mapId: string): Contribution | null {
  const synced = parseContribution(store.community(mapId)?.[CONTRIBUTION_KEY]);
  if (synced) return synced;
  const old = legacyFilter(mapId);
  return old ? { mode: 'filter', filter: old } : null;
}

/** Sets (null: forgets) my contribution to a map, on all my devices. */
export function setMyContribution(store: Writer, mapId: string, c: Contribution | null): void {
  store.editCommunity({ [mapId]: { [CONTRIBUTION_KEY]: c ? JSON.stringify(c) : null } });
  removeSetting(legacyKey(mapId));
}

/** My places (in the trash: never) matching a saved filter now, as `bulkAddToMap` takes them. */
export function matchingMine(repo: Pick<Repository, 'evaluateList' | 'getSave' | 'getPlace' | 'getMySaveForPlace'>, filter: ListFilter): MinePlace[] {
  return repo.evaluateList({ kind: 'filter', visibility: 'link', filter, manualItems: [] }).flatMap((sid) => {
    const placeId = repo.getSave(sid)?.placeId;
    const place = placeId ? repo.getPlace(placeId) : null;
    const save = placeId ? repo.getMySaveForPlace(placeId) : null;
    return place && save && save.deletedAt === null ? [{ place, save }] : [];
  });
}

/**
 * The places among `items` (those matching the filter now) not yet in the map, in their order.
 * Private places never go (a list never takes them either).
 */
export function communityDelta(
  map: string,
  items: readonly MinePlace[],
  places: ReadonlyMap<string, CommunityPlace>,
  linksOf: (placeId: string) => readonly Pick<MyPlaceLink, 'map' | 'p'>[],
): MinePlace[] {
  return items.filter((m) => {
    if (isPrivatePlace(m.save)) return false;
    if (linksOf(m.place.id).some((l) => l.map === map && places.has(l.p))) return false;
    return planAdd(places.values(), m, (m.save.customName || m.place.name).trim()).kind === 'add';
  });
}

