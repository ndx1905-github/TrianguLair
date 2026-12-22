/**
 * Community maps made like lists (spec "Community maps" > "From a filter or a selection"): the
 * list editor's output "Community map" copies the places once (community/fromMine.ts
 * `bulkAddToMap`: name, shape, category, OpenStreetMap link, tags; my comment as my review, never
 * an "Only me" one). Made from a saved filter, the filter is remembered for that map, on this device
 * and for me only (never published): later, the places matching it now and not yet in the map are
 * offered ("Add N new places to the map", with a preview), never added by themselves.
 *
 * "Not yet in the map": no link kept on my place to a place of that map, and no place of the map
 * that is the same OpenStreetMap object or within 50 m with a similar name (the duplicate rule of
 * `planAdd`). Pure, but for the remembered filter (device settings).
 */
import type { ListFilter } from '@triangulair/data';
import type { CommunityPlace, MyPlaceLink } from '@triangulair/sync';

import { getSetting, removeSetting, setSetting } from '../data/deviceSettings';
import { isPrivatePlace, planAdd, type MinePlace } from './fromMine';

const KEY = (mapId: string) => `community-filter:${mapId}`;

/** The filter a community map was made from (or last re-run with), if any. */
export function rememberedFilter(mapId: string): ListFilter | null {
  try {
    const v = JSON.parse(getSetting(KEY(mapId)) ?? 'null') as ListFilter | null;
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

export function rememberFilter(mapId: string, filter: ListFilter | null): void {
  if (filter) setSetting(KEY(mapId), JSON.stringify(filter));
  else removeSetting(KEY(mapId));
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
