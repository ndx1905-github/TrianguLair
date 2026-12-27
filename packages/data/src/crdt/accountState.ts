// SPDX-License-Identifier: MPL-2.0
/**
 * Account state in my Yjs document: what should follow me on all my devices but is neither a
 * save, a tag nor a list (spec "Synchronization and background", "Settings that follow the
 * account"). Never published to friends: my document is sealed to my own devices. Two root maps:
 *
 * - `accountPrefs`: preferences (translation, theme, language, dismissed hints…), latest change
 *   wins. Key `<name>\n<writing client>` → `{ v: string | null, at: ms }`: each device writes only
 *   its own key, so concurrent changes never overwrite each other in Yjs; the value read is the
 *   one with the latest `at` (ties: the greatest client). A write removes the older keys of the
 *   same name (compact); `v: null` means "back to the default" (removed).
 * - `accountMarks`: a grow-only set of short keys → ms (when first marked): what's new read,
 *   handled and ignored, proposals refused, offers handled. The meaning of the keys belongs to the
 *   app; this module bounds and prunes them (oldest first past `MAX_ACCOUNT_MARKS`, and those
 *   older than `ACCOUNT_MARKS_KEEP_MS`). Concurrent additions of the same key are the same mark.
 *
 * Older versions of the app never read these root types; Yjs keeps and re-exports them as they
 * are (spec "Format versions": unknown root types are preserved).
 */
import type { DataDoc } from './doc.ts';

export const ACCOUNT_PREFS_ROOT = 'accountPrefs';
export const ACCOUNT_MARKS_ROOT = 'accountMarks';
/** Distinct preference names kept (a runaway writer cannot grow the document without bound). */
export const MAX_ACCOUNT_PREFS = 400;
export const MAX_ACCOUNT_PREF_NAME = 120;
export const MAX_ACCOUNT_PREF_VALUE = 32_000;
export const MAX_ACCOUNT_MARKS = 8000;
export const MAX_ACCOUNT_MARK_KEY = 120;
/** Marks older than this are dropped when marks are written (400 days). */
export const ACCOUNT_MARKS_KEEP_MS = 400 * 86_400_000;

export interface AccountPref {
  /** null: removed (the default applies). */
  v: string | null;
  at: number;
}

const validName = (n: string) => n.length > 0 && n.length <= MAX_ACCOUNT_PREF_NAME && !n.includes('\n');
const validMark = (k: string) => k.length > 0 && k.length <= MAX_ACCOUNT_MARK_KEY;

function asPref(v: unknown): AccountPref | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.at !== 'number' || !Number.isFinite(o.at)) return null;
  if (o.v !== null && (typeof o.v !== 'string' || o.v.length > MAX_ACCOUNT_PREF_VALUE)) return null;
  return { v: o.v as string | null, at: o.at };
}

/** Every stored value of each name, with its writer. */
function allPrefs(doc: DataDoc): Map<string, { writer: string; key: string; pref: AccountPref }[]> {
  const out = new Map<string, { writer: string; key: string; pref: AccountPref }[]>();
  for (const [key, raw] of doc.getMap<unknown>(ACCOUNT_PREFS_ROOT).entries()) {
    const i = key.lastIndexOf('\n');
    if (i <= 0) continue;
    const name = key.slice(0, i);
    const pref = validName(name) ? asPref(raw) : null;
    if (!pref) continue;
    const list = out.get(name) ?? [];
    list.push({ writer: key.slice(i + 1), key, pref });
    out.set(name, list);
  }
  return out;
}

/** Latest first: `at`, then the greatest writer (deterministic on every replica). */
const newer = (a: { writer: string; pref: AccountPref }, b: { writer: string; pref: AccountPref }) => a.pref.at > b.pref.at || (a.pref.at === b.pref.at && a.writer > b.writer);

/** The current value of each preference (removed ones included, as `v: null`). */
export function readAccountPrefs(doc: DataDoc): Record<string, AccountPref> {
  const out: Record<string, AccountPref> = {};
  for (const [name, list] of allPrefs(doc)) {
    let best = list[0]!;
    for (const e of list) if (newer(e, best)) best = e;
    out[name] = { ...best.pref };
  }
  return out;
}

/**
 * Sets (or removes, null) preferences at `at`, as `writer` (this device's Yjs client). A value
 * older than the stored one is ignored (latest wins). Call inside a document transaction.
 * Returns the names written.
 */
export function writeAccountPrefs(doc: DataDoc, writer: string, patch: Readonly<Record<string, string | null>>, at: number): string[] {
  if (!writer || writer.includes('\n')) throw new Error('accountPrefs: bad writer');
  if (!Number.isFinite(at)) throw new Error('accountPrefs: bad time');
  const m = doc.getMap<unknown>(ACCOUNT_PREFS_ROOT);
  const all = allPrefs(doc);
  const written: string[] = [];
  for (const [name, v] of Object.entries(patch)) {
    if (!validName(name)) throw new Error('accountPrefs: bad name');
    if (v !== null && (typeof v !== 'string' || v.length > MAX_ACCOUNT_PREF_VALUE)) throw new Error('accountPrefs: bad value');
    const mine = { writer, pref: { v, at } };
    const list = all.get(name) ?? [];
    if (list.some((e) => newer(e, mine))) continue;
    const cur = list.reduce<(typeof list)[number] | null>((b, e) => (!b || newer(e, b) ? e : b), null);
    if (cur && cur.pref.v === v) continue;
    if (!cur && v === null) continue;
    if (!cur && all.size >= MAX_ACCOUNT_PREFS) continue;
    for (const e of list) if (e.writer !== writer) m.delete(e.key);
    m.set(`${name}\n${writer}`, { v, at });
    all.set(name, [{ writer, key: `${name}\n${writer}`, pref: { v, at } }]);
    written.push(name);
  }
  return written;
}

/** Every mark (key → when first marked). */
export function readAccountMarks(doc: DataDoc): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of doc.getMap<unknown>(ACCOUNT_MARKS_ROOT).entries()) if (validMark(k) && typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  return out;
}

/**
 * Adds marks at `at` (a key already marked keeps its time), then prunes the old ones and the
 * oldest past the cap. Call inside a document transaction. Returns the keys added.
 */
export function writeAccountMarks(doc: DataDoc, keys: readonly string[], at: number): string[] {
  if (!Number.isFinite(at)) throw new Error('accountMarks: bad time');
  const m = doc.getMap<unknown>(ACCOUNT_MARKS_ROOT);
  const added: string[] = [];
  for (const k of new Set(keys)) {
    if (!validMark(k)) throw new Error('accountMarks: bad key');
    if (typeof m.get(k) === 'number') continue;
    m.set(k, at);
    added.push(k);
  }
  if (added.length === 0) return added;
  const entries = Object.entries(readAccountMarks(doc));
  const tooOld = at - ACCOUNT_MARKS_KEEP_MS;
  const keep = new Set(
    entries
      .filter(([, t]) => t >= tooOld)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, MAX_ACCOUNT_MARKS)
      .map(([k]) => k),
  );
  for (const k of [...m.keys()]) if (!keep.has(k)) m.delete(k);
  return added.filter((k) => keep.has(k));
}
