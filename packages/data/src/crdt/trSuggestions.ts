// SPDX-License-Identifier: MPL-2.0
/**
 * Translations I propose to friends for their comments ("Propose this translation to the author"),
 * in my Yjs document: the root map `trSuggestions` holds one entry per proposal, keyed by
 * `<friend>\n<place id>\n<language>`, whose value is a JSON text that the sync package reads and
 * publishes (packages/sync/src/tr-suggestions.ts: a small record addressed to that friend only).
 * Here they are only stored, so every device of mine publishes the same proposals.
 *
 * Older versions of the app never read this root type; Yjs keeps and re-exports it as it is (spec
 * "Format versions": unknown root types are preserved). Nothing here touches saves, tags or lists.
 */
import type { DataDoc } from './doc.ts';

export const TR_SUGGESTIONS_ROOT = 'trSuggestions';
/** At most this many proposals in my document (the oldest are dropped by the app first). */
export const MAX_TR_SUGGESTIONS = 2000;
export const MAX_TR_SUGGESTION_KEY_CHARS = 400;
export const MAX_TR_SUGGESTION_VALUE_CHARS = 12_000;

const validKey = (k: string) => k.length > 0 && k.length <= MAX_TR_SUGGESTION_KEY_CHARS && k.split('\n').length === 3;

/** Every proposal of the document (key → JSON text); values of other types are left out. */
export function readTrSuggestions(doc: DataDoc): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of doc.getMap<unknown>(TR_SUGGESTIONS_ROOT).entries()) {
    if (validKey(k) && typeof v === 'string' && v.length <= MAX_TR_SUGGESTION_VALUE_CHARS) out[k] = v;
  }
  return out;
}

/** Sets (a text) or removes (null) proposals. Call inside a document transaction. */
export function writeTrSuggestions(doc: DataDoc, patch: Readonly<Record<string, string | null>>): void {
  const m = doc.getMap<unknown>(TR_SUGGESTIONS_ROOT);
  for (const [k, v] of Object.entries(patch)) {
    if (!validKey(k)) throw new Error('trSuggestions: bad key');
    if (v === null) {
      if (m.has(k)) m.delete(k);
      continue;
    }
    if (typeof v !== 'string' || v.length > MAX_TR_SUGGESTION_VALUE_CHARS) throw new Error('trSuggestions: bad value');
    if (!m.has(k) && m.size >= MAX_TR_SUGGESTIONS) throw new Error('trSuggestions: too many');
    if (m.get(k) !== v) m.set(k, v);
  }
}
