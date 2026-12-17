/**
 * App-side view of the data package's records: what the map, the filter bar,
 * the list and the card need about a place, built once per data version.
 * Pure (no React, no SQLite), so it is unit-tested with plain objects.
 */
import type { PlaceRecord, SaveRecord, TagRecord } from '@triangulair/data';
import { normalizeElement, type PlaceInfo } from '@triangulair/osm';

import { LATIN_DISPLAY, shownPlaceName, type NameDisplay } from './names';
import type { IconName } from '../theme/icons';
import { UNTAGGED_COLOR, iconForCategory, isIconName } from '../theme/tags';

export interface AppTag {
  id: string;
  name: string;
  color: string;
  icon: IconName;
  parentId: string | null;
  /** OSM categories (`key=value`) linked to the tag. */
  osmCategories: string[];
}

export function toAppTag(t: TagRecord): AppTag {
  return {
    id: t.id,
    name: t.name,
    color: t.color ?? UNTAGGED_COLOR,
    icon: isIconName(t.icon) ? t.icon : 'fallback',
    parentId: t.parentId,
    osmCategories: [...t.osmCategories],
  };
}

/** Facts about one place used by filters, pins and rows. */
export interface PlaceFacts {
  id: string;
  /** My name for it, else its OSM name (in the Latin alphabet with the setting on: names.ts). */
  name: string;
  /** The OSM name when `name` is its Latin form (shown under it). */
  originalName?: string | null;
  lat: number;
  lon: number;
  /** `key=value`. */
  category: string | null;
  mine: boolean;
  friends: boolean;
  /** My active tags, main tag first. */
  tagIds: string[];
  /** Normalized OSM data, when the place has cached OSM tags. */
  info: PlaceInfo | null;
  status: PlaceRecord['status'];
  /** My save's status (null: none, or not mine). */
  saveStatus?: SaveRecord['status'];
  /** My save's sharing (null when not mine). */
  sharing?: SaveRecord['sharing'] | null;
  /** My price level, or my friends' average for their places. */
  priceLevel?: SaveRecord['priceLevel'];
  /** Folded name, tags, comment, address, cuisine (text filter). */
  searchText?: string;
  /** Friends' tags on this place that map to none of mine (shown in their author's color). */
  friendTags?: FriendTagRef[];
  /** Friends (among those shown) who saved it: "3 friends" in the list and the card. */
  friendCount?: number;
  /** Those friends' ids, by name: the dots on the pin and "On the maps of" on the card. */
  friendIds?: string[];
  /** "To check on site": closed or gone, or not found on OpenStreetMap and not seen open (existence.ts). */
  toCheck?: boolean;
}

/** A friend's tag not mapped to one of mine, on one place. */
export interface FriendTagRef {
  /** `friendTagKey(personId, name)`. */
  key: string;
  /**
   * The same tag across friends (`friendTagGroupKey`: folded name, and the parent's when known): what
   * the filter panel shows as one chip and filters on. Absent: `key`.
   */
  group?: string;
  personId: string;
  name: string;
  /**
   * Its parent: the friend's tree, other friends', or "Restaurant" for a cuisine (`buildFriendTagIndex`).
   * Null or absent: top-level.
   */
  parent?: string | null;
  /** `friendTagGroupKey(parent)`: choosing the parent's chip finds it too. */
  parentGroup?: string;
  /** The author's color (null: none received). */
  color: string | null;
  icon: string | null;
}

/**
 * PlaceInfo (osm package) from the cached OSM tags of a place. Local places
 * (manual points) can carry tags too (demo data, or info the user filled in).
 */
export function placeInfoOf(place: Pick<PlaceRecord, 'osmType' | 'osmId' | 'osmTags' | 'lat' | 'lon' | 'name'>): PlaceInfo | null {
  if (!place.osmTags) return null;
  const tags = { name: place.name, ...place.osmTags };
  return normalizeElement({
    type: place.osmType ?? 'node',
    id: place.osmId ?? 0,
    lat: place.lat,
    lon: place.lon,
    tags,
  });
}

export function placeFacts(
  place: PlaceRecord,
  mySave: SaveRecord | null,
  friends: boolean,
  activeTagIds: ReadonlySet<string>,
  display: NameDisplay = LATIN_DISPLAY,
): PlaceFacts {
  // My name for the place, when I gave one (pins, rows and the search show it).
  const myName = mySave && mySave.deletedAt === null && mySave.customName ? mySave.customName : null;
  const shown = shownPlaceName({ ...place, myName }, display);
  return {
    id: place.id,
    name: shown.name,
    originalName: shown.original,
    lat: place.lat,
    lon: place.lon,
    category: place.category,
    mine: !!mySave && mySave.deletedAt === null,
    friends,
    tagIds: mySave ? mySave.tagIds.filter((t) => activeTagIds.has(t)) : [],
    info: placeInfoOf(place),
    status: place.status,
    saveStatus: mySave && mySave.deletedAt === null ? mySave.status : null,
    sharing: mySave && mySave.deletedAt === null ? mySave.sharing : null,
    priceLevel: mySave && mySave.deletedAt === null ? mySave.priceLevel : null,
  };
}

/** Icon of a place: its main tag's icon, failing that its OSM category's. */
export function placeIcon(facts: Pick<PlaceFacts, 'tagIds' | 'category'>, tags: ReadonlyMap<string, AppTag>): IconName {
  for (const id of facts.tagIds) {
    const t = tags.get(id);
    if (t && t.icon !== 'fallback') return t.icon;
  }
  return iconForCategory(facts.category);
}
