/**
 * Map pins and clusters from place facts and the active filter. Pure,
 * unit-tested.
 *
 * - No filter: the pin shows my tags as bands (main tag first, icon of the
 *   main tag or of the OSM category).
 * - Filter active: matching pins take the color and icon of the filtered tag;
 *   the main map shows only those (filters.ts `shownOnMap`), but a greyed pin
 *   (grey, translucent and smaller) is still drawn for a place that does not
 *   match: the selected one there, the places outside a list in its preview.
 * - Friends' places (not mine) use my tags reached through their tags (by
 *   mapping, name or path) and their OSM category, and their unmapped tags in
 *   their author's colour and icon. Drawn in full colour like mine (not faded):
 *   the friends' dots tell them apart.
 * - A pin of a place saved by friends shown (or in a community map) carries their
 *   coloured dots (`colorOf`), but not my own places' pins (0.9.0-beta.48): mine
 *   stay clean, even when a friend or a community map has them too.
 */
import type { MapCluster, MapPin } from '../components/map/types';
import type { Cluster } from '../places/clustering';
import { expandTagSelection, filteredTagOf, type FilterState, type Match } from '../places/filters';
import { placeIcon, type AppTag, type PlaceFacts } from '../places/model';
import { conceptOf, conceptOfOsm } from '../tags/concepts';
import { iconPath, isIconName, UNTAGGED_COLOR } from '../theme/tags';
import { pinDots } from './dots';

export interface PinInput {
  facts: PlaceFacts;
  match: Match;
}

export function buildPin(
  { facts, match }: PinInput,
  filter: FilterState,
  tags: readonly AppTag[],
  tagById: ReadonlyMap<string, AppTag>,
  filterActive: boolean,
  /** A friend's colour; without it, no dots. */
  colorOf?: (personId: string) => string,
): MapPin {
  const greyed = filterActive && match !== 'match';
  const selected = filterActive && !greyed ? filteredTagOf(facts, filter, tags) : null;
  // Filtered on a parent ("Café") and the place's main tag is one of its sub-tags ("Café › Brunch"):
  // the pin shows the sub-tag (its color and icon, or the parent's when it has none: toAppTag).
  const main = facts.tagIds[0];
  const filtered = selected && main && main !== selected && expandTagSelection([selected], tags).has(main) ? main : selected;
  const shownTags = filtered ? [filtered] : facts.tagIds;
  let colors = shownTags.map((id) => tagById.get(id)?.color ?? UNTAGGED_COLOR);
  let icon = filtered ? (tagById.get(filtered)?.icon ?? placeIcon(facts, tagById)) : placeIcon(facts, tagById);
  // A friend's tag I have not mapped keeps its author's color and icon (spec "Others' tags").
  const friendTags = facts.friendTags ?? [];
  if (!filtered && friendTags.length > 0) {
    const chosen = filterActive ? friendTags.filter((t) => filter.friendTags?.includes(t.group ?? t.key)) : [];
    const shown = chosen.length ? chosen : friendTags;
    // Chosen in the filter: the pin takes that tag; otherwise my tags first, then theirs as bands.
    colors = chosen.length ? [] : colors;
    const iconFirst = colors.length === 0;
    colors = [...colors, ...shown.map((t) => t.color ?? UNTAGGED_COLOR)];
    if (iconFirst && isIconName(shown[0]!.icon)) icon = shown[0]!.icon;
  }
  return {
    id: facts.id,
    lat: facts.lat,
    lon: facts.lon,
    label: facts.name,
    colors: colors.length ? colors : [UNTAGGED_COLOR],
    iconPath: iconPath(icon),
    // Not faded: a friend's place looks like mine; its friends' dots (`colorOf`) tell it apart.
    faded: false,
    greyed,
    ...(facts.status === 'maybe_closed' ? { maybeClosed: true } : {}),
    ...(facts.tempClosed ? { tempClosed: true } : {}),
    ...(facts.warning ? { warning: true } : {}),
    ...(facts.mine && facts.saveStatus === 'to_try' ? { notTested: true } : {}),
    ...(facts.mine && facts.saveStatus === 'favorite' ? { favorite: true } : {}),
    ...(colorOf && !facts.mine && facts.friendIds?.length ? { dots: pinDots(facts.friendIds, colorOf) } : {}),
  };
}

/** Color a pin contributes to its cluster (null when greyed). */
export function pinClusterColor(pin: MapPin): string | null {
  return pin.greyed ? null : (pin.colors[0] ?? null);
}

/**
 * A pin's accessible label: the place's name, then whose maps it is on ("Le Perchoir, on Léa's map"
 * / "on the maps of Léa and Ben"); my own places say nothing more.
 */
export function pinLabel(facts: Pick<PlaceFacts, 'name' | 'friendIds'>, names: (personId: string) => string, onMaps: (names: string[]) => string): string {
  const ids = facts.friendIds ?? [];
  return ids.length ? `${facts.name}, ${onMaps(ids.map(names))}` : facts.name;
}

export function toMapCluster(c: Cluster, label: string): MapCluster {
  return { id: c.id, lat: c.lat, lon: c.lon, count: c.count, color: c.color, label };
}

/**
 * Tags of a friend's place on my map (spec "Through the common category"):
 * my tags linked to its OSM category, in my tag order. With none linked, my tag
 * of the category's concept (concepts.ts: `amenity=cafe` → my "Café", a top-level
 * one first), so an OSM value maps onto my tag instead of nothing.
 */
export function tagsByCategory(category: string | null, tags: readonly AppTag[]): string[] {
  if (!category) return [];
  const linked = tags.filter((t) => t.osmCategories.includes(category)).map((t) => t.id);
  if (linked.length) return linked;
  const concept = conceptOfOsm(category);
  if (!concept) return [];
  const same = tags.filter((t) => conceptOf({ name: t.storedName ?? t.name, ...(t.labels && { labels: t.labels }) }) === concept);
  const best = same.find((t) => !t.parentId) ?? same[0];
  return best ? [best.id] : [];
}
