/**
 * Friends' tags on my map (spec "Interface" > "Others' tags"). Pure,
 * unit-tested.
 *
 * My vocabulary always applies. A friend's tag attaches to one of my tags:
 * 1. by manual mapping ("Léa's 'Bouffe' = my 'Resto'"), remembered per person;
 * 2. by name: case, accents, plurals and common synonyms ("resto" =
 *    "restaurant") ignored;
 * (3. by OSM category, done for the place itself: `tagsByCategory`).
 * With no match it keeps its author's color and icon, and is listed in the
 * "My friends' tags" section, where it can be filtered on, mapped or adopted.
 *
 * In the filter panel, the same unmapped tag of several friends is one chip
 * (`group`: folded name, and its parent's when the author's tree says it, so
 * "Restaurant › Thaï" of Léa and "Thai" of Sam are one chip), with no friend's
 * name on it: whose place it is shows on the card. A friend's sub-tag whose
 * parent is one of my tags also gives the place that tag of mine
 * ("Restaurant"), so it is found under it, and its chip reads "Restaurant › Thaï".
 *
 * A sub-tag is only ever shown inside its parent (the picker's drill-down), never also at the top
 * level. Its parent is, in order: the one its author's tree gives; the one other friends give the
 * same tag (when they agree); "Restaurant" (my restaurant tag's name when I have one) for a known
 * cuisine ("Thaï", "Italian": the cuisine list of `cuisine.ts`). A tag with the name of one of my
 * sub-tags is mapped to it (it is mine then, already in its place). Only the others are top-level.
 *
 * Tags are concepts (concepts.ts): a friend's "Ice cream" attaches to my "Glaces" (by any label of
 * either side, or the dictionary), and an unmapped one is shown in my language when its labels or
 * the dictionary have it (its key stays the name as its author wrote it).
 */
import type { FriendTagRow, TagMappingRecord } from '@triangulair/data';

import type { AppTag, FriendTagRef } from '../places/model';
import { isIconName, UNTAGGED_COLOR } from '../theme/tags';
import { conceptOf, sameConcept, tagLabel } from './concepts';
import { CUISINE_NAMES, restaurantTag } from './cuisine';
import { foldText } from './text';

/** Stable key of a friend's tag: the person and the folded name. */
export function friendTagKey(personId: string, name: string): string {
  return `${personId}\n${foldText(name)}`;
}

/**
 * The key of one tag across friends (filter chips): its normalized name, and its parent's when known.
 * Prefixed so that it never equals a per-person key (`friendTagKey`) remembered by an older filter.
 */
export function friendTagGroupKey(name: string, parent?: string | null): string {
  const p = parent ? normalizeTagName(parent) : '';
  return `g:${normalizeTagName(name)}${p ? `\n${p}` : ''}`;
}

/** "Restaurant › Thaï" (the author's path), or the name alone. */
export function friendTagPath(t: { name: string; parent?: string | null }, separator = ' › '): string {
  return t.parent ? `${t.parent}${separator}${t.name}` : t.name;
}

/** Cuisine names that are kinds of places of their own, never nested under "Restaurant" by name alone. */
const NOT_ONLY_CUISINE = new Set(['bakery', 'coffee_shop', 'ice_cream', 'bubble_tea', 'breakfast', 'brunch', 'dessert', 'donut']);
let cuisineNames: Set<string> | null = null;

/** Whether a tag name is a known cuisine (English, French or the OSM value): "Thaï", "Italienne", "sushi". */
export function isCuisineName(name: string): boolean {
  if (!cuisineNames) {
    cuisineNames = new Set<string>();
    for (const [value, n] of Object.entries(CUISINE_NAMES)) {
      if (NOT_ONLY_CUISINE.has(value)) continue;
      for (const x of [value.replace(/_/g, ' '), n.en, n.fr]) cuisineNames.add(normalizeTagName(x));
    }
  }
  return cuisineNames.has(normalizeTagName(name));
}

/** Synonyms, English and French, folded and singular → canonical word. */
const SYNONYMS: Record<string, string> = {
  resto: 'restaurant',
  restau: 'restaurant',
  restaurants: 'restaurant',
  bouffe: 'restaurant',
  food: 'restaurant',
  manger: 'restaurant',
  coffee: 'cafe',
  'coffee shop': 'cafe',
  musee: 'museum',
  boulangerie: 'bakery',
  'point de vue': 'viewpoint',
  vue: 'viewpoint',
  view: 'viewpoint',
  parc: 'park',
  jardin: 'park',
  garden: 'park',
  musique: 'music',
  concert: 'music',
  boutique: 'shop',
  magasin: 'shop',
  hotel: 'hotel',
  pub: 'bar',
  cocktail: 'bar',
  vin: 'wine',
  'bar a vin': 'wine',
  pizzeria: 'pizza',
  pizzas: 'pizza',
  librairie: 'bookshop',
  'book shop': 'bookshop',
  bookstore: 'bookshop',
};

/** Simple plural folding (English and French): "bars" → "bar", "gâteaux" → "gateau", "journaux" → "journal". */
function singular(word: string): string {
  if (word.length > 4 && word.endsWith('eaux')) return word.slice(0, -1);
  if (word.length > 4 && word.endsWith('aux')) return `${word.slice(0, -3)}al`;
  if (word.length > 3 && (word.endsWith('s') || word.endsWith('x')) && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** Name used to match tags: folded, punctuation removed, singular, synonyms resolved. */
export function normalizeTagName(name: string): string {
  const folded = foldText(name)
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (SYNONYMS[folded]) return SYNONYMS[folded]!;
  const words = folded.split(' ').map(singular).join(' ');
  return SYNONYMS[words] ?? words;
}

export type FriendTagMatch = { tagId: string; via: 'manual' | 'name' } | null;

/** My tag a friend's tag attaches to, or null. A manual mapping to a tag I no longer have is ignored. */
export function resolveFriendTag(
  personId: string,
  name: string,
  myTags: readonly AppTag[],
  mappings: readonly TagMappingRecord[],
  /** The tag's parent in the friend's tree, when known: a tag of mine under the same parent comes first. */
  parent?: string | null,
  /** Its labels per language, when received. */
  labels?: Readonly<Record<string, string>>,
): FriendTagMatch {
  const active = new Set(myTags.map((t) => t.id));
  const key = foldText(name);
  const manual = mappings.find((m) => m.personId === personId && foldText(m.theirTag) === key && active.has(m.myTagId));
  if (manual) return { tagId: manual.myTagId, via: 'manual' };
  const n = normalizeTagName(name);
  if (!n) return null;
  // The same path first (when the friend's tree says it), then a top-level tag, then any.
  const hits = myTags.filter((t) => normalizeTagName(t.name) === n);
  const pn = parent ? normalizeTagName(parent) : '';
  const byId = new Map(myTags.map((t) => [t.id, t]));
  const samePath = pn ? hits.find((t) => t.parentId && normalizeTagName(byId.get(t.parentId)?.name ?? '') === pn) : undefined;
  const best = samePath ?? hits.find((t) => !t.parentId) ?? hits[0];
  if (best) return { tagId: best.id, via: 'name' };
  // The same concept: any label of theirs or mine, or the dictionary ("Ice cream" = "Glaces").
  const theirs = { name, ...(labels && { labels }) };
  const parentConcept = parent ? conceptOf({ name: parent }) : null;
  const theirConcept = conceptOf(theirs, parentConcept);
  const same = myTags.filter((t) => {
    const mine = { name: t.storedName ?? t.name, ...(t.labels && { labels: t.labels }) };
    return sameConcept(theirs, mine) || (!theirConcept.startsWith('key:') && conceptOf(mine) === theirConcept);
  });
  const byConcept = same.find((t) => !t.parentId) ?? same[0];
  return byConcept ? { tagId: byConcept.id, via: 'name' } : null;
}

export interface FriendTagEntry {
  key: string;
  personId: string;
  personName: string;
  /** The name as the friend wrote it (the key of a manual mapping). */
  name: string;
  /** How it reads in my language (its labels, the dictionary, else `name`). */
  label: string;
  /** Its labels per language, as received. */
  labels?: Record<string, string>;
  /** Its parent in the friend's tree (null: top-level or not known). */
  parent: string | null;
  color: string | null;
  icon: string | null;
  /** Places of this friend carrying the tag. */
  count: number;
  match: FriendTagMatch;
  /** Unmapped and drawn in the same color as one of my tags (flagged in the panel). */
  clashWith: string | null;
}

export interface FriendTagIndex {
  /** By place: my tags reached through friends' tags, and the unmapped ones. */
  byPlace: Map<string, { mapped: string[]; unmapped: FriendTagRef[] }>;
  /** One entry per person and tag, unmapped first, then by count. */
  entries: FriendTagEntry[];
}

export function buildFriendTagIndex(
  rows: readonly FriendTagRow[],
  myTags: readonly AppTag[],
  mappings: readonly TagMappingRecord[],
  personName: (personId: string) => string,
  /** The app language: unmapped tags read in it. */
  locale?: string,
): FriendTagIndex {
  const labelOf = (r: FriendTagRow) => (locale ? tagLabel({ name: r.name, ...(r.labels && { labels: r.labels }) }, locale) : r.name);
  const byPlace = new Map<string, { mapped: string[]; unmapped: FriendTagRef[] }>();
  const entries = new Map<string, FriendTagEntry>();
  const colorOwner = new Map(myTags.map((t) => [t.color.toUpperCase(), t.id]));
  // A tag received without its parent (an older friend's app, or a cache from before parents were
  // kept) joins the chip of the same name when the friends who say a parent all say the same one.
  const parentsOf = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.parent) continue;
    const n = normalizeTagName(r.name);
    const set = parentsOf.get(n) ?? new Set<string>();
    set.add(normalizeTagName(r.parent));
    parentsOf.set(n, set);
  }
  const knownParent = new Map<string, string>();
  for (const r of rows) {
    const n = normalizeTagName(r.name);
    if (r.parent && parentsOf.get(n)?.size === 1 && !knownParent.has(n)) knownParent.set(n, r.parent);
  }
  // A known cuisine goes under "Restaurant" (my restaurant tag's name when I have one).
  const restaurantName = restaurantTag(myTags)?.name ?? 'Restaurant';
  const parentOf = (r: FriendTagRow): string | null =>
    r.parent ?? knownParent.get(normalizeTagName(r.name)) ?? (isCuisineName(r.name) && normalizeTagName(r.name) !== normalizeTagName(restaurantName) ? restaurantName : null);
  const groupOf = (r: FriendTagRow) => friendTagGroupKey(labelOf(r), parentOf(r));
  for (const r of rows) {
    const key = friendTagKey(r.personId, r.name);
    let e = entries.get(key);
    if (!e) {
      const match = resolveFriendTag(r.personId, r.name, myTags, mappings, r.parent, r.labels);
      e = {
        key,
        personId: r.personId,
        personName: personName(r.personId),
        name: r.name,
        label: labelOf(r),
        ...(r.labels && { labels: r.labels }),
        parent: r.parent ?? null,
        color: r.color,
        icon: r.icon,
        count: 0,
        match,
        clashWith: !match && r.color ? (colorOwner.get(r.color.toUpperCase()) ?? null) : null,
      };
      entries.set(key, e);
    }
    e.count++;
    const slot = byPlace.get(r.placeId) ?? { mapped: [], unmapped: [] };
    if (e.match) {
      if (!slot.mapped.includes(e.match.tagId)) slot.mapped.push(e.match.tagId);
    } else if (!slot.unmapped.some((u) => u.key === key)) {
      const parent = parentOf(r);
      slot.unmapped.push({
        key,
        group: groupOf(r),
        personId: r.personId,
        name: labelOf(r),
        ...(parent ? { parent, parentGroup: friendTagGroupKey(parent) } : {}),
        color: r.color,
        icon: r.icon,
      });
      // "Restaurant › Thaï" where "Restaurant" is one of my tags: the place is found under mine too.
      const up = parent ? myParentTag(parent, myTags) : null;
      if (up && !slot.mapped.includes(up.id)) slot.mapped.push(up.id);
    }
    byPlace.set(r.placeId, slot);
  }
  const list = [...entries.values()].sort(
    (a, b) => Number(!!a.match) - Number(!!b.match) || b.count - a.count || a.name.localeCompare(b.name),
  );
  return { byPlace, entries: list };
}

/** One of friends' tags as the filter summary counts it (`FilterSummary.friendTags`). */
export interface FriendTagChip {
  key: string;
  name: string;
  parent: string | null;
  /** The parent's chip (`friendTagGroupKey(parent)`), when the parent is not one of my tags. */
  parentKey: string | null;
  /** The tag of mine it sits under (its parent is mine). */
  parentTagId: string | null;
  color: string | null;
  icon: string | null;
  count: number;
}

/** Prefix of a friends' tag in the picker (it filters on `FilterState.friendTags`, not `tagIds`). */
export const FRIEND_TAG_ID = 'ft:';

/** My tag a friend's parent name stands for (same name: a top-level one first), or null. */
export function myParentTag(parent: string, myTags: readonly AppTag[]): AppTag | null {
  const n = normalizeTagName(parent);
  const hits = myTags.filter((t) => normalizeTagName(t.name) === n);
  return hits.find((t) => !t.parentId) ?? hits[0] ?? null;
}

/**
 * Friends' tags as tags of the filter picker, merged into my tree: a sub-tag inside its parent (one
 * of my tags, or the friends' parent tag, itself a chip), never also at the top level. Ids are
 * `FRIEND_TAG_ID` + the chip's key; colours and icons are their authors'.
 */
export function friendPickerTags(chips: readonly FriendTagChip[]): AppTag[] {
  return chips.map((c) => ({
    id: FRIEND_TAG_ID + c.key,
    name: c.name,
    color: c.color ?? UNTAGGED_COLOR,
    icon: isIconName(c.icon) ? c.icon : 'fallback',
    parentId: c.parentTagId ?? (c.parentKey ? FRIEND_TAG_ID + c.parentKey : null),
    osmCategories: [],
  }));
}
