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

import { MAX_COMMENT_TRANSLATIONS, primaryLang } from '@triangulair/data';

import { addAccountMarks, hasAccountMark } from '../data/accountSettings';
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

/**
 * My proposal to `friend` for this place and language, if any (whatever its state). An automatic
 * one (sent by the background translation) is not "proposed by me": null, and proposing by hand
 * replaces it.
 */
export function myProposal(entries: Readonly<Record<string, string>>, friend: string, place: string, lang: string): TrSuggestion | null {
  const v = entries[trSuggestionKey(friend, place, lang)];
  if (!v) return null;
  try {
    const s = decodeTrSuggestion(JSON.parse(v));
    return s && !s.auto ? s : null;
  } catch {
    return null;
  }
}

/** A proposal's identity for "refused" (the text included: a new text from the same friend shows again). */
export const proposalId = (p: IncomingProposal): string => `${p.from}|${p.s.place}|${p.s.lang}|${p.s.src}|${commentHash(p.s.text)}`;

/**
 * Proposals I refused: marks in my document (data/accountSettings.ts), so a refusal on one of my
 * devices holds on all of them (the list this device kept before is carried over once).
 */
const REFUSED_MARK = 'p';
export function refusedProposals(): Pick<ReadonlySet<string>, 'has'> {
  return { has: (id: string) => hasAccountMark(REFUSED_MARK, id) };
}
export function refuseProposal(p: IncomingProposal): void {
  addAccountMarks(REFUSED_MARK, [proposalId(p)]);
}

/**
 * The proposals to show me (author side): for my comments that still have the hash they translate,
 * not accepted yet (no version in that language with the same text), not refused (on any of my devices). One per
 * place and language (the newest).
 */
export function pendingProposals(incoming: readonly IncomingProposal[], mine: (place: string) => CommentState | null, refused: Pick<ReadonlySet<string>, 'has'> = new Set()): IncomingProposal[] {
  const best = new Map<string, IncomingProposal>();
  for (const p of incoming) {
    const save = mine(p.s.place);
    if (!save?.comment.trim()) continue;
    if (commentHash(save.comment) !== p.s.src) continue; // stale: the original changed
    if ((save.commentTr?.[p.s.lang] ?? '').trim() === p.s.text.trim()) continue; // accepted
    if (refused.has(proposalId(p))) continue;
    // A friend's automatic translation is attached on its own (`autoAttachments`), never asked.
    if (p.s.auto) continue;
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
    // An automatic one is done once their comment has any version in that language (theirs wins).
    else if (s.auto && Object.keys(c.commentTr ?? {}).some((l) => primaryLang(l) === primaryLang(s!.lang))) out.push(k);
  }
  return out;
}

/** The entry for my automatic translation of a friend's comment, sent to that friend only (author side attaches it). */
export function autoProposalEntry(friend: string, place: string, lang: string, original: string, text: string, now = Date.now()): [string, string] {
  return [trSuggestionKey(friend, place, lang), encodeTrSuggestion({ place, lang, src: commentHash(original), text: text.trim().slice(0, 5000), at: day(now), auto: true })];
}

/**
 * Author side: friends' automatic translations of my comments to attach, without asking: the
 * comment still has the hash they translate and has no version in that language (a version I
 * wrote, or one already attached, is never replaced). One per place and language (the newest).
 * The version then goes with my comment, under its visibility, like any version of mine.
 */
export function autoAttachments(incoming: readonly IncomingProposal[], mine: (place: string) => CommentState | null): { place: string; lang: string; text: string; src: string }[] {
  const best = new Map<string, IncomingProposal>();
  for (const p of incoming) {
    if (!p.s.auto) continue;
    const save = mine(p.s.place);
    if (!save?.comment.trim() || commentHash(save.comment) !== p.s.src) continue;
    if (Object.keys(save.commentTr ?? {}).some((l) => primaryLang(l) === primaryLang(p.s.lang))) continue;
    if (Object.keys(save.commentTr ?? {}).length >= MAX_COMMENT_TRANSLATIONS) continue;
    const k = `${p.s.place}\n${primaryLang(p.s.lang)}`;
    const cur = best.get(k);
    if (!cur || p.s.at > cur.s.at) best.set(k, p);
  }
  return [...best.values()].map((p) => ({ place: p.s.place, lang: p.s.lang, text: p.s.text, src: p.s.src }));
}
