/**
 * The places of a tag, for tag management ("243 places" opens them): every place of mine that has
 * the tag or one of its sub-tags, sorted by name, each with the sub-tag it has it through and
 * whether its OSM category is one linked to the tag. Pure, unit-tested.
 */
import type { AppTag } from '../places/model';
import { foldText } from './text';

/** What the list needs of a place (a `PlaceHit` of mine). */
export interface TagPlaceSource {
  id: string;
  name: string;
  category: string | null;
  tagIds: readonly string[];
}

export interface TagPlaceRow {
  id: string;
  name: string;
  /** The sub-tag (any depth below the tag) the place has, when not the tag itself; its path from below the tag. */
  via: { id: string; path: string[] } | null;
  /**
   * The place's OSM category is one of those linked to the tag (or to its sub-tag): the tag was
   * likely given from it. Null when no OSM category is linked (nothing to tell).
   */
  osmMatch: boolean | null;
}

/** The tag's sub-tags at every depth, each with its names from below the tag (cycles ignored). */
function descendants(tagId: string, tags: readonly AppTag[]): Map<string, string[]> {
  const children = new Map<string, AppTag[]>();
  for (const t of tags) if (t.parentId) (children.get(t.parentId) ?? children.set(t.parentId, []).get(t.parentId)!).push(t);
  const out = new Map<string, string[]>();
  const walk = (id: string, path: string[]) => {
    for (const c of children.get(id) ?? []) {
      if (c.id === tagId || out.has(c.id)) continue;
      const p = [...path, c.name];
      out.set(c.id, p);
      walk(c.id, p);
    }
  };
  walk(tagId, []);
  return out;
}

export function tagPlaceRows(tagId: string, tags: readonly AppTag[], places: readonly TagPlaceSource[]): TagPlaceRow[] {
  const tag = tags.find((t) => t.id === tagId);
  if (!tag) return [];
  const subs = descendants(tagId, tags);
  const byId = new Map(tags.map((t) => [t.id, t]));
  const rows: TagPlaceRow[] = [];
  for (const p of places) {
    let direct = false;
    let via: TagPlaceRow['via'] = null;
    for (const id of p.tagIds) {
      if (id === tagId) direct = true;
      else if (!via && subs.has(id)) via = { id, path: subs.get(id)! };
    }
    if (!direct && !via) continue;
    // Sub-tag shown even when the place also has the tag itself: it is the more precise one.
    const linked = [...tag.osmCategories, ...(via ? (byId.get(via.id)?.osmCategories ?? []) : [])];
    rows.push({ id: p.id, name: p.name, via, osmMatch: linked.length ? !!p.category && linked.includes(p.category) : null });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

/** The rows whose name or sub-tag contains the query (case and accents ignored). */
export function filterTagPlaceRows(rows: readonly TagPlaceRow[], query: string): readonly TagPlaceRow[] {
  const q = foldText(query);
  if (!q) return rows;
  return rows.filter((r) => foldText(r.name).includes(q) || (r.via && foldText(r.via.path.join(' ')).includes(q)));
}

/** A search field from this many places. */
export const TAG_PLACES_SEARCH_FROM = 21;
