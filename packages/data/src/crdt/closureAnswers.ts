// SPDX-License-Identifier: MPL-2.0
/**
 * My answers to closure flags ("Got it", "Still open", "Confirmed closed", "Moved", and "I saw it
 * open" as "Still open") in my Yjs document: the root map `closureAnswers` holds one entry per
 * place id, `{ decision, decidedAt, tagsHash? }` (the fingerprint of the OpenStreetMap tags the
 * flag was read from, the app's `closureTagsHash`). So an answer given on one device counts on
 * all of mine; it is never published to friends (only saves, tags and lists go into what they
 * read). The latest answer of a place wins (`decidedAt`); a write never replaces a newer one.
 *
 * Older versions of the app never read this root type; Yjs keeps and re-exports it as it is (spec
 * "Format versions": unknown root types are preserved). Nothing here touches saves, tags or lists.
 */
import type { DataDoc } from './doc.ts';

export const CLOSURE_ANSWERS_ROOT = 'closureAnswers';
/** At most this many answers in my document (the oldest are dropped first). */
export const MAX_CLOSURE_ANSWERS = 20_000;
const MAX_KEY_CHARS = 300;
const MAX_HASH_CHARS = 200;

export const CLOSURE_DECISIONS = ['closed', 'still_open', 'moved', 'acknowledged'] as const;
export type ClosureDecision = (typeof CLOSURE_DECISIONS)[number];

export interface ClosureAnswer {
  decision: ClosureDecision;
  /** ISO 8601. */
  decidedAt: string;
  tagsHash?: string;
}

const validKey = (k: string) => k.length > 0 && k.length <= MAX_KEY_CHARS;

/** A stored value as an answer, or null when it is not one (tolerant reading). */
export function asClosureAnswer(v: unknown): ClosureAnswer | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const d = o.decision;
  const at = o.decidedAt;
  if (!(CLOSURE_DECISIONS as readonly unknown[]).includes(d) || typeof at !== 'string' || Number.isNaN(Date.parse(at))) return null;
  const hash = typeof o.tagsHash === 'string' && o.tagsHash && o.tagsHash.length <= MAX_HASH_CHARS ? o.tagsHash : undefined;
  return { decision: d as ClosureDecision, decidedAt: at, ...(hash && { tagsHash: hash }) };
}

/** Is `a` newer than `b` (`decidedAt`)? */
export function isNewerAnswer(a: ClosureAnswer, b: ClosureAnswer | null | undefined): boolean {
  return !b || Date.parse(a.decidedAt) > Date.parse(b.decidedAt);
}

/** Every answer of the document (place id → answer); malformed values are left out. */
export function readClosureAnswers(doc: DataDoc): Record<string, ClosureAnswer> {
  const out: Record<string, ClosureAnswer> = {};
  for (const [k, v] of doc.getMap<unknown>(CLOSURE_ANSWERS_ROOT).entries()) {
    const a = validKey(k) ? asClosureAnswer(v) : null;
    if (a) out[k] = a;
  }
  return out;
}

/**
 * Sets answers (an older one than the stored answer is ignored) or removes them (null). Call
 * inside a document transaction. Returns the place ids written.
 */
export function writeClosureAnswers(doc: DataDoc, patch: Readonly<Record<string, ClosureAnswer | null>>): string[] {
  const m = doc.getMap<unknown>(CLOSURE_ANSWERS_ROOT);
  const written: string[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (!validKey(k)) throw new Error('closureAnswers: bad key');
    if (v === null) {
      if (m.has(k)) {
        m.delete(k);
        written.push(k);
      }
      continue;
    }
    const a = asClosureAnswer(v);
    if (!a) throw new Error('closureAnswers: bad value');
    const prev = asClosureAnswer(m.get(k));
    if (prev && !isNewerAnswer(a, prev)) continue;
    if (!prev && m.size >= MAX_CLOSURE_ANSWERS) {
      // Full: the oldest answer makes room.
      let oldest: [string, number] | null = null;
      for (const [key, val] of m.entries()) {
        const t = Date.parse(asClosureAnswer(val)?.decidedAt ?? '') || 0;
        if (!oldest || t < oldest[1]) oldest = [key, t];
      }
      if (oldest) m.delete(oldest[0]);
    }
    m.set(k, { ...a });
    written.push(k);
  }
  return written;
}
