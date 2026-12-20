/**
 * "Tidy my tags" (Settings › Tags): proposals to clean up a tag tree grown over time, applied in
 * one undoable batch. Pure, unit-tested.
 *
 * The analysis groups my tags by concept (concepts.ts: any label, accents, case, plurals, French
 * feminine endings, the dictionary, "Grec" under "Snack" = kebab) and proposes:
 * - merge: the same concept twice or more ("Market" + "Markets", "Musée › Museum", "Teahouse" +
 *   "Tea room" + "Salon de thé", a top-level "Glaces" and "Restaurant › Glaces", a sub-tag under
 *   several parents). Kept: one under the concept's usual parent when it has one and I have that
 *   parent ("Café › Petit-déjeuner", "Snack › Bagels"), else a top-level one, else one in my
 *   language, else the one with the most places;
 * - move: a tag whose concept usually sits under a tag I have, elsewhere ("Brunch" → "Café › Brunch");
 * - rename: a name that means another concept where it is ("Snack › Grec" → "Snack › Kebab");
 * - translate: a name in another language than mine that the dictionary knows ("African" →
 *   "Africaine"), as its label in my language (the name stays its label in its own language).
 * Each one can be accepted, rejected or edited (another kept tag, another parent, another label).
 *
 * Applying never loses an assignment: every place of a merged tag gets the kept one (once, even
 * when it had both; the main tag follows), its sub-tags and friends' links move to the kept tag,
 * which keeps its color and icon and gains the merged tags' labels and OSM categories; the merged
 * tags go to the trash. `undoTidy` puts everything back, place by place against what changed
 * since (an assignment edited in between is kept).
 */
import type { TagMappingRecord } from '@triangulair/data';

import { conceptById, conceptLabel, conceptOf, conceptOfLabel, labelLang, storedName, TAG_LANGS, tagLabel } from './concepts';

/** A tag as the assistant reads it (my live tags: `TagRecord`). */
export interface TidyTag {
  id: string;
  /** The name as stored. */
  name: string;
  parentId: string | null;
  labels?: Record<string, string>;
  osmCategories: readonly string[];
}

/** One of my saves (its tags, main first or not). */
export interface TidySave {
  placeId: string;
  tagIds: readonly string[];
  mainTagId: string | null;
}

export type TidyKind = 'merge' | 'move' | 'rename' | 'translate';

export interface TidyProposal {
  /** Stable while the tree does not change. */
  id: string;
  kind: TidyKind;
  /** The tag kept (moved, renamed). */
  keepId: string;
  /** Merged into it (merge only). */
  mergeIds: string[];
  /** Its parent afterwards. */
  parentId: string | null;
  /** Its labels afterwards (all languages known). */
  labels: Record<string, string>;
}

const concat = (xs: readonly string[]) => [...xs].sort().join('+');

function labelled(t: TidyTag) {
  return { name: t.name, ...(t.labels && { labels: t.labels }) };
}

/** Concept of each tag, with its parent's concept for names that depend on it. */
function conceptsOf(tags: readonly TidyTag[]): Map<string, string> {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const out = new Map<string, string>();
  const visit = (t: TidyTag, depth: number): string => {
    const known = out.get(t.id);
    if (known) return known;
    const p = t.parentId ? byId.get(t.parentId) : undefined;
    const pc = p && depth < 20 ? visit(p, depth + 1) : null;
    const c = conceptOf(labelled(t), pc);
    out.set(t.id, c);
    return c;
  };
  for (const t of tags) visit(t, 0);
  return out;
}

/** Places per tag (this very tag). */
function placeCount(saves: readonly TidySave[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of saves) for (const id of new Set(s.tagIds)) m.set(id, (m.get(id) ?? 0) + 1);
  return m;
}

/** Whether a tag's own name reads in this language. */
function inLang(t: TidyTag, lang: string): boolean {
  return t.labels?.[lang] === t.name || labelLang(t.name) === lang || (labelLang(t.name) === null && !!conceptOfLabel(t.name));
}

/** Whether a tag's name is the dictionary's label of its concept in this language ("Éthiopienne"). */
function isDictLabel(t: TidyTag, lang: string): boolean {
  const c = conceptOfLabel(t.name);
  return !!c && conceptLabel(c, lang) === t.name;
}

/**
 * The labels of the kept tag: its own, then the merged ones' (labels, then names in the language
 * the dictionary says), then the dictionary's for the languages still missing. `forced`: the
 * concept's labels win (a rename).
 */
export function mergedLabels(keep: TidyTag, merged: readonly TidyTag[], concept: string | null, forced = false): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (lang: string | null, v: string | undefined) => {
    if (lang && v && !out[lang]) out[lang] = v;
  };
  if (forced && concept) for (const l of TAG_LANGS) add(l, conceptLabel(concept, l) ?? undefined);
  for (const [k, v] of Object.entries(keep.labels ?? {})) add(k, v);
  add(labelLang(keep.name), keep.name);
  for (const m of merged) {
    for (const [k, v] of Object.entries(m.labels ?? {})) add(k, v);
    add(labelLang(m.name), m.name);
  }
  if (concept && conceptById(concept)) for (const l of TAG_LANGS) add(l, conceptLabel(concept, l) ?? undefined);
  return out;
}

function sameLabels(a: Readonly<Record<string, string>> | undefined, b: Readonly<Record<string, string>>): boolean {
  const x = a ?? {};
  const keys = new Set([...Object.keys(x), ...Object.keys(b)]);
  for (const k of keys) if ((x[k] ?? '') !== (b[k] ?? '')) return false;
  return true;
}

/** Descendants of a tag (not itself). */
function descendants(id: string, parentOf: ReadonlyMap<string, string | null>): Set<string> {
  const out = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const [t, p] of parentOf) {
      if (p && (p === id || out.has(p)) && !out.has(t) && t !== id) {
        out.add(t);
        grew = true;
      }
    }
  }
  return out;
}

/** The proposals for my tag tree, in tree-ish order (merges first). */
export function analyseTags(tags: readonly TidyTag[], saves: readonly TidySave[], locale: string): TidyProposal[] {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const concept = conceptsOf(tags);
  const counts = placeCount(saves);
  const groups = new Map<string, TidyTag[]>();
  for (const t of tags) {
    const c = concept.get(t.id)!;
    groups.set(c, [...(groups.get(c) ?? []), t]);
  }
  const rank = (a: TidyTag, b: TidyTag) =>
    Number(!!b.parentId === false) - Number(!!a.parentId === false) ||
    Number(inLang(b, locale)) - Number(inLang(a, locale)) ||
    Number(isDictLabel(b, locale)) - Number(isDictLabel(a, locale)) ||
    (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) ||
    a.name.localeCompare(b.name) ||
    (a.id < b.id ? -1 : 1);
  // The tag each concept ends up as (for the usual parents).
  const keptOf = new Map<string, TidyTag>();
  const pickKept = (c: string, list: readonly TidyTag[]): { keep: TidyTag; parentId: string | null } => {
    const home = conceptById(c)?.home;
    const homeTag = home ? (keptOf.get(home) ?? [...(groups.get(home) ?? [])].sort(rank)[0]) : undefined;
    if (homeTag && !list.some((t) => t.id === homeTag.id)) {
      const under = list.filter((t) => t.parentId === homeTag.id).sort(rank);
      return { keep: under[0] ?? [...list].sort(rank)[0]!, parentId: homeTag.id };
    }
    const keep = [...list].sort(rank)[0]!;
    return { keep, parentId: keep.parentId };
  };
  // Concepts without a usual parent first, so the parents' kept tags are known.
  const order = [...groups.keys()].sort((a, b) => Number(!!conceptById(a)?.home) - Number(!!conceptById(b)?.home) || (a < b ? -1 : 1));
  const out: TidyProposal[] = [];
  const handled = new Set<string>();
  for (const c of order) {
    const list = groups.get(c)!;
    if (list.length < 2) continue;
    const { keep, parentId: wanted } = pickKept(c, list);
    keptOf.set(c, keep);
    const merged = list.filter((t) => t.id !== keep.id);
    const mergedIds = new Set(merged.map((t) => t.id));
    // Kept under a merged tag ("Coffee › Café"): it takes that tag's place.
    let parentId = wanted;
    for (let i = 0; parentId && mergedIds.has(parentId) && i < 20; i++) parentId = byId.get(parentId)?.parentId ?? null;
    const ctx = !!conceptById(c) && conceptOfLabel(keep.name) !== c;
    out.push({ id: `merge:${concat(list.map((t) => t.id))}`, kind: 'merge', keepId: keep.id, mergeIds: merged.map((t) => t.id), parentId, labels: mergedLabels(keep, merged, c, ctx) });
    for (const t of list) handled.add(t.id);
  }
  for (const t of tags) {
    if (handled.has(t.id)) continue;
    const c = concept.get(t.id)!;
    keptOf.set(c, keptOf.get(c) ?? t);
  }
  for (const t of [...tags].sort((a, b) => a.name.localeCompare(b.name))) {
    if (handled.has(t.id)) continue;
    const c = concept.get(t.id)!;
    if (!conceptById(c)) continue;
    // A name meaning another concept here ("Snack › Grec"): renamed to it.
    // As it reads in my language (its label in it, else its name).
    const plain = conceptOfLabel(t.labels?.[locale] ?? t.name);
    if (plain !== null && plain !== c) {
      out.push({ id: `rename:${t.id}`, kind: 'rename', keepId: t.id, mergeIds: [], parentId: t.parentId, labels: mergedLabels(t, [], c, true) });
      continue;
    }
    const home = conceptById(c)?.home;
    const homeTag = home ? keptOf.get(home) : undefined;
    if (homeTag && homeTag.id !== t.id && t.parentId !== homeTag.id && !descendants(t.id, new Map(tags.map((x) => [x.id, x.parentId]))).has(homeTag.id)) {
      out.push({ id: `move:${t.id}`, kind: 'move', keepId: t.id, mergeIds: [], parentId: homeTag.id, labels: mergedLabels(t, [], c) });
      continue;
    }
    if (!t.labels?.[locale] && labelLang(t.name) && labelLang(t.name) !== locale && conceptLabel(c, locale)) {
      out.push({ id: `translate:${t.id}`, kind: 'translate', keepId: t.id, mergeIds: [], parentId: t.parentId, labels: mergedLabels(t, [], c) });
    }
  }
  return out;
}

/**
 * The proposal with another tag kept (merge), another parent (move), or another label in my
 * language (any kind).
 */
export function editProposal(
  p: TidyProposal,
  edit: { keepId?: string; parentId?: string | null; label?: string },
  tags: readonly TidyTag[],
  locale: string,
): TidyProposal {
  const byId = new Map(tags.map((t) => [t.id, t]));
  let next: TidyProposal = { ...p, mergeIds: [...p.mergeIds], labels: { ...p.labels } };
  if (edit.keepId && edit.keepId !== p.keepId && byId.has(edit.keepId)) {
    const all = [...new Set([p.keepId, ...p.mergeIds])].filter((id) => id !== edit.keepId);
    const keep = byId.get(edit.keepId)!;
    const mergedIds = new Set(all);
    let parentId = keep.parentId;
    for (let i = 0; parentId && mergedIds.has(parentId) && i < 20; i++) parentId = byId.get(parentId)?.parentId ?? null;
    const c = conceptOf(labelled(keep));
    next = { ...next, kind: 'merge', keepId: keep.id, mergeIds: all, parentId, labels: mergedLabels(keep, all.map((id) => byId.get(id)!).filter(Boolean), conceptById(c) ? c : null) };
  }
  if (edit.parentId !== undefined) next.parentId = edit.parentId;
  if (edit.label !== undefined && edit.label.trim()) next.labels = { ...next.labels, [locale]: edit.label.trim() };
  return next;
}

/** What a proposal reads as: the tags concerned (in my language) and the result. */
export function describeProposal(p: TidyProposal, tags: readonly TidyTag[], locale: string): { from: string[]; to: string } {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const path = (id: string | null, last?: string): string => {
    const names: string[] = [];
    const seen = new Set<string>();
    for (let cur = id; cur && !seen.has(cur); cur = byId.get(cur)?.parentId ?? null) {
      seen.add(cur);
      const t = byId.get(cur);
      if (t) names.unshift(tagLabel(labelled(t), locale));
    }
    return [...names, ...(last ? [last] : [])].join(' › ');
  };
  const keep = byId.get(p.keepId);
  const fromIds = p.kind === 'merge' ? [p.keepId, ...p.mergeIds] : [p.keepId];
  const from = fromIds.map((id) => {
    const t = byId.get(id);
    // As the user wrote it (the result reads in their language).
    return t ? path(t.parentId, t.name) : id;
  });
  const to = path(p.parentId, p.labels[locale] ?? (keep ? tagLabel(labelled(keep), locale) : ''));
  return { from, to };
}

/** The edits applying and undoing need (a DataStore change's transaction satisfies it). */
export interface TidyWriter {
  updateTag(id: string, patch: { parentId?: string | null; name?: string; labels?: Readonly<Record<string, string | null>>; osmCategories?: readonly string[] }): void;
  deleteTag(id: string): unknown;
  restoreTag(id: string): void;
  setSaveTags(placeId: string, tagIds: readonly string[], mainTagId?: string | null): void;
  setTagMapping(personId: string, theirTag: string, myTagId: string | null): void;
}

type SaveState = { tagIds: string[]; mainTagId: string | null };

/** What a batch did, for its undo (JSON). */
export interface TidyUndo {
  /** Merged tags sent to the trash. */
  deleted: string[];
  /** Tags re-parented, with their former parent. */
  parents: { id: string; parentId: string | null }[];
  /** Tags whose labels, name or OSM categories changed, as they were (a label absent: null). */
  tags: { id: string; name: string; labels: Record<string, string | null>; osmCategories: string[] }[];
  /** Friends' tags linked to a merged tag, with that tag. */
  mappings: TagMappingRecord[];
  /** My saves changed, before and after. */
  saves: { placeId: string; before: SaveState; after: SaveState }[];
  /** For the confirmation: proposals applied and places changed. */
  count: number;
}

/**
 * Applies the accepted proposals, in one transaction of the caller's (`DataStore.change`).
 * `saves`, `tags` and `mappings`: my live saves and tags and my friends' tag links, as they are.
 */
export function applyTidy(
  w: TidyWriter,
  proposals: readonly TidyProposal[],
  ctx: { tags: readonly TidyTag[]; saves: readonly TidySave[]; mappings: readonly TagMappingRecord[]; locale: string },
): TidyUndo {
  const byId = new Map(ctx.tags.map((t) => [t.id, t]));
  const parent = new Map(ctx.tags.map((t) => [t.id, t.parentId]));
  const into = new Map<string, string>();
  const resolve = (id: string): string => {
    let cur = id;
    for (let i = 0; i < 50 && into.has(cur); i++) cur = into.get(cur)!;
    return cur;
  };
  const labels = new Map<string, Record<string, string>>();
  const osm = new Map<string, Set<string>>();
  const deleted: string[] = [];
  let count = 0;
  for (const p of proposals) {
    const keep = resolve(p.keepId);
    if (!byId.has(keep) || deleted.includes(keep)) continue;
    count++;
    for (const raw of p.mergeIds) {
      const m = resolve(raw);
      if (m === keep || !byId.has(m) || deleted.includes(m)) continue;
      into.set(m, keep);
      deleted.push(m);
      // Its sub-tags go to the kept tag (the kept tag itself, when under it, takes its place).
      const up = parent.get(m) ?? null;
      for (const [child, p0] of [...parent]) {
        if (p0 !== m) continue;
        // The kept tag itself, or the branch it is in, takes the merged tag's place.
        parent.set(child, child === keep || descendants(child, parent).has(keep) ? up : keep);
      }
      const cats = osm.get(keep) ?? new Set(byId.get(keep)!.osmCategories);
      for (const c of byId.get(m)!.osmCategories) cats.add(c);
      osm.set(keep, cats);
    }
    // The kept tag's parent and labels.
    const target = p.parentId === null ? null : resolve(p.parentId);
    if (target !== keep && (target === null || !descendants(keep, parent).has(target))) parent.set(keep, target);
    labels.set(keep, { ...(labels.get(keep) ?? byId.get(keep)!.labels ?? {}), ...p.labels });
  }
  // Saves: every merged tag replaced by the kept one (once), the main one too.
  const changedSaves: TidyUndo['saves'] = [];
  for (const s of ctx.saves) {
    const tagIds: string[] = [];
    for (const id of s.tagIds) {
      const to = resolve(id);
      if (!tagIds.includes(to)) tagIds.push(to);
    }
    const mainTagId = s.mainTagId === null ? null : resolve(s.mainTagId);
    if (tagIds.length === s.tagIds.length && tagIds.every((id, i) => id === s.tagIds[i]) && mainTagId === s.mainTagId) continue;
    changedSaves.push({ placeId: s.placeId, before: { tagIds: [...s.tagIds], mainTagId: s.mainTagId }, after: { tagIds, mainTagId } });
  }
  for (const s of changedSaves) w.setSaveTags(s.placeId, s.after.tagIds, s.after.mainTagId);
  // Parents: the changed ones detached first, then set (no transient cycle).
  const parents: TidyUndo['parents'] = [];
  for (const t of ctx.tags) if ((parent.get(t.id) ?? null) !== t.parentId && !deleted.includes(t.id)) parents.push({ id: t.id, parentId: t.parentId });
  for (const x of parents) if (x.parentId !== null) w.updateTag(x.id, { parentId: null });
  for (const x of parents) if (parent.get(x.id) !== null) w.updateTag(x.id, { parentId: parent.get(x.id)! });
  // Labels, names, OSM categories of the kept tags.
  const tagsBefore: TidyUndo['tags'] = [];
  for (const id of new Set([...labels.keys(), ...osm.keys()])) {
    if (deleted.includes(id)) continue;
    const t = byId.get(id)!;
    const want = labels.get(id) ?? t.labels ?? {};
    const cats = osm.get(id);
    const name = storedName(labelled(t), want, ctx.locale) || t.name;
    const labelsChanged = !sameLabels(t.labels, want);
    const catsChanged = !!cats && cats.size !== t.osmCategories.length;
    if (!labelsChanged && !catsChanged && name === t.name) continue;
    const prev: Record<string, string | null> = {};
    for (const k of new Set([...Object.keys(t.labels ?? {}), ...Object.keys(want)])) prev[k] = t.labels?.[k] ?? null;
    tagsBefore.push({ id, name: t.name, labels: prev, osmCategories: [...t.osmCategories] });
    w.updateTag(id, { ...(labelsChanged && { labels: want }), ...(name !== t.name && { name }), ...(catsChanged && { osmCategories: [...cats!].sort() }) });
  }
  // Friends' tags linked to a merged tag: to the kept one.
  const mappings: TagMappingRecord[] = [];
  for (const m of ctx.mappings) {
    if (!into.has(m.myTagId)) continue;
    mappings.push({ ...m });
    w.setTagMapping(m.personId, m.theirTag, resolve(m.myTagId));
  }
  // Last, the merged tags to the trash (nothing left on them).
  for (const id of deleted) w.deleteTag(id);
  return { deleted, parents, tags: tagsBefore, mappings, saves: changedSaves, count };
}

/**
 * Undoes a batch: the merged tags back from the trash, parents, labels, links as they were, and on
 * each place changed, what the batch added taken off and what it took off put back (other edits
 * made since are kept). `saves`: my live saves now.
 */
export function undoTidy(w: TidyWriter, u: TidyUndo, saves: readonly TidySave[]): void {
  for (const id of u.deleted) w.restoreTag(id);
  for (const x of u.parents) w.updateTag(x.id, { parentId: null });
  for (const x of u.parents) if (x.parentId !== null) w.updateTag(x.id, { parentId: x.parentId });
  for (const t of u.tags) w.updateTag(t.id, { name: t.name, labels: t.labels, osmCategories: t.osmCategories });
  for (const m of u.mappings) w.setTagMapping(m.personId, m.theirTag, m.myTagId);
  const now = new Map(saves.map((s) => [s.placeId, s]));
  for (const s of u.saves) {
    const cur = now.get(s.placeId);
    if (!cur) continue;
    const added = s.after.tagIds.filter((id) => !s.before.tagIds.includes(id));
    const removed = s.before.tagIds.filter((id) => !s.after.tagIds.includes(id));
    const kept = cur.tagIds.filter((id) => !added.includes(id));
    const tagIds = [...s.before.tagIds.filter((id) => kept.includes(id) || removed.includes(id)), ...kept.filter((id) => !s.before.tagIds.includes(id))];
    const mainTagId = cur.mainTagId === s.after.mainTagId ? s.before.mainTagId : cur.mainTagId;
    w.setSaveTags(s.placeId, tagIds, mainTagId !== null && tagIds.includes(mainTagId) ? mainTagId : (tagIds[0] ?? null));
  }
}

/** Manual merge (tag A into B): one proposal. */
export function mergeProposal(fromId: string, intoId: string, tags: readonly TidyTag[]): TidyProposal | null {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const from = byId.get(fromId);
  const keep = byId.get(intoId);
  if (!from || !keep || fromId === intoId) return null;
  const c = conceptOf(labelled(keep));
  let parentId = keep.parentId;
  if (parentId === fromId) parentId = from.parentId;
  return { id: `merge:${concat([fromId, intoId])}`, kind: 'merge', keepId: intoId, mergeIds: [fromId], parentId, labels: mergedLabels(keep, [from], conceptById(c) ? c : null) };
}

/** Manual move (tag under a parent, or top-level): one proposal (refused: a cycle). */
export function moveProposal(id: string, parentId: string | null, tags: readonly TidyTag[]): TidyProposal | null {
  const t = tags.find((x) => x.id === id);
  if (!t || parentId === id) return null;
  if (parentId && descendants(id, new Map(tags.map((x) => [x.id, x.parentId]))).has(parentId)) return null;
  return { id: `move:${id}`, kind: 'move', keepId: id, mergeIds: [], parentId, labels: { ...(t.labels ?? {}) } };
}
