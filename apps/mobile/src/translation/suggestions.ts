/**
 * "Propose this translation to the author", both sides (transport: packages/sync/src/tr-suggestions.ts).
 *
 * - The reader keeps each proposal in their own document (published to that friend only), keyed
 *   by the friend, the place and the language, with the hash of the original it translates.
 * - The author's app lists the proposals of friends for comments that still have that hash (a
 *   stale one, whose original changed, is discarded) and that the author did not accept already
 *   (same text in that language) or refuse on this device.
 * - The reader's app withdraws a proposal once the author's comment shows it was accepted, once
 *   the original changed, or once the friend's comment is gone.
 */
import { decodeTrSuggestion, encodeTrSuggestion, parseTrSuggestionKey, trSuggestionKey, type TrSuggestion } from '@triangulair/sync';

import { getSetting, setSetting } from '../data/deviceSettings';
import { commentHash } from './hash';

export interface IncomingProposal {
  /** The friend who proposes it. */
  from: string;
  s: TrSuggestion;
}

/** What the app needs of a comment: its text and its versions. */
export interface CommentState {
  comment: string;
  commentTr?: Readonly<Record<string, string>> | null;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The entry to write in my document for a proposal to `friend`. */
export function proposalEntry(friend: string, place: string, lang: string, original: string, text: string, now = Date.now()): [string, string] {
  return [trSuggestionKey(friend, place, lang), encodeTrSuggestion({ place, lang, src: commentHash(original), text: text.trim(), at: day(now) })];
}

/** My proposal to `friend` for this place and language, if any (whatever its state). */
export function myProposal(entries: Readonly<Record<string, string>>, friend: string, place: string, lang: string): TrSuggestion | null {
  const v = entries[trSuggestionKey(friend, place, lang)];
  if (!v) return null;
  try {
    return decodeTrSuggestion(JSON.parse(v));
  } catch {
    return null;
  }
}

/** A proposal's identity for "refused" (the text included: a new text from the same friend shows again). */
export const proposalId = (p: IncomingProposal): string => `${p.from}|${p.s.place}|${p.s.lang}|${p.s.src}|${commentHash(p.s.text)}`;

const REFUSED = 'translation.refusedProposals';
export function refusedProposals(): Set<string> {
  try {
    const v: unknown = JSON.parse(getSetting(REFUSED) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}
export function refuseProposal(p: IncomingProposal): void {
  const s = [...refusedProposals(), proposalId(p)].slice(-500);
  setSetting(REFUSED, JSON.stringify([...new Set(s)]));
}

/**
 * The proposals to show me (author side): for my comments that still have the hash they translate,
 * not accepted yet (no version in that language with the same text), not refused here. One per
 * place and language (the newest).
 */
export function pendingProposals(incoming: readonly IncomingProposal[], mine: (place: string) => CommentState | null, refused: ReadonlySet<string> = new Set()): IncomingProposal[] {
  const best = new Map<string, IncomingProposal>();
  for (const p of incoming) {
    const save = mine(p.s.place);
    if (!save?.comment.trim()) continue;
    if (commentHash(save.comment) !== p.s.src) continue; // stale: the original changed
    if ((save.commentTr?.[p.s.lang] ?? '').trim() === p.s.text.trim()) continue; // accepted
    if (refused.has(proposalId(p))) continue;
    const k = `${p.s.place}\n${p.s.lang}`;
    const cur = best.get(k);
    if (!cur || p.s.at > cur.s.at) best.set(k, p);
  }
  return [...best.values()].sort((a, b) => (a.s.at > b.s.at ? -1 : a.s.at < b.s.at ? 1 : a.s.place < b.s.place ? -1 : 1));
}

/**
 * My proposals to withdraw (reader side): the friend's comment is gone, changed (stale), or has my
 * text in that language (accepted). `theirs(friend, place)`: their comment as I see it, or
 * undefined when I cannot tell (not read yet): then it is kept.
 */
export function proposalsToWithdraw(entries: Readonly<Record<string, string>>, theirs: (friend: string, place: string) => CommentState | null | undefined): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(entries)) {
    const key = parseTrSuggestionKey(k);
    let s: TrSuggestion | null = null;
    try {
      s = decodeTrSuggestion(JSON.parse(v));
    } catch {
      s = null;
    }
    if (!key || !s) {
      out.push(k);
      continue;
    }
    const c = theirs(key.friend, key.place);
    if (c === undefined) continue;
    if (c === null || !c.comment.trim() || commentHash(c.comment) !== s.src || (c.commentTr?.[s.lang] ?? '').trim() === s.text.trim()) out.push(k);
  }
  return out;
}
