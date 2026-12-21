/**
 * The model of the hierarchical tag picker (choose "Restaurant", then "Italian"): the tags of one
 * level (the top level, or the sub-tags of one tag), each with its number of sub-tags and its
 * selection state (selected, or "partly" when only some of its sub-tags are), the breadcrumb of a
 * level, and a search over every level that gives each tag with its path. Pure, unit-tested.
 *
 * Levels follow `buildTagTree`: a tag whose parent is not in the list (in the trash, filtered out,
 * or a parent cycle) is shown at the top level.
 */
import type { AppTag } from '../places/model';
import { autoLabels, conceptOf, sameConcept } from './concepts';
import { foldText } from './text';
import { buildTagTree, MAX_TAG_NAME, validateTagName, type TagNameProblem } from './tree';
import { suggestTagStyle } from './suggest';
import type { IconName } from '../theme/icons';

/** "on": the tag itself is selected; "partial": not itself, but some tag below it is; "off": neither. */
export type PickState = 'on' | 'partial' | 'off';

export interface PickItem {
  tag: AppTag;
  /** Names from the top level, e.g. ["Restaurant", "Italian"]. */
  path: string[];
  /** The tag's parent in the picker (null: top level). */
  parentId: string | null;
  /** Its sub-tags (direct ones), 0 for a leaf. */
  childCount: number;
  state: PickState;
  /** Selected tags below it (any depth). */
  selectedBelow: number;
}

export interface PickerModel {
  /** Tags by id. */
  byId: ReadonlyMap<string, AppTag>;
  /** Every tag in tree order (parents first, siblings by name). */
  all: readonly PickItem[];
  /** The items of one level, by parent id ('' for the top level). */
  levels: ReadonlyMap<string, readonly PickItem[]>;
  item: (id: string) => PickItem | undefined;
}

const ROOT = '';

/** Builds the picker's levels for these tags and this selection. */
export function pickerModel(tags: readonly AppTag[], selected: readonly string[]): PickerModel {
  const nodes = buildTagTree(tags);
  const sel = new Set(selected);
  // The parent in the tree (unknown parents and cycles resolved by buildTagTree): the previous
  // node one level up.
  const parentOf = new Map<string, string | null>();
  const stack: string[] = [];
  for (const n of nodes) {
    stack.length = n.depth;
    parentOf.set(n.tag.id, n.depth > 0 ? (stack[n.depth - 1] ?? null) : null);
    stack.push(n.tag.id);
  }
  const below = new Map<string, number>();
  for (const id of sel) {
    let cur = parentOf.get(id) ?? null;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      below.set(cur, (below.get(cur) ?? 0) + 1);
      cur = parentOf.get(cur) ?? null;
    }
  }
  const all: PickItem[] = nodes.map((n) => {
    const selectedBelow = below.get(n.tag.id) ?? 0;
    return {
      tag: n.tag,
      path: n.path,
      parentId: parentOf.get(n.tag.id) ?? null,
      childCount: n.childCount,
      state: sel.has(n.tag.id) ? 'on' : selectedBelow > 0 ? 'partial' : 'off',
      selectedBelow,
    };
  });
  const levels = new Map<string, PickItem[]>();
  for (const it of all) {
    const key = it.parentId ?? ROOT;
    const list = levels.get(key) ?? [];
    list.push(it);
    levels.set(key, list);
  }
  const byItem = new Map(all.map((it) => [it.tag.id, it]));
  return { byId: new Map(tags.map((t) => [t.id, t])), all, levels, item: (id) => byItem.get(id) };
}

/** The items of a level: the top level (null) or the sub-tags of a tag, by name. */
export function levelItems(model: PickerModel, parentId: string | null): readonly PickItem[] {
  return model.levels.get(parentId ?? ROOT) ?? [];
}

/** The breadcrumb of a level, from the top: the tags down to `parentId` (empty at the top level). */
export function breadcrumb(model: PickerModel, parentId: string | null): AppTag[] {
  const out: AppTag[] = [];
  const seen = new Set<string>();
  let cur = parentId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const it = model.item(cur);
    if (!it) break;
    out.unshift(it.tag);
    cur = it.parentId;
  }
  return out;
}

/** A level that still exists (a tag deleted, or filtered out, while its level was open: its nearest live ancestor, else the top). */
export function liveLevel(model: PickerModel, parentId: string | null): string | null {
  if (parentId === null) return null;
  return model.item(parentId) ? parentId : null;
}

/**
 * Tags matching a search, at any level, each with its path: names starting with the text first,
 * then names containing it, then tags whose path contains it ("rest ital" finds "Restaurant ›
 * Italian": every word must be in the path). Accents and case ignored. Empty text: none.
 */
export function searchTags(model: PickerModel, query: string): PickItem[] {
  const q = foldText(query);
  if (!q) return [];
  const words = q.split(' ');
  const scored: { it: PickItem; score: number; index: number }[] = [];
  model.all.forEach((it, index) => {
    const name = foldText(it.tag.name);
    const path = foldText(it.path.join(' '));
    let score: number;
    if (name.startsWith(q)) score = 0;
    else if (name.split(' ').some((w) => w.startsWith(q))) score = 1;
    else if (name.includes(q)) score = 2;
    else if (words.every((w) => path.includes(w)) && words.some((w) => name.includes(w))) score = 3;
    else return;
    scored.push({ it, score, index });
  });
  return scored.sort((a, b) => a.score - b.score || a.index - b.index).map((s) => s.it);
}

export interface NewTagDraft {
  name: string;
  /** Labels per language: the name in its language, the other one from the dictionary (concepts.ts). */
  labels?: Record<string, string>;
  parentId: string | null;
  color: string;
  icon: IconName;
}

/**
 * A tag created from the picker at the level shown: a sub-tag of that level's tag (a shade of its
 * colour, PR #62's helper) or a top-level tag. The name is checked like in tag management.
 */
export function newTagAtLevel(name: string, parentId: string | null, tags: readonly AppTag[], locale?: string): { draft: NewTagDraft } | { problem: TagNameProblem } {
  const problem = validateTagName(name, parentId, tags);
  if (problem) return { problem };
  const n = name.trim().slice(0, MAX_TAG_NAME);
  const style = suggestTagStyle(n, tags, { parentId });
  const parent = parentId ? tags.find((t) => t.id === parentId) : undefined;
  const parentConcept = parent ? conceptOf({ name: parent.storedName ?? parent.name, ...(parent.labels && { labels: parent.labels }) }) : null;
  return { draft: { name: n, ...(locale && { labels: autoLabels(n, locale, parentConcept) }), parentId, color: style.color, icon: style.icon } };
}

/**
 * A tag of this level with this name already (accents and case ignored), or the same concept in
 * another language ("Ice cream" when I have "Glaces"), for "create" vs "select".
 */
export function sameNameAtLevel(model: PickerModel, name: string, parentId: string | null): PickItem | undefined {
  const key = foldText(name);
  if (!key) return undefined;
  const items = levelItems(model, parentId);
  return (
    items.find((it) => foldText(it.tag.name) === key) ??
    items.find((it) => sameConcept({ name }, { name: it.tag.storedName ?? it.tag.name, ...(it.tag.labels && { labels: it.tag.labels }) }))
  );
}
