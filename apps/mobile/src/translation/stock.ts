/**
 * The automatic French ↔ English translation of the whole stock (spec "Automatic translation of
 * the stock of comments"): pure planning, unit-tested; agent.tsx runs it with BackgroundTranslator.
 *
 * What it translates, in this order (`buildStock`):
 *
 * 1. my tags and sub-tags with a name in one language only: the missing French or English name
 *    (few and cheap), saved as a label marked "filled automatically" (never over a label I set);
 * 2. my comments (places, zones) and my reviews in community maps: into the other language, kept
 *    beside the original as my version marked automatic, published with the comment (friends and
 *    community readers get it without a translator of their own);
 * 3. comments by others that I read (friends, community contributors, accepted suggestions
 *    without an account) in the other language than my app's, unless their author published a
 *    version in it: into my app language, kept in my document (`autoTr`, synced to my devices,
 *    never published), so each comment is translated once for all my devices.
 *
 * Within 2 and 3: comments of places on screen first, then the most viewed, then the newest. A
 * comment of unknown language (another language, too short, mixed: `detectFrEn`) is skipped. A
 * comment edited since its translation has a new hash: its translation is made again (mine), or a
 * new one is made for the new text (others').
 *
 * Two devices: before translating, a device writes a claim (`c\n<hash>\n<lang>`, an expiry) in my
 * document; the other devices skip claimed items until the expiry (best effort: it depends on how
 * soon the documents sync).
 */
import { primaryLang, type CommentTranslations } from '@triangulair/data';

import { detectFrEn } from './detect';
import { commentHash } from './hash';

export type FrEn = 'fr' | 'en';
export type StockKind = 'tag' | 'mine' | 'community' | 'other';

export interface StockItem {
  /** Dedupe key: one item per (source, target language). Also the claim's key. */
  key: string;
  kind: StockKind;
  /** Hash of the source text (`commentHash`). */
  hash: string;
  text: string;
  source: FrEn;
  target: FrEn;
  /** Whose text: null (mine), a friend's or contributor's owner id, or 'public'. */
  author: string | null;
  placeId?: string;
  map?: string;
  p?: string;
  tagId?: string;
  /** The tag's name when its source label is not stored in `labels` (written with the translation). */
  sourceLabel?: { lang: FrEn; text: string };
  /** Priority inputs. */
  visible: boolean;
  views: number;
  at: number;
}

export const otherLang = (l: FrEn): FrEn => (l === 'fr' ? 'en' : 'fr');
const asFrEn = (l: string | null | undefined): FrEn | null => {
  if (!l) return null;
  const p = primaryLang(l);
  return p === 'fr' || p === 'en' ? p : null;
};

/** The language of a comment: its author's tag when French or English, else the detector's guess. */
export function frEnOf(text: string, lang: string | null | undefined): FrEn | null {
  // An author's tag in another language: not translated (the feature is French ↔ English).
  if (lang) return asFrEn(lang);
  return detectFrEn(text);
}

/** A version in the target language (exact tag or same primary language), its tag, or null. */
function versionIn(tr: CommentTranslations | null | undefined, target: FrEn): string | null {
  return Object.keys(tr ?? {}).find((k) => primaryLang(k) === target) ?? null;
}

// ------------------------------------------------------------------ inputs

export interface TagInputLite {
  id: string;
  name: string;
  labels?: Readonly<Record<string, string>> | undefined;
  /** Labels filled automatically (language → hash of the label they come from). */
  auto?: Readonly<Record<string, string>> | undefined;
  deleted?: boolean;
}
export interface MineInput {
  placeId: string;
  comment: string;
  commentLang?: string | null;
  commentTr?: CommentTranslations | null;
  /** Automatic versions (language → hash of the comment they were made from). */
  commentTrAuto?: Readonly<Record<string, string>> | null;
  updatedAt: number;
}
export interface CommunityMineInput {
  map: string;
  p: string;
  comment: string;
  lang: string | null;
  tr: Readonly<Record<string, string>>;
  tra: readonly string[];
  at: number;
}
export interface OtherInput {
  placeId: string;
  author: string;
  comment: string;
  commentLang?: string | null;
  /** Their own versions (the author's, published with the comment). */
  commentTr?: CommentTranslations | null;
  updatedAt: number;
}

export interface StockInput {
  tags?: readonly TagInputLite[];
  mine?: readonly MineInput[];
  community?: readonly CommunityMineInput[];
  others?: readonly OtherInput[];
  /** My app language: what comments by others are translated into (only French or English). */
  reader: string;
  /** `autoTr` entries of my document (key → JSON). */
  synced: Readonly<Record<string, string>>;
  /** Places on screen (their comments come first). */
  visible?: ReadonlySet<string>;
  /** How many times a place was viewed (most viewed first). */
  views?: ReadonlyMap<string, number>;
  /** Dictionary label of a tag in a language (tags the app already names in both: skipped). */
  builtinLabel?: (t: TagInputLite, lang: FrEn) => string | null;
  /** Guess of a tag name's language when its labels say nothing (default: `detectFrEn`). */
  tagLang?: (name: string) => FrEn | null;
  /** This device and now, for claims. */
  device: string;
  now: number;
}

export interface Stock {
  /** What remains, in order, claims by other devices left out. */
  items: StockItem[];
  /** Translated already (mine and others', tags included). */
  done: number;
  /** done + remaining (claimed by another device included). */
  total: number;
}

export const readKey = (hash: string, lang: string): string => `r\n${hash}\n${lang}`;
export const claimKey = (item: Pick<StockItem, 'key'>): string => {
  const [h, l] = item.key.split('|');
  return `c\n${h}\n${l}`;
};

/** A synced translation of a comment by someone else into `lang`, or null. */
export function syncedTranslation(get: (key: string) => string | null | undefined, text: string, lang: string): { text: string; source: string | null } | null {
  const raw = get(readKey(commentHash(text), primaryLang(lang)));
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { t?: unknown; s?: unknown };
    return typeof v.t === 'string' && v.t.trim() ? { text: v.t, source: typeof v.s === 'string' ? v.s : null } : null;
  } catch {
    return null;
  }
}

/** The JSON of a synced translation. */
export const readValue = (text: string, source: FrEn, now: number): string => JSON.stringify({ t: text.slice(0, 5000), s: source, at: now });

/** A claim by another device, still valid. */
export function claimedElsewhere(raw: string | null | undefined, device: string, now: number): boolean {
  if (!raw) return false;
  try {
    const v = JSON.parse(raw) as { d?: unknown; x?: unknown };
    return typeof v.d === 'string' && v.d !== device && typeof v.x === 'number' && v.x > now;
  } catch {
    return false;
  }
}

/** How long a claim holds (a translation takes seconds; a device that closes leaves it to expire). */
export const CLAIM_MS = 10 * 60_000;
export const claimValue = (device: string, now: number): string => JSON.stringify({ d: device, x: now + CLAIM_MS });

// ------------------------------------------------------------------ planning

export function buildStock(i: StockInput): Stock {
  const items: StockItem[] = [];
  let done = 0;
  let claimed = 0;
  const views = (placeId?: string) => (placeId ? (i.views?.get(placeId) ?? 0) : 0);
  const visible = (placeId?: string) => !!placeId && !!i.visible?.has(placeId);
  const seen = new Set<string>();
  const push = (it: StockItem) => {
    if (seen.has(it.key)) return;
    seen.add(it.key);
    if (claimedElsewhere(i.synced[claimKey(it)], i.device, i.now)) claimed++;
    else items.push(it);
  };

  // 1. Tags.
  for (const t of i.tags ?? []) {
    if (t.deleted) continue;
    const labels = t.labels ?? {};
    const auto = t.auto ?? {};
    const fr = labels.fr ?? null;
    const en = labels.en ?? null;
    let src: FrEn | null = null;
    let sourceLabel: StockItem['sourceLabel'];
    if (fr && en) {
      // Both there: again only when an automatic one was made from a label that changed since.
      for (const target of ['fr', 'en'] as const) {
        const mark = auto[target];
        if (!mark) continue;
        const from = labels[otherLang(target)]!;
        if (auto[otherLang(target)]) continue;
        if (mark !== commentHash(from)) {
          src = otherLang(target);
          break;
        }
      }
      if (!src) {
        done++;
        continue;
      }
    } else if (fr || en) src = fr ? 'fr' : 'en';
    else {
      const guess = (i.tagLang ?? detectFrEn)(t.name);
      if (!guess) continue;
      src = guess;
      sourceLabel = { lang: guess, text: t.name };
    }
    const target = otherLang(src);
    const from = labels[src] ?? t.name;
    if (!from.trim()) continue;
    if (!labels[target] && i.builtinLabel?.(t, target)) continue;
    const hash = commentHash(from);
    push({ key: `tag-${t.id}|${target}`, kind: 'tag', hash, text: from, source: src, target, author: null, tagId: t.id, ...(sourceLabel && { sourceLabel }), visible: false, views: 0, at: 0 });
  }

  // 2. Mine (saves) and my community reviews.
  const myHashes = new Set<string>();
  const mineItem = (kind: 'mine' | 'community', text: string, lang: string | null | undefined, tr: CommentTranslations, auto: (l: string) => string | undefined, base: Partial<StockItem>, at: number) => {
    const t = text.trim();
    if (!t) return;
    const hash = commentHash(text);
    myHashes.add(hash);
    const source = frEnOf(text, lang);
    if (!source) return;
    const target = otherLang(source);
    const have = versionIn(tr, target);
    if (have) {
      const a = auto(have);
      // My own version (written by hand): never replaced. Automatic and up to date: done.
      if (a === undefined || a === hash) {
        done++;
        return;
      }
    }
    push({ key: `${kind === 'mine' ? base.placeId : `${base.map}:${base.p}`}:${hash}|${target}`, kind, hash, text, source, target, author: null, visible: visible(base.placeId), views: views(base.placeId), at, ...base } as StockItem);
  };
  for (const s of i.mine ?? []) mineItem('mine', s.comment, s.commentLang, s.commentTr ?? {}, (l) => s.commentTrAuto?.[l], { placeId: s.placeId }, s.updatedAt);
  for (const r of i.community ?? []) {
    const src = commentHash(r.comment);
    // A community review carries which versions are automatic, not their source hash: an
    // automatic version is made again when the review was written again with another comment
    // (the service drops versions on an edit), so here "automatic and present" is up to date.
    mineItem('community', r.comment, r.lang, r.tr, (l) => (r.tra.includes(l) ? src : undefined), { map: r.map, p: r.p }, r.at);
  }

  // 3. Others' comments, into my app language.
  const reader = asFrEn(i.reader);
  if (reader) {
    for (const o of i.others ?? []) {
      const t = o.comment.trim();
      if (!t) continue;
      const hash = commentHash(o.comment);
      if (myHashes.has(hash)) continue;
      const source = frEnOf(o.comment, o.commentLang);
      if (!source || source === reader) continue;
      // Their author published a version in my language: shown as is.
      if (versionIn(o.commentTr, reader)) continue;
      const key = `${hash}|${reader}`;
      if (i.synced[readKey(hash, reader)]) {
        if (!seen.has(key)) {
          seen.add(key);
          done++;
        }
        continue;
      }
      push({ key, kind: 'other', hash, text: o.comment, source, target: reader, author: o.author, placeId: o.placeId, visible: visible(o.placeId), views: views(o.placeId), at: o.updatedAt });
    }
  }

  const rank = (x: StockItem) => (x.kind === 'tag' ? 0 : x.visible ? 1 : 2);
  items.sort((a, b) => rank(a) - rank(b) || b.views - a.views || b.at - a.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { items, done, total: done + items.length + claimed };
}

// ------------------------------------------------------------------ quota

/** The share of my server's daily limit the background queue may use (the rest stays for reading). */
export const QUOTA_SHARE = 0.8;

/** Whether the background queue must stop for today: `usedToday` reached `share` of `daily`. */
export function quotaReached(q: { daily: number; usedToday: number } | null, share = QUOTA_SHARE): boolean {
  if (!q) return false;
  if (q.daily <= 0) return true;
  return q.usedToday >= Math.floor(q.daily * share);
}

/** The start of the next UTC day (the server counts its daily limit by UTC day). */
export function nextUtcDay(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

// ------------------------------------------------------------------ housekeeping

/**
 * Entries of `autoTr` to remove: expired claims, and the oldest translations beyond `max`
 * (a comment edited or gone leaves its old translation behind until then).
 */
export function autoTrToPrune(entries: Readonly<Record<string, string>>, now: number, max: number): string[] {
  const out: string[] = [];
  const reads: { k: string; at: number }[] = [];
  for (const [k, v] of Object.entries(entries)) {
    if (k.startsWith('c\n')) {
      try {
        const x = (JSON.parse(v) as { x?: unknown }).x;
        if (typeof x !== 'number' || x <= now) out.push(k);
      } catch {
        out.push(k);
      }
    } else if (k.startsWith('r\n')) {
      let at = 0;
      try {
        const a = (JSON.parse(v) as { at?: unknown }).at;
        at = typeof a === 'number' ? a : 0;
      } catch {
        // unreadable: oldest
      }
      reads.push({ k, at });
    }
  }
  if (reads.length > max) {
    reads.sort((a, b) => a.at - b.at || (a.k < b.k ? -1 : 1));
    for (const r of reads.slice(0, reads.length - max)) out.push(r.k);
  }
  return out;
}

// ------------------------------------------------------------------ labels and display

/**
 * A translation as a tag label: one line, no quotes or trailing punctuation, at most 100
 * characters, in the capitalisation style of the source (all capitals, a capital first letter, or
 * a small one).
 */
export function asLabel(translation: string, source: string): string {
  let s = translation.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
  s = s.replace(/^["'«“‘\s]+|["'»”’\s]+$/gu, '').replace(/[.!?;:,。…]+$/u, '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const letters = source.replace(/[^\p{L}]/gu, '');
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) s = s.toUpperCase();
  else {
    const first = [...source.trim()][0] ?? '';
    const isUpper = first !== first.toLowerCase();
    const isLower = first !== first.toUpperCase();
    if (isUpper) s = s[0]!.toUpperCase() + s.slice(1);
    else if (isLower) s = s[0]!.toLowerCase() + s.slice(1);
  }
  return [...s].slice(0, 100).join('').trim();
}

export type ShownAs =
  | { kind: 'original'; text: string }
  /** The author's version (written by them, or made automatically by their device). */
  | { kind: 'author'; text: string; auto: boolean }
  /** Translated for me (synced in my document). */
  | { kind: 'mine-auto'; text: string };

/**
 * What a reader sees of a comment: the original when it is in the reader's language (or of
 * unknown language with nothing matching); else the author's version in the reader's language;
 * else my synced automatic translation; else the original.
 */
export function readerDisplay(
  c: { text: string; lang: string | null; versions?: CommentTranslations | null; autoVersions?: readonly string[] | null },
  reader: string,
  synced: (key: string) => string | null | undefined,
): ShownAs {
  const r = primaryLang(reader);
  const source = c.lang ? primaryLang(c.lang) : detectFrEn(c.text);
  if (!c.text.trim() || source === r) return { kind: 'original', text: c.text };
  const tag = versionIn(c.versions, r as FrEn);
  if (tag) return { kind: 'author', text: c.versions![tag]!, auto: !!c.autoVersions?.includes(tag) };
  const mine = syncedTranslation(synced, c.text, r);
  if (mine) return { kind: 'mine-auto', text: mine.text };
  return { kind: 'original', text: c.text };
}
