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
 * Within 2 and 3: comments of places on screen first, then the most viewed, then the newest.
 *
 * Every comment and tag name ends up in French and in English (`langOf`, detect.ts
 * `classifyLanguage`): a French original gets an English version, an English one a French
 * version, and an original in any other language (Spanish, Dutch, Japanese…) stays as it is and
 * gets both, so two translations (two items, two units of the quota). The other language's code
 * comes from the device when it can tell (common words, script), else from the translation source
 * (`source: null`: it detects the language and the code is kept with the original). A comment the
 * device cannot place (an unlisted language, or mixed like Basque with Spanish words) is left to
 * the translation source too when it has at least 3 words (detect.ts `sourceShouldDetect`): it
 * gets both versions, the source detects its language (or says it cannot: « non traduisible :
 * langue inconnue »), and a version found to be in the original's own language is the original.
 * Shorter ones are skipped; a tag name of uncertain
 * language is translated into both (labels are short). The stock is planned again from the
 * comments themselves each time, so comments skipped by an older detector (another language) are
 * found again. A comment edited since its translation has a new hash: its translation is made
 * again (mine), or a new one is made for the new text (others').
 *
 * Two devices: before translating, a device writes a claim (`c\n<hash>\n<lang>`, an expiry) in my
 * document; the other devices skip claimed items until the expiry (best effort: it depends on how
 * soon the documents sync).
 *
 * An item that fails (background.ts `ItemFailure`) gets a record in my document too
 * (`f\n<hash>\n<lang>`): every device waits before trying it again, and one given up (« non
 * traduisible »: too long, language unknown, repeated errors) is left out of the queue and counted
 * as `impossible`, with its reason (`skipped`), so that all my devices show the same count.
 */
import { MAX_COMMENT_TRANSLATIONS, normalizeLangTag, primaryLang, type CommentTranslations } from '@triangulair/data';

import type { ItemFailure, SkipReason } from './background';
import { classifyLanguage, detectFrEn, sourceShouldDetect } from './detect';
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
  /** The original's language: 'fr', 'en', another code, or null (another language: the translation source detects it). */
  source: string | null;
  target: FrEn;
  /** The original is in another language than French and English (it gets both versions). */
  other?: boolean;
  /** The original's language was detected here, not set by its author (mine: the detected code is stored with it). */
  detected?: boolean;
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

/**
 * The language of an original for the automatic translation: its author's tag, else the
 * detector's (`classifyLanguage`); unknown to the device but long enough (`sourceShouldDetect`):
 * another language for the translation source to detect (`source` null); else null (skipped).
 * `other`: neither French nor English, or not known to be (`source` null when only the translation
 * source can tell which).
 */
export function langOf(text: string, lang: string | null | undefined): { source: string | null; other: boolean; detected: boolean } | null {
  if (lang) {
    const p = primaryLang(lang);
    if (!p) return null;
    return { source: p === 'fr' || p === 'en' ? p : lang, other: p !== 'fr' && p !== 'en', detected: false };
  }
  const c = classifyLanguage(text);
  if (c.kind === 'unknown') return sourceShouldDetect(text) ? { source: null, other: true, detected: true } : null;
  return { source: c.lang, other: c.kind === 'other', detected: true };
}

/** The versions an original needs: the other one of French and English, or both for another language. */
export function targetsOf(l: { source: string | null; other: boolean }): FrEn[] {
  if (l.other) return ['fr', 'en'];
  return [otherLang(l.source as FrEn)];
}

/** French or English only (the comment's language: its author's tag, else `detectFrEn`). */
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

/** An item given up (« non traduisible »), for the « Voir » list. */
export interface SkippedItem {
  key: string;
  kind: StockKind;
  text: string;
  target: FrEn;
  reason: SkipReason;
  placeId?: string;
}

export interface Stock {
  /** What remains, in order, claims by other devices and items waiting after a failure left out. */
  items: StockItem[];
  /** Translated already (mine and others', tags included). */
  done: number;
  /** Given up (« non traduisible »): `skipped` says which and why. */
  impossible: number;
  skipped: SkippedItem[];
  /** done + impossible + remaining (claimed by another device and waiting after a failure included). */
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
export const readValue = (text: string, source: string | null, now: number): string => JSON.stringify({ t: text.slice(0, 5000), ...(source && { s: source }), at: now });

/** A claim by another device, still valid. */
export function claimedElsewhere(raw: string | null | undefined, device: string, now: number): boolean {
  if (!raw) return false;
  try {
    const v = JSON.parse(raw) as { d?: unknown; x?: unknown };
    // A claim far beyond its normal length (a device with a wrong clock) is not honoured.
    return typeof v.d === 'string' && v.d !== device && typeof v.x === 'number' && v.x > now && v.x <= now + 2 * CLAIM_MS;
  } catch {
    return false;
  }
}

export const failKey = (item: Pick<StockItem, 'key'>): string => {
  const [h, l] = item.key.split('|');
  return `f\n${h}\n${l}`;
};

const REASONS: readonly SkipReason[] = ['tooLong', 'unknownLang', 'unsupportedLang', 'error'];

/** A failure record (`autoTr` `f\n…`), or null. */
export function parseFailure(raw: string | null | undefined): ItemFailure | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { n?: unknown; r?: unknown; at?: unknown; nx?: unknown; g?: unknown };
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);
    const reason = REASONS.includes(v.r as SkipReason) ? (v.r as SkipReason) : 'error';
    const final = v.g === 1;
    return { n: num(v.n), reason, at: num(v.at), next: final ? Number.MAX_SAFE_INTEGER : num(v.nx), final };
  } catch {
    return null;
  }
}

/** The JSON of a failure record. */
export const failureValue = (f: ItemFailure): string => JSON.stringify({ n: f.n, r: f.reason, at: f.at, ...(f.final ? { g: 1 } : { nx: f.next }) });

/** How long a claim holds (a translation takes seconds; a device that closes leaves it to expire). */
export const CLAIM_MS = 10 * 60_000;
export const claimValue = (device: string, now: number): string => JSON.stringify({ d: device, x: now + CLAIM_MS });

// ------------------------------------------------------------------ planning

export function buildStock(i: StockInput): Stock {
  const items: StockItem[] = [];
  let done = 0;
  let claimed = 0;
  let waiting = 0;
  const skipped: SkippedItem[] = [];
  const views = (placeId?: string) => (placeId ? (i.views?.get(placeId) ?? 0) : 0);
  const visible = (placeId?: string) => !!placeId && !!i.visible?.has(placeId);
  const seen = new Set<string>();
  const push = (it: StockItem) => {
    if (seen.has(it.key)) return;
    seen.add(it.key);
    const f = parseFailure(i.synced[failKey(it)]);
    if (f?.final) skipped.push({ key: it.key, kind: it.kind, text: it.text, target: it.target, reason: f.reason, ...(it.placeId && { placeId: it.placeId }) });
    else if (f && f.next > i.now) waiting++;
    else if (claimedElsewhere(i.synced[claimKey(it)], i.device, i.now)) claimed++;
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
      // Both made automatically from a name in another language: again when the name changed.
      if (!src && auto.fr && auto.en && t.name.trim()) {
        const hash = commentHash(t.name);
        if (auto.fr !== hash || auto.en !== hash) {
          for (const target of ['fr', 'en'] as const) push({ key: `tag-${t.id}|${target}`, kind: 'tag', hash, text: t.name, source: classifyLanguage(t.name).lang, target, other: true, author: null, tagId: t.id, visible: false, views: 0, at: 0 });
          continue;
        }
      }
      if (!src) {
        done++;
        continue;
      }
    } else if (fr || en) src = fr ? 'fr' : 'en';
    else {
      const guess = (i.tagLang ?? detectFrEn)(t.name);
      if (!guess) {
        // Not surely French or English (another language, or too short to tell): a label in both.
        if (!t.name.trim()) continue;
        const c = classifyLanguage(t.name);
        const hash = commentHash(t.name);
        for (const target of ['fr', 'en'] as const) {
          if (i.builtinLabel?.(t, target)) continue;
          push({ key: `tag-${t.id}|${target}`, kind: 'tag', hash, text: t.name, source: c.kind === 'other' ? c.lang : null, target, other: true, author: null, tagId: t.id, visible: false, views: 0, at: 0 });
        }
        continue;
      }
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
    const l = langOf(text, lang);
    if (!l) return;
    let versions = Object.keys(tr).length;
    for (const target of targetsOf(l)) {
      const have = versionIn(tr, target);
      if (have) {
        const a = auto(have);
        // My own version (written by hand): never replaced. Automatic and up to date: done.
        if (a === undefined || a === hash) {
          done++;
          continue;
        }
      } else if (versions >= MAX_COMMENT_TRANSLATIONS) {
        // A comment holds at most that many versions: one more would be refused at every pass.
        continue;
      } else versions++;
      push({ key: `${kind === 'mine' ? base.placeId : `${base.map}:${base.p}`}:${hash}|${target}`, kind, hash, text, source: l.source, target, ...(l.other && { other: true }), ...(l.detected && { detected: true }), author: null, visible: visible(base.placeId), views: views(base.placeId), at, ...base } as StockItem);
    }
  };
  for (const s of i.mine ?? []) mineItem('mine', s.comment, s.commentLang, s.commentTr ?? {}, (l) => s.commentTrAuto?.[l], { placeId: s.placeId }, s.updatedAt);
  for (const r of i.community ?? []) {
    const src = commentHash(r.comment);
    // A community review carries which versions are automatic, not their source hash: an
    // automatic version is made again when the review was written again with another comment
    // (the service drops versions on an edit), so here "automatic and present" is up to date.
    mineItem('community', r.comment, r.lang, r.tr, (l) => (r.tra.includes(l) ? src : undefined), { map: r.map, p: r.p }, r.at);
  }

  // 3. Others' comments: a French or English one into my app language; one in another language
  // into both French and English (my language first), so that it too exists in both.
  const reader = asFrEn(i.reader);
  for (const o of i.others ?? []) {
    const t = o.comment.trim();
    if (!t) continue;
    const hash = commentHash(o.comment);
    if (myHashes.has(hash)) continue;
    const l = langOf(o.comment, o.commentLang);
    if (!l) continue;
    const targets = l.other ? targetsOf(l) : reader && l.source !== reader ? [reader] : [];
    for (const target of targets) {
      // Their author published a version in it: shown as is.
      if (versionIn(o.commentTr, target)) continue;
      const key = `${hash}|${target}`;
      if (i.synced[readKey(hash, target)]) {
        if (!seen.has(key)) {
          seen.add(key);
          done++;
        }
        continue;
      }
      push({ key, kind: 'other', hash, text: o.comment, source: l.source, target, ...(l.other && { other: true }), author: o.author, placeId: o.placeId, visible: visible(o.placeId), views: views(o.placeId), at: o.updatedAt });
    }
  }

  const rank = (x: StockItem) => (x.kind === 'tag' ? 0 : x.visible ? 1 : 2);
  const mineFirst = (x: StockItem) => (x.target === reader ? 0 : 1);
  items.sort((a, b) => rank(a) - rank(b) || b.views - a.views || b.at - a.at || mineFirst(a) - mineFirst(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { items, done, impossible: skipped.length, skipped, total: done + skipped.length + items.length + claimed + waiting };
}

// ------------------------------------------------------------------ languages found by the source

/**
 * The original's language for a request of the queue: the item's, else one already found for the
 * same text (`seen`: this session, hash → code; or kept with its other version), else null (the
 * device's detector, then the translation source, tell).
 */
export function knownSource(
  item: Pick<StockItem, 'source' | 'hash' | 'text' | 'target' | 'kind'>,
  get: (key: string) => string | null | undefined,
  seen: ReadonlyMap<string, string> = new Map(),
): string | null {
  if (item.source) return item.source;
  const s = seen.get(item.hash);
  if (s) return s;
  if (item.kind === 'other') return syncedTranslation(get, item.text, otherLang(item.target))?.source ?? null;
  return null;
}

/**
 * Comments by others that just became readable (a friend's places after a storage change, a
 * sync): `fresh` when the plan has one the previous look (`prev`, its keys) did not have. The queue
 * then looks at once, places on screen first (agent.tsx).
 */
export function newReadable(prev: ReadonlySet<string> | null, items: readonly Pick<StockItem, 'key' | 'kind'>[]): { keys: Set<string>; fresh: boolean } {
  const keys = new Set(items.filter((x) => x.kind === 'other').map((x) => x.key));
  if (!prev) return { keys, fresh: keys.size > 0 };
  for (const k of keys) if (!prev.has(k)) return { keys, fresh: true };
  return { keys, fresh: false };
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

/** How long a failure record is kept (a given up item is tried again after that). */
export const FAILURE_KEEP_MS = 60 * 24 * 3600_000;

/**
 * Entries of `autoTr` to remove: expired claims, failure records older than FAILURE_KEEP_MS, and the oldest translations beyond `max`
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
    } else if (k.startsWith('f\n')) {
      // A failure is forgotten after FAILURE_KEEP_MS (the item is tried again then): the record of
      // an edited or deleted comment does not stay forever.
      const f = parseFailure(v);
      if (!f || f.at + FAILURE_KEEP_MS <= now) out.push(k);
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
  /** The author's version (written by them, or made automatically by their device); `from`: the original's language when known. */
  | { kind: 'author'; text: string; auto: boolean; from: string | null }
  /** Translated for me (synced in my document). */
  | { kind: 'mine-auto'; text: string; from: string | null };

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
  const from = c.lang ? normalizeLangTag(c.lang) : classifyLanguage(c.text).lang;
  const source = from ? primaryLang(from) : null;
  if (!c.text.trim() || source === r) return { kind: 'original', text: c.text };
  const tag = versionIn(c.versions, r as FrEn);
  if (tag) return { kind: 'author', text: c.versions![tag]!, auto: !!c.autoVersions?.includes(tag), from };
  const mine = syncedTranslation(synced, c.text, r);
  // The source found it in the reader's language after all: the original.
  if (mine && mine.source && primaryLang(mine.source) === r) return { kind: 'original', text: c.text };
  if (mine) return { kind: 'mine-auto', text: mine.text, from: from ?? (mine.source ? normalizeLangTag(mine.source) : null) };
  return { kind: 'original', text: c.text };
}
