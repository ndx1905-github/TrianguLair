/**
 * Where a new place goes from the add screen (spec "Community maps" > "Adding a place"): my places
 * and / or the community maps I contribute to, any combination. A map is proposed only when the new
 * place matches what I contribute to it ("What I contribute", community/fromFilter.ts):
 *
 * - "My places matching a filter": proposed, and pre-checked, only when the place matches the filter
 *   (its zones, tags, categories, status, price, with the list rules of @triangulair/data
 *   `matchesCriteria`); otherwise the map is not listed at all.
 * - "Selected by hand", or nothing chosen yet: always proposed, unchecked.
 *
 * Community maps have no area of their own: my filter is the only criterion. Pure, unit-tested.
 */
import { matchesCriteria, normalizeFilter, type PriceLevel, type SaveStatus } from '@triangulair/data';
import type { CommunityTag } from '@triangulair/sync';

import type { AppTag } from '../places/model';
import type { Contribution } from './fromFilter';

export type MapOffer = 'hidden' | 'offered' | 'prechecked';

/** What the add form knows of the new place. */
export interface NewPlaceSubject {
  lat: number;
  lon: number;
  /** OSM category (`key=value`), null for a point placed by hand. */
  category: string | null;
  tagIds: readonly string[];
  status: SaveStatus | null;
  priceLevel: PriceLevel | null;
}

/** My tags → their parent (a filter tag also matches its sub-tags). */
export function tagParentsOf(tags: readonly Pick<AppTag, 'id' | 'parentId'>[]): Map<string, string | null> {
  return new Map(tags.map((t) => [t.id, t.parentId]));
}

/** Whether a map is proposed for this new place, and pre-checked. */
export function offerFor(contrib: Contribution | null, s: NewPlaceSubject, tagParents: ReadonlyMap<string, string | null>): MapOffer {
  if (!contrib || contrib.mode !== 'filter') return 'offered';
  const subject = {
    save: { id: '', ownerId: '', placeId: '', status: s.status, priceLevel: s.priceLevel, sharing: 'friends' as const, tagIds: [...s.tagIds], deletedAt: null },
    place: { category: s.category, status: 'open' as const, geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] } },
  };
  return matchesCriteria(subject, normalizeFilter(contrib.filter), { meId: '', tagParents }) ? 'prechecked' : 'hidden';
}

const key = (name: string) => name.trim().toLowerCase();

/**
 * The map's categories that follow from the place by themselves: the one the map gives to its OSM
 * category (if any), then the map's tags named like one of my tags on it. Empty: ask for one.
 */
export function autoMapTags(mapTags: readonly CommunityTag[], forCategory: CommunityTag | null, myTagNames: readonly string[]): CommunityTag[] {
  const mine = new Set(myTagNames.map(key));
  const out = new Map<string, CommunityTag>();
  if (forCategory) out.set(key(forCategory.name), forCategory);
  for (const t of mapTags) if (mine.has(key(t.name)) && !out.has(key(t.name))) out.set(key(t.name), t);
  return [...out.values()];
}
