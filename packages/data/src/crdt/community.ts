// SPDX-License-Identifier: MPL-2.0
/**
 * Community maps in my Yjs document (spec "Community maps"): the root map `community` holds one
 * nested Y.Map per community map I created, subscribed to or contribute to, keyed by the map's
 * local id. Each entry is a flat set of keys whose values are plain JSON scalars (string, number,
 * boolean). Their meaning belongs to the sync package (packages/sync/src/community): this module only
 * stores them, so the data package knows nothing about the community format.
 *
 * Why the document: every device of mine then holds the same community state (my map key, my
 * pseudonym, my contributions, my moderation decisions as creator), and publishes the same feed.
 * The merge is the document's ordinary one: distinct keys never conflict (contributions and
 * moderation decisions are written under keys of their own, never rewritten in place), and a key
 * written on two devices keeps the last writer's value.
 *
 * Older versions of the app never read this root type; Yjs keeps and re-exports it as it is (spec
 * "Format versions": unknown root types are preserved). Nothing here touches saves, tags or lists,
 * so the projection and its merge paths are unchanged.
 */
import * as Y from 'yjs';
import type { DataDoc, YMap } from './doc.ts';

export const COMMUNITY_ROOT = 'community';
/** At most this many community maps in my document. */
export const MAX_COMMUNITY_MAPS = 200;
/** At most this many keys in one community entry (contributions, moderation decisions, settings). */
export const MAX_COMMUNITY_KEYS = 20_000;
/** Longest key and longest string value accepted. */
export const MAX_COMMUNITY_KEY_CHARS = 200;
export const MAX_COMMUNITY_VALUE_CHARS = 200_000;

export type CommunityValue = string | number | boolean;
/** One community entry as stored: key → value. */
export type CommunityEntry = Record<string, CommunityValue>;

const ID_RE = /^community:[A-Za-z0-9_-]{22}$/;

export function isCommunityEntryId(id: string): boolean {
  return ID_RE.test(id);
}

function root(doc: DataDoc): Y.Map<YMap> {
  return doc.getMap<YMap>(COMMUNITY_ROOT);
}

function validValue(v: unknown): v is CommunityValue {
  if (typeof v === 'string') return v.length <= MAX_COMMUNITY_VALUE_CHARS;
  if (typeof v === 'number') return Number.isFinite(v);
  return typeof v === 'boolean';
}

/** Every community entry of the document (values of unknown types, written by a newer version, are left out). */
export function readCommunities(doc: DataDoc): Record<string, CommunityEntry> {
  const out: Record<string, CommunityEntry> = {};
  for (const [id, m] of root(doc).entries()) {
    if (!isCommunityEntryId(id) || !(m instanceof Y.Map)) continue;
    const e: CommunityEntry = {};
    for (const [k, v] of m.entries()) if (validValue(v)) e[k] = v;
    out[id] = e;
  }
  return out;
}

/** One entry, or null. */
export function readCommunity(doc: DataDoc, id: string): CommunityEntry | null {
  const m = root(doc).get(id);
  if (!(m instanceof Y.Map)) return null;
  const e: CommunityEntry = {};
  for (const [k, v] of m.entries()) if (validValue(v)) e[k] = v;
  return e;
}

/**
 * Writes keys of one entry (creating it when needed): a value sets the key, `null` removes it. Keys
 * not named are left as they are. Call inside a document transaction (`DataStore.editCommunity`).
 */
export function writeCommunity(doc: DataDoc, id: string, patch: Readonly<Record<string, CommunityValue | null>>): void {
  if (!isCommunityEntryId(id)) throw new Error('community: bad map id');
  const r = root(doc);
  let m = r.get(id);
  if (!(m instanceof Y.Map)) {
    if (r.size >= MAX_COMMUNITY_MAPS) throw new Error('community: too many maps');
    m = new Y.Map<unknown>();
    r.set(id, m);
  }
  const entry = m as YMap;
  for (const [k, v] of Object.entries(patch)) {
    if (k.length === 0 || k.length > MAX_COMMUNITY_KEY_CHARS) throw new Error('community: bad key');
    if (v === null) {
      if (entry.has(k)) entry.delete(k);
      continue;
    }
    if (!validValue(v)) throw new Error('community: bad value');
    if (!entry.has(k) && entry.size >= MAX_COMMUNITY_KEYS) throw new Error('community: too many keys');
    // Unchanged values are not written again (no update, no publication).
    if (entry.get(k) === v) continue;
    entry.set(k, v);
  }
}
