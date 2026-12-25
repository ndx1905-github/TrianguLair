// SPDX-License-Identifier: MPL-2.0
/**
 * Translations proposed to a friend for their comments ("Propose this translation to the author",
 * spec "Comment languages"). The reader of a friend's comment keeps each proposal in their own
 * document (data package, root `trSuggestions`) and publishes them in their own storage, in a
 * small lists pack sealed to that friend only (and to the reader's own key, like every pack):
 *
 *   {"type":"FeatureCollection","triangulair":{"kind":"lists","version":1,"minor":2,"lists":[],
 *     "translation_suggestions":[{"place":"osm:node/1","lang":"en","src":"<hash of the original>",
 *                                 "text":"…","at":"2026-12-21"}]},"features":[]}
 *
 * A record is keyed by the friend's place (their comment), the language and the hash of the
 * original it translates: the author's app shows it only while their comment still has that hash
 * (stale proposals are discarded) and while they have no version in that language that is the
 * same text. Backward compatible: a reader of lists minor 1 reads the pack leniently (no list, no
 * place) and ignores the member.
 */
import { packHash, type SharingCert } from '@triangulair/crypto';
import { MAX_TRANSLATION_CHARS, isLocalPlaceId, normalizeLangTag, parseOsmPlaceId } from '@triangulair/data';
import { audienceOf } from './audience.ts';
import type { Contact } from './contacts.ts';
import type { DesiredListPack } from './list-packs.ts';
import { LISTS_VERSION } from './lists.ts';
import { utf8 } from './payload.ts';

export interface TrSuggestion {
  /** The friend's place (their comment on it). */
  place: string;
  /** Language of the proposed translation. */
  lang: string;
  /** Hash of the original comment it translates (8 to 64 URL-safe characters). */
  src: string;
  text: string;
  /** Day it was proposed (`YYYY-MM-DD`). */
  at: string;
  /**
   * Made automatically by the reader's background translation (not written by them): the author's
   * app attaches it on its own, as an automatic version beside the original, when the comment still
   * has that hash and no version in that language (the author can remove it). Older apps ignore
   * the field and show it as an ordinary proposal.
   */
  auto?: true;
}

/** Proposals to one friend in one pack (the newest first when there are more). */
export const MAX_TR_SUGGESTIONS_PER_FRIEND = 200;
/** Proposals older than this are no longer published. */
export const TR_SUGGESTION_TTL_MS = 90 * 24 * 3600 * 1000;
/** The lists minor that carries `translation_suggestions`. */
export const TR_SUGGESTIONS_MINOR = 2;

const SRC_RE = /^[A-Za-z0-9_-]{8,64}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One proposal as read from untrusted data, or null (tolerant: a bad record is skipped, never an error). */
export function decodeTrSuggestion(v: unknown): TrSuggestion | null {
  if (!isObj(v)) return null;
  const { place, lang, src, text, at, auto } = v;
  if (typeof place !== 'string' || place.length > 100 || (!parseOsmPlaceId(place) && !isLocalPlaceId(place))) return null;
  if (typeof lang !== 'string' || normalizeLangTag(lang) !== lang) return null;
  if (typeof src !== 'string' || !SRC_RE.test(src)) return null;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TRANSLATION_CHARS || CONTROL_RE.test(text)) return null;
  if (typeof at !== 'string' || !DAY_RE.test(at) || !Number.isFinite(Date.parse(at))) return null;
  return { place, lang, src, text, at, ...(auto === true && { auto: true as const }) };
}

/** The value stored in my document for a proposal (canonical JSON). */
export function encodeTrSuggestion(s: TrSuggestion): string {
  const d = decodeTrSuggestion(s);
  if (!d) throw new TypeError('invalid translation proposal');
  return JSON.stringify({ place: d.place, lang: d.lang, src: d.src, text: d.text, at: d.at, ...(d.auto && { auto: true }) });
}

/** The key of a proposal in my document: the friend (their identity), their place, the language. */
export const trSuggestionKey = (friend: string, place: string, lang: string): string => `${friend}\n${place}\n${lang}`;

export function parseTrSuggestionKey(k: string): { friend: string; place: string; lang: string } | null {
  const [friend, place, lang, ...rest] = k.split('\n');
  return friend && place && lang && !rest.length ? { friend, place, lang } : null;
}

/** The body of a pack of proposals to one friend. */
export function suggestionsBody(list: readonly TrSuggestion[]): Uint8Array {
  const items = [...list]
    .sort((a, b) => (a.place < b.place ? -1 : a.place > b.place ? 1 : a.lang < b.lang ? -1 : a.lang > b.lang ? 1 : 0))
    .map((s) => ({ place: s.place, lang: s.lang, src: s.src, text: s.text, at: s.at, ...(s.auto && { auto: true }) }));
  const meta = { kind: 'lists', version: LISTS_VERSION, minor: TR_SUGGESTIONS_MINOR, lists: [], translation_suggestions: items };
  return utf8(JSON.stringify({ type: 'FeatureCollection', triangulair: meta, features: [] }));
}

/** The `translation_suggestions` member of a lists payload (bad records skipped, bounded). */
export function readSuggestionsMember(v: unknown): TrSuggestion[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: TrSuggestion[] = [];
  for (const x of v.slice(0, MAX_TR_SUGGESTIONS_PER_FRIEND)) {
    const s = decodeTrSuggestion(x);
    if (!s) continue;
    const k = `${s.place}\n${s.lang}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

/**
 * The packs of proposals my next publication should hold: one per friend that I have proposals
 * for (still a contact of mine), sealed to that friend and to me only. Proposals older than
 * `TR_SUGGESTION_TTL_MS` are left out.
 */
export function desiredSuggestionPacks(input: {
  myCert: SharingCert;
  contacts: readonly Contact[];
  /** My document's proposals (key → JSON text, DataStore.trSuggestions()). */
  entries: Readonly<Record<string, string>>;
  now: Date;
}): DesiredListPack[] {
  const byOwner = new Map(input.contacts.map((c) => [c.owner, c]));
  const groups = new Map<string, TrSuggestion[]>();
  const oldest = input.now.getTime() - TR_SUGGESTION_TTL_MS;
  for (const [k, v] of Object.entries(input.entries)) {
    const key = parseTrSuggestionKey(k);
    if (!key || !byOwner.has(key.friend)) continue;
    let s: TrSuggestion | null = null;
    try {
      s = decodeTrSuggestion(JSON.parse(v));
    } catch {
      s = null;
    }
    if (!s || s.place !== key.place || s.lang !== key.lang || Date.parse(s.at) < oldest) continue;
    let g = groups.get(key.friend);
    if (!g) groups.set(key.friend, (g = []));
    g.push(s);
  }
  const out: DesiredListPack[] = [];
  for (const [owner, list] of groups) {
    const c = byOwner.get(owner)!;
    const newest = list.sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0)).slice(0, MAX_TR_SUGGESTIONS_PER_FRIEND);
    const audience = audienceOf([input.myCert.key, c.sharingCert.key]);
    const body = suggestionsBody(newest);
    out.push({ audience, body, h: packHash(body), role: 'suggestions', lists: [] });
  }
  return out;
}
