/**
 * App-side view of the data package's records: what the map, the filter bar,
 * the list and the card need about a place, built once per data version.
 * Pure (no React, no SQLite), so it is unit-tested with plain objects.
 */
import type { PlaceRecord, SaveRecord, TagRecord } from '@triangulair/data';
import { normalizeElement, type PlaceInfo } from '@triangulair/osm';

import { LATIN_DISPLAY, shownPlaceName, type NameDisplay } from './names';
import { tagLabel } from '../tags/concepts';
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
  /** Its labels per language as stored (`TagRecord.labels`); `name` is the one shown. */
  labels?: Record<string, string>;
  /** The name as stored (the label as the user wrote it); absent: `name`. */
  storedName?: string;
}

/**
 * A tag for the screens: `name` in the app language (`tagLabel`: its label in that language, the
 * dictionary's, or its name), and its color and icon, failing its own, its parent's (and so on up),
 * so a sub-tag without them looks like its parent ("Café › Brunch" with no icon: the café's).
 */
export function toAppTag(t: TagRecord, locale?: string, parentOf?: (id: string) => TagRecord | undefined): AppTag {
  let color = t.color;
  let icon = isIconName(t.icon) && t.icon !== 'fallback' ? t.icon : null;
  const seen = new Set([t.id]);
  for (let p = t.parentId ? parentOf?.(t.parentId) : undefined; p && (!color || !icon) && !seen.has(p.id); p = p.parentId ? parentOf?.(p.parentId) : undefined) {
    seen.add(p.id);
    color ??= p.color;
    if (!icon && isIconName(p.icon) && p.icon !== 'fallback') icon = p.icon;
  }
  return {
    id: t.id,
    name: locale ? tagLabel(t, locale) : t.name,
    color: color ?? UNTAGGED_COLOR,
    icon: icon ?? 'fallback',
    parentId: t.parentId,
    osmCategories: [...t.osmCategories],
    ...(t.labels ? { labels: { ...t.labels } } : {}),
    storedName: t.name,
  };
}

/** `toAppTag` for a set of tags (parents looked up among them). */
export function toAppTags(records: readonly TagRecord[], locale?: string): AppTag[] {
  const byId = new Map(records.map((r) => [r.id, r]));
  return records.map((r) => toAppTag(r, locale, (id) => byId.get(id)));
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
  /** Temporarily closed (existence.ts): a "×" bubble on its pin. */
  tempClosed?: boolean;
  /** "Read before going" on my save or a shown friend's: a "⚠" bubble on its pin. */
  warning?: boolean;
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

/** Icon of a place: its main tag's icon (a sub-tag's, else its parent's: `toAppTag`), failing that its OSM category's. */
export function placeIcon(facts: Pick<PlaceFacts, 'tagIds' | 'category'>, tags: ReadonlyMap<string, AppTag>): IconName {
  for (const id of facts.tagIds) {
    const t = tags.get(id);
    if (t && t.icon !== 'fallback') return t.icon;
  }
  return iconForCategory(facts.category);
}
