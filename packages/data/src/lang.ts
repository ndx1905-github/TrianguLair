// SPDX-License-Identifier: MPL-2.0
/**
 * Comment languages and translated versions of my comment.
 *
 * - `commentLang`: the language of a comment, a BCP-47 tag restricted to
 *   `language[-Script][-REGION]` (`fr`, `en-GB`, `zh-Hant`, `es-419`).
 * - `commentTr`: versions of my comment in other languages, written (or
 *   reviewed) by me: language tag → text. At most
 *   `MAX_COMMENT_TRANSLATIONS` languages, each at most
 *   `MAX_TRANSLATION_CHARS` characters (the comment's own limit).
 *
 * Both are optional additions: absent means "language unknown" and "no other
 * version". Nothing here translates: the app detects the language and
 * suggests translations on the device (or on the user's own server).
 */

/** Translated versions of a comment: language tag → text. */
export type CommentTranslations = Readonly<Record<string, string>>;

export const MAX_COMMENT_TRANSLATIONS = 6;
/**
 * Characters of one version (a comment itself may have 20,000 in a pack;
 * versions are bounded tighter so a place with all of them stays small).
 */
export const MAX_TRANSLATION_CHARS = 5_000;

const LANG_RE = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/i;

/**
 * The canonical form of a language tag (`EN-gb` → `en-GB`, `zh-hant` →
 * `zh-Hant`), or null when it is not of the accepted form (extensions,
 * variants, private use and grandfathered tags are refused).
 */
export function normalizeLangTag(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 15) return null;
  const m = LANG_RE.exec(v.trim());
  if (!m) return null;
  const [, lang, script, region] = m;
  let out = lang!.toLowerCase();
  if (script) out += `-${script[0]!.toUpperCase()}${script.slice(1).toLowerCase()}`;
  if (region) out += `-${region.toUpperCase()}`;
  return out;
}

/** The primary language of a tag (`en-GB` → `en`). */
export const primaryLang = (tag: string): string => tag.split('-')[0]!.toLowerCase();

/**
 * Translations as read from untrusted or older data: valid tags only
 * (normalized), non-empty strings within the limits, at most
 * `MAX_COMMENT_TRANSLATIONS` (the first ones by tag), sorted by tag.
 */
export function cleanCommentTr(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const entries: [string, string][] = [];
  for (const [k, t] of Object.entries(v as Record<string, unknown>)) {
    const tag = normalizeLangTag(k);
    if (!tag || typeof t !== 'string' || !t.trim() || t.length > MAX_TRANSLATION_CHARS) continue;
    entries.push([tag, t]);
  }
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [k, t] of entries) {
    if (Object.keys(out).length >= MAX_COMMENT_TRANSLATIONS) break;
    if (!(k in out)) out[k] = t;
  }
  return out;
}

/**
 * The version of a comment to show a reader whose language is `readerLang`:
 * the original when it is already in that language (or its language is
 * unknown and no version matches), else the version in that exact tag, else
 * one with the same primary language. `lang`: the language of what is shown
 * (null: unknown); `translated`: a version written by the author.
 */
export function commentFor(
  comment: string,
  commentLang: string | null,
  commentTr: CommentTranslations | null | undefined,
  readerLang: string,
): { text: string; lang: string | null; translated: boolean } {
  const reader = normalizeLangTag(readerLang);
  const original = { text: comment, lang: commentLang, translated: false };
  if (!reader || !comment.trim()) return original;
  if (commentLang && primaryLang(commentLang) === primaryLang(reader)) return original;
  const tr = commentTr ?? {};
  const exact = tr[reader];
  if (exact) return { text: exact, lang: reader, translated: true };
  const same = Object.keys(tr).find((k) => primaryLang(k) === primaryLang(reader));
  if (same) return { text: tr[same]!, lang: same, translated: true };
  return original;
}

/** Languages of one tag's labels (`TagRecord.labels`) and the length of one label. */
export const MAX_TAG_LABELS = 8;
export const MAX_TAG_LABEL_CHARS = 100;

/**
 * The valid labels of a tag (tolerant: bad entries are skipped): normalized language tags, trimmed
 * non-empty labels within `MAX_TAG_LABEL_CHARS`, at most `MAX_TAG_LABELS` of them.
 */
export function cleanTagLabels(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const lang = normalizeLangTag(k);
    if (!lang || typeof x !== 'string') continue;
    const label = x.replace(/\s+/g, ' ').trim();
    if (!label || label.length > MAX_TAG_LABEL_CHARS) continue;
    if (Object.keys(out).length >= MAX_TAG_LABELS) break;
    out[lang] = label;
  }
  return out;
}
