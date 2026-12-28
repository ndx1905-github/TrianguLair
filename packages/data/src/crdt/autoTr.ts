// SPDX-License-Identifier: MPL-2.0
/**
 * Automatic translations of comments I read, and the claims of the background queue, in my Yjs
 * document (root map `autoTr`), so that every device of mine shows them and a comment is
 * translated once for all of them (spec "Automatic translation of the stock of comments"):
 *
 * - `r\n<comment hash>\n<language>` → JSON `{"t": translation, "s": detected source language,
 *   "at": ms}`: a comment by someone else translated into my language. Never published: my
 *   document is sealed to my own devices.
 * - `c\n<comment hash>\n<language>` → JSON `{"d": device, "x": expiry ms}`: a device of mine is
 *   translating it (the other devices skip it until the expiry). Removed when done.
 * - `f\n<comment hash>\n<language>` → JSON `{"n": failures, "r": reason, "at": ms, "nx": next try
 *   ms, "g": 1 when given up}`: the background queue failed on it (every device waits, and shows the
 *   same « non traduisible » count). Removed when it is translated.
 *
 * Nothing here changes a comment: translations are kept beside the originals. The meaning of the
 * values belongs to the app (apps/mobile/src/translation/stock.ts); this module bounds and stores
 * them. Older versions of the app never read this root type; Yjs keeps and re-exports it as it is
 * (spec "Format versions": unknown root types are preserved).
 */
import type { DataDoc } from './doc.ts';

export const AUTO_TR_ROOT = 'autoTr';
/** At most this many entries (translations, claims and failures); the app drops the oldest first. */
export const MAX_AUTO_TR = 6000;
export const MAX_AUTO_TR_KEY_CHARS = 200;
export const MAX_AUTO_TR_VALUE_CHARS = 12_000;

const validKey = (k: string): boolean => {
  if (k.length === 0 || k.length > MAX_AUTO_TR_KEY_CHARS) return false;
  const parts = k.split('\n');
  return parts.length === 3 && (parts[0] === 'r' || parts[0] === 'c' || parts[0] === 'f') && !!parts[1] && !!parts[2];
};

/** Every entry (key → JSON text); values of other types are left out. */
export function readAutoTr(doc: DataDoc): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of doc.getMap<unknown>(AUTO_TR_ROOT).entries()) {
    if (validKey(k) && typeof v === 'string' && v.length <= MAX_AUTO_TR_VALUE_CHARS) out[k] = v;
  }
  return out;
}

/** One entry, or null. */
export function readAutoTrEntry(doc: DataDoc, key: string): string | null {
  const v = doc.getMap<unknown>(AUTO_TR_ROOT).get(key);
  return validKey(key) && typeof v === 'string' && v.length <= MAX_AUTO_TR_VALUE_CHARS ? v : null;
}

/** Sets (a text) or removes (null) entries. Call inside a document transaction. */
export function writeAutoTr(doc: DataDoc, patch: Readonly<Record<string, string | null>>): void {
  const m = doc.getMap<unknown>(AUTO_TR_ROOT);
  for (const [k, v] of Object.entries(patch)) {
    if (!validKey(k)) throw new Error('autoTr: bad key');
    if (v === null) {
      if (m.has(k)) m.delete(k);
      continue;
    }
    if (typeof v !== 'string' || v.length > MAX_AUTO_TR_VALUE_CHARS) throw new Error('autoTr: bad value');
    if (!m.has(k) && m.size >= MAX_AUTO_TR) throw new Error('autoTr: too many');
    if (m.get(k) !== v) m.set(k, v);
  }
}
