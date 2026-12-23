// SPDX-License-Identifier: MPL-2.0
/**
 * Undoing the one-time "Lire commentaire" → "⚠ Read before going" migration of 0.9.0-beta.46.
 *
 * That migration, in one transaction of one device, (1) set `warning` on every save of mine tagged
 * with a tag named "Lire commentaire" / "Read comment", (2) removed the tag from them (and moved
 * their main tag when it was that tag), (3) moved the tag to the trash. It kept no record of the
 * places it changed: the tag was removed from the saves *before* its deletion, so the trash entry
 * lists no former assignment either, and `warning` has no date.
 *
 * What identifies its work exactly is the Yjs history itself. Every write is an item with an id
 * (client, clock); the clocks of one device grow by one per written value and one transaction's
 * writes are contiguous. The tag's deletion slot (`d:<client>`, written last) is an item of the
 * migrating device; walking that device's items backwards from it, the transaction is the run of
 * items that are exactly what the migration wrote — `warning`, `updatedAt`, `mainTagId` on save
 * entries, then the deletion of the tags (`d:`, `updatedAt`, a sub-tag's undo record) — and it stops at the first item that is
 * anything else. A deletion of such a tag is a migration when that run holds a `warning` on a save
 * from which the tag was removed (a deleted `t:<tag>` item in that entry's history), and the
 * device left the tag on no place it had written it on (a tag trashed by hand stays on its places).
 *
 * The revert, per migration found (and not reverted yet):
 * - the tag comes back from the trash (`restoreTag`: a sub-tag gets its sub-tags back too);
 * - it is set again on every save whose `warning` the migration wrote and that lost the tag (its
 *   `t:<tag>` key exists in the entry's history and is deleted now), and it is the main tag again
 *   where the migration moved the main tag (and nobody chose another one since);
 * - `warning` is cleared where the current value is still the migration's item. A flag set again
 *   by hand afterwards is a newer item and stays; a flag cleared by hand stays cleared.
 * - a marker `rv:<client>:<clock>` (the migration's deletion item) is written on the tag: the
 *   revert of that migration never runs twice, on any device (the marker syncs with the tag).
 *   Two devices reverting at the same time write the same values (set keys, delete keys), which
 *   merge without conflict.
 *
 * A tag trashed by the migration while no place used it leaves no `warning` to recognise it: such a
 * tag, still in the trash, deleted after `since`, with no marker at all and no place carrying it, is
 * restored too (marker `rv:-`).
 */
import * as Y from 'yjs';

import { readDeletedAt, roots, saveEntry, type DataDoc, type DocTx, type YMap } from './doc.ts';

const SEP = '\n';
const TAG = 't:';
const DELETED = 'd:';
const MARK = 'rv:';
const SAVE_KEYS = new Set(['warning', 'updatedAt', 'mainTagId']);
const TAG_KEYS = new Set(['updatedAt', 'parentId', 'inherited']);

type Struct = Y.Item | Y.GC;

/** One migration: the device and the clock of the tag's deletion item, and the clocks it wrote from. */
interface Migration {
  tagId: string;
  client: number;
  /** Clock of the deletion slot item (the end of the run, exclusive). */
  clock: number;
  /** Lowest clock of the run. */
  from: number;
  /** Save entries whose `warning` it wrote. */
  flagged: Set<YMap>;
}

export interface WarningRevertPlan {
  /** Tags to take out of the trash (ids), with the markers to write on each. */
  tags: { id: string; restore: boolean; marks: string[] }[];
  /** Per place: the tags to set again, the main tag to put back (or null), whether to clear `warning`. */
  places: { placeId: string; tagIds: string[]; main: string | null; clearWarning: boolean }[];
}

export interface WarningRevertResult {
  /** Names of the tags restored (or re-assigned). */
  tags: string[];
  /** Places that got a tag back. */
  places: number;
  /** Places whose flag was cleared. */
  cleared: number;
}

function itemsOfKey(m: YMap, key: string): Y.Item[] {
  const out: Y.Item[] = [];
  for (let it: Y.Item | null = m._map.get(key) ?? null; it; it = it.left) if (it.parentSub === key) out.push(it);
  return out;
}

function isSaveEntry(r: ReturnType<typeof roots>, parent: unknown): parent is YMap {
  return parent instanceof Y.Map && parent._item?.parent === r.saves;
}

function entryKey(e: YMap): string | null {
  return e._item?.parentSub ?? null;
}

/** The migration transaction that ends at the deletion item `end`, or null when it is not one. */
function migrationRun(doc: DataDoc, r: ReturnType<typeof roots>, tagId: string, end: Y.Item): Migration | null {
  const structs = doc.store.clients.get(end.id.client) as Struct[] | undefined;
  if (!structs) return null;
  let i = Y.findIndexSS(structs as never, end.id.clock) - 1;
  let from = end.id.clock;
  const flagged = new Set<YMap>();
  for (; i >= 0; i--) {
    const s = structs[i]!;
    if (!(s instanceof Y.Item)) break;
    const sub = s.parentSub;
    if (sub === null) break;
    if (isSaveEntry(r, s.parent)) {
      if (!SAVE_KEYS.has(sub)) break;
      if (sub === 'warning') flagged.add(s.parent);
    } else if (s.parent instanceof Y.Map && (s.parent as YMap)._item?.parent === r.tags) {
      // The deletion of the tags (a sub-tag's: its undo record, its sub-tags moved up).
      if (!TAG_KEYS.has(sub) && !sub.startsWith(DELETED)) break;
    } else if (s.parent !== r.tagMappings) break;
    from = s.id.clock;
  }
  // The migration removed the tag from the places it flagged: at least one of them must have had
  // it removed (a deleted `t:` item; a flag set by hand just before trashing the tag by hand is
  // not one, the tag is still on that place).
  for (const e of flagged) if (itemsOfKey(e, TAG + tagId).length === 0) flagged.delete(e);
  const lost = [...flagged].some((e) => itemsOfKey(e, TAG + tagId).some((it) => it.deleted));
  if (!lost) return null;
  // And it left the tag on no place it knew of: a place still carrying it by an earlier write of the
  // same device means a deletion by hand (the tag stays on its places until restored).
  for (const e of r.saves.values()) {
    if (readDeletedAt(e) !== null) continue; // the migration skipped the trash
    const it = e._map.get(TAG + tagId);
    if (it && !it.deleted && it.id.client === end.id.client && it.id.clock < end.id.clock) return null;
  }
  return lost ? { tagId, client: end.id.client, clock: end.id.clock, from, flagged } : null;
}

const inRun = (it: Y.Item, runs: readonly Migration[]) =>
  runs.some((m) => it.id.client === m.client && it.id.clock >= m.from && it.id.clock < m.clock);

const markOf = (m: Pick<Migration, 'client' | 'clock'>) => `${MARK}${m.client.toString(36)}:${m.clock}`;

/**
 * What the revert would do (pure: reads the document). `isWarningTag` recognises the tag names
 * (the app folds case and accents); `since`: deletions older than this are not the migration's
 * (only used for unused tags, which leave no other trace).
 */
export function planWarningRevert(doc: DataDoc, isWarningTag: (name: string) => boolean, since: number): WarningRevertPlan {
  const r = roots(doc);
  const candidates: [string, YMap][] = [];
  for (const [id, t] of r.tags.entries()) {
    const name = t.get('name');
    if (typeof name === 'string' && isWarningTag(name)) candidates.push([id, t]);
  }
  if (candidates.length === 0) return { tags: [], places: [] };
  const runs: Migration[] = [];
  const tags: WarningRevertPlan['tags'] = [];
  const assigned = (tagId: string) => {
    for (const e of r.saves.values()) if (e.has(TAG + tagId)) return true;
    return false;
  };
  for (const [id, t] of candidates) {
    const done = new Set([...t.keys()].filter((k) => k.startsWith(MARK)));
    const mine: Migration[] = [];
    for (const key of t._map.keys()) {
      if (!key.startsWith(DELETED)) continue;
      for (const it of itemsOfKey(t, key)) {
        const m = migrationRun(doc, r, id, it);
        if (m && !done.has(markOf(m))) mine.push(m);
      }
    }
    const deleted = [...t.keys()].some((k) => k.startsWith(DELETED));
    if (mine.length > 0) {
      runs.push(...mine);
      tags.push({ id, restore: deleted, marks: mine.map(markOf) });
    } else if (deleted && done.size === 0 && !assigned(id)) {
      // Trashed while unused: restored if the deletion is recent enough (no other trace).
      let at = 0;
      for (const k of t.keys()) if (k.startsWith(DELETED)) at = Math.max(at, Number(t.get(k)) || 0);
      if (at >= since) tags.push({ id, restore: true, marks: [`${MARK}-`] });
    }
  }
  const byPlace = new Map<string, WarningRevertPlan['places'][number]>();
  const reverted = new Set(runs.map((m) => m.tagId));
  for (const m of runs) {
    for (const e of m.flagged) {
      const key = entryKey(e);
      if (key === null) continue;
      const placeId = key.split(SEP)[0]!;
      const p = byPlace.get(placeId) ?? { placeId, tagIds: [], main: null, clearWarning: false };
      byPlace.set(placeId, p);
      // The tags it lost: in the entry's history, deleted now (any tag of the same name the
      // migration removed in that transaction).
      for (const tagId of reverted) {
        if (p.tagIds.includes(tagId) || e.has(TAG + tagId)) continue;
        if (itemsOfKey(e, TAG + tagId).length > 0) p.tagIds.push(tagId);
      }
      // Only on the entry the place reads from (an entry folded into another one is not shown).
      const w = e._map.get('warning');
      if (w && !w.deleted && inRun(w, runs) && saveEntry(doc, placeId) === e) p.clearWarning = true;
      const main = e._map.get('mainTagId');
      if (main && !main.deleted && inRun(main, runs) && p.tagIds.length > 0) p.main = p.tagIds[0]!;
    }
  }
  const places = [...byPlace.values()].filter((p) => p.tagIds.length > 0 || p.clearWarning).sort((a, b) => (a.placeId < b.placeId ? -1 : 1));
  return { tags, places };
}

/**
 * Applies a plan in the caller's transaction (`DataStore.change`). Markers are written last, so a
 * failure leaves the revert to the next attempt.
 */
export function applyWarningRevert(doc: DataDoc, tx: DocTx, plan: WarningRevertPlan, now: number): WarningRevertResult {
  const r = roots(doc);
  const names: string[] = [];
  for (const t of plan.tags) {
    if (t.restore) tx.restoreTag(t.id);
    const name = r.tags.get(t.id)?.get('name');
    if (typeof name === 'string' && !names.includes(name)) names.push(name);
  }
  let places = 0;
  let cleared = 0;
  for (const p of plan.places) {
    for (const tagId of p.tagIds) tx.addSaveTag(p.placeId, tagId);
    if (p.tagIds.length) places++;
    const e = p.main ? saveEntry(doc, p.placeId) : null;
    if (e && p.main && e.has(TAG + p.main) && e.get('mainTagId') !== p.main) e.set('mainTagId', p.main);
    if (p.clearWarning) {
      tx.updateSave(p.placeId, { warning: false });
      cleared++;
    }
  }
  for (const t of plan.tags) {
    const m = r.tags.get(t.id);
    if (m) for (const k of t.marks) m.set(k, now);
  }
  return { tags: names, places, cleared };
}

/** What `revertWarningMigration` needs of a `DataStore`. */
export interface WarningRevertStore {
  readonly doc: DataDoc;
  change<T>(fn: (tx: DocTx) => T, message?: string): T;
}

/** Plans and applies the revert in one change; nothing is written when there is nothing to undo. */
export function revertWarningMigration(store: WarningRevertStore, isWarningTag: (name: string) => boolean, since: number, now: number): WarningRevertResult | null {
  const plan = planWarningRevert(store.doc, isWarningTag, since);
  if (plan.tags.length === 0) return null;
  return store.change((tx) => applyWarningRevert(store.doc, tx, plan, now), 'warning-revert');
}
