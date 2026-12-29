/**
 * The language of a comment, found on the device and never over the network.
 *
 * 1. The browser's on-device Language Detector API (Chrome and Edge on desktop, `LanguageDetector`
 *    in `self`), only when its model is already there (`availability()` is "available": a
 *    download is never started for this).
 * 2. Otherwise a small heuristic: common words of the main European languages (English, French,
 *    German, Spanish, Italian, Portuguese, Dutch) and a few letters only one of them uses. It
 *    answers only when one language clearly wins (null for "Super pizza !"), and not when one of
 *    the other European languages of european.ts (Catalan, Basque, Polish, Swedish…) comes close.
 *
 * The author can correct the result in manage mode; it is a hint for readers and their browser.
 */
import { normalizeLangTag } from '@triangulair/data';

import { EXTRA_LANGS, cyrillicLang, scoreExtra } from './european';

/** Languages the heuristic knows. */
export const HEURISTIC_LANGS = ['en', 'fr', 'de', 'es', 'it', 'pt', 'nl'] as const;

// Words shared by two of these languages ("de", "la", "il", "que", "non", "mais", "es"…) are left
// out: only words that point to one language count.
const WORDS: Record<(typeof HEURISTIC_LANGS)[number], readonly string[]> = {
  en: ['the', 'and', 'is', 'are', 'were', 'with', 'for', 'this', 'that', 'very', 'but', 'not', 'you', 'it', 'its', 'of', 'to', 'have', 'has', 'good', 'great', 'really', 'food', 'there', 'they', 'we', 'our', 'my', 'nice', 'would', 'again', 'friendly', 'staff', 'amazing', 'delicious', 'place', 'best', 'go', 'if', 'from'],
  fr: ['le', 'les', 'des', 'du', 'et', 'est', 'très', 'une', 'pour', 'avec', 'pas', 'sur', 'dans', 'au', 'aux', 'ce', 'cette', 'elle', 'nous', 'bon', 'bonne', 'accueil', 'sympa', 'endroit', 'petit', 'petite', 'vraiment', 'trop', 'cher', 'où', 'être', 'fait', 'plus', 'chez', 'mon', 'mes', 'je', 'ça', 'leur', 'avoir', 'ici', 'peu', 'sont'],
  de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'mit', 'sehr', 'auch', 'ein', 'eine', 'für', 'auf', 'zu', 'war', 'gut', 'essen', 'sind', 'wir', 'ich', 'bei', 'aber', 'schön', 'noch', 'dem', 'den', 'im', 'wirklich', 'freundlich', 'man', 'kann', 'hat', 'immer', 'sich', 'zum'],
  es: ['el', 'los', 'las', 'y', 'muy', 'pero', 'está', 'bueno', 'buena', 'más', 'sitio', 'también', 'hay', 'rico', 'comer', 'precio', 'todos', 'cuando', 'mucho', 'muchos', 'mejor', 'gracias', 'estaba', 'fue', 'sus', 'aquí'],
  it: ['gli', 'è', 'molto', 'per', 'sono', 'buono', 'buona', 'anche', 'che', 'ottimo', 'ottima', 'posto', 'cibo', 'piatti', 'servizio', 'prezzi', 'tutto', 'più', 'questo', 'questa', 'della', 'delle', 'degli', 'nel', 'alla', 'ci', 'mangiare', 'bello', 'bella', 'sempre'],
  pt: ['não', 'muito', 'bom', 'boa', 'também', 'você', 'são', 'ao', 'mais', 'então', 'ótimo', 'ótima', 'é', 'com', 'na', 'um', 'uma', 'muita', 'preço', 'atendimento', 'gostoso', 'pra', 'foi', 'tem'],
  nl: ['het', 'een', 'van', 'niet', 'met', 'voor', 'maar', 'zeer', 'heel', 'goed', 'eten', 'zijn', 'wij', 'ik', 'ook', 'wel', 'erg', 'mooi', 'dat', 'er', 'bij', 'naar', 'echt', 'vriendelijk', 'lekker', 'wat', 'nog', 'je'],
};
// "lekker" and "je" are also German and French: weigh them as half.
const HALF = new Set(['nl:lekker', 'nl:je', 'fr:je', 'pt:uma', 'pt:um']);

const INDEX = new Map<string, (typeof HEURISTIC_LANGS)[number][]>();
for (const lang of HEURISTIC_LANGS) for (const w of WORDS[lang]) INDEX.set(w, [...new Set([...(INDEX.get(w) ?? []), lang])]);

/** Letters (or sequences) that only one of these languages uses. */
const MARKS: [RegExp, (typeof HEURISTIC_LANGS)[number]][] = [
  [/[œç]|\b(?:l|d|qu|j|n|c|s)['’]\p{L}/giu, 'fr'],
  [/[ßäöü]/gi, 'de'],
  [/[ñ¿¡]/gi, 'es'],
  [/[ãõ]|ção\b|ções\b/gi, 'pt'],
  [/\bij\b|ij\p{L}/giu, 'nl'],
  [/[ìò]/gi, 'it'],
];

/** Scores of each language for a text (exported for tests). */
export function heuristicScores(text: string): Record<string, number> {
  const scores: Record<string, number> = Object.fromEntries(HEURISTIC_LANGS.map((l) => [l, 0]));
  const lower = text.toLowerCase().slice(0, 5000);
  for (const tok of lower.split(/[^\p{L}]+/u)) {
    if (!tok) continue;
    for (const lang of INDEX.get(tok) ?? []) scores[lang]! += HALF.has(`${lang}:${tok}`) ? 0.5 : 1;
  }
  for (const [re, lang] of MARKS) scores[lang]! += Math.min(3, (lower.match(re) ?? []).length);
  return scores;
}

/** How many of this file's word lists have a word (european.ts counts such a shared word as a fraction). */
function coreShare(w: string): number {
  return (INDEX.get(w)?.length ?? 0) + (FR_EXTRA.has(w) ? 1 : 0) + (EN_EXTRA.has(w) ? 1 : 0);
}

/** Scores of the other European languages (european.ts), highest first (exported for tests). */
export function extraRanked(text: string): [string, number][] {
  const s = scoreExtra(text, coreShare);
  return EXTRA_LANGS.map((l) => [l, s[l]] as [string, number]).sort((a, b) => b[1] - a[1]);
}

/**
 * The heuristic's answer: a language when one clearly wins (at least 2 points, twice the next one,
 * and no language of european.ts close to it), else null.
 */
export function detectLanguageLocally(text: string): string | null {
  const ranked = Object.entries(heuristicScores(text)).sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (!best || best[1] < 2) return null;
  if (second && second[1] * 2 > best[1]) return null;
  if ((extraRanked(text)[0]?.[1] ?? 0) * 2 > best[1]) return null;
  return best[0];
}

/** What the browser's Language Detector API offers (a subset of it, for feature detection). */
interface DetectorApi {
  availability(): Promise<string>;
  create(): Promise<{ detect(text: string): Promise<{ detectedLanguage: string; confidence: number }[]>; destroy?: () => void }>;
}

function detectorApi(scope: unknown = globalThis): DetectorApi | null {
  const g = scope as { LanguageDetector?: DetectorApi };
  return g && typeof g === 'object' && 'LanguageDetector' in g && g.LanguageDetector && typeof g.LanguageDetector.create === 'function' ? g.LanguageDetector : null;
}

/**
 * The language of a text, on the device: the browser's detector when its model is available
 * (confidence at least 0.6), else the heuristic. Null when unsure. Never throws.
 */
export async function detectLanguage(text: string, scope: unknown = globalThis): Promise<string | null> {
  const t = text.trim();
  if (!t) return null;
  const api = detectorApi(scope);
  if (api) {
    try {
      if ((await api.availability()) === 'available') {
        const d = await api.create();
        try {
          const [top] = await d.detect(t);
          const tag = top && top.confidence >= 0.6 ? normalizeLangTag(top.detectedLanguage) : null;
          if (tag) return tag;
        } finally {
          d.destroy?.();
        }
      }
    } catch {
      // The API is experimental: fall back to the heuristic.
    }
  }
  return detectLanguageLocally(t);
}

/**
 * French or English, for the automatic French ↔ English translation of the stock of comments:
 * 'fr', 'en', or null (unknown: another language, too short to tell, or mixed). Fast and local:
 * the common-word scores above plus character statistics (accented letters, elisions, English
 * contractions and "-ing"/"-ly" endings). Rules:
 *
 * - fewer than 2 words, or fewer than 8 letters: unknown, unless a sign only French has (an
 *   elision "l'", "ç", "œ", or a French-only accent) or an English contraction ("don't") is there;
 * - another of the heuristic's languages scoring at least as much as French or English: unknown;
 * - French and English both clearly present (the weaker one at least 40% of the stronger one, e.g.
 *   a sentence in each): mixed, unknown;
 * - otherwise the stronger one when it has at least 2 points (1.5 for a text of at most 4 words).
 */
// More words for French ↔ English only (short comments: opening days, prices, places).
const FR_EXTRA = new Set(['meilleur', 'meilleure', 'ville', 'ouvert', 'ouverte', 'fermé', 'fermée', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche', 'soir', 'midi', 'matin', 'génial', 'excellent', 'délicieux', 'adresse', 'facile', 'trop', 'mais', 'aussi', 'toujours', 'jamais', 'rien', 'tout', 'tous', 'quartier', 'terrasse', 'prix', 'carte', 'service', 'super', 'bien', 'qui', 'que', 'un', 'il', 'y', 'à', 'en', 'la', 'de', 'ne', 'se', 'sans', 'après', 'avant', 'chaud', 'froid', 'attente', 'réserver', 'conseillé', 'ambiance']);
const EN_EXTRA = new Set(['closed', 'open', 'late', 'early', 'perfect', 'in', 'on', 'at', 'town', 'only', 'lunch', 'dinner', 'breakfast', 'spot', 'cheap', 'expensive', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'mondays', 'sundays', 'after', 'before', 'cozy', 'cosy', 'awesome', 'tasty', 'service', 'worth', 'wait', 'book', 'busy', 'quiet', 'view', 'gig', 'a', 'an', 'be', 'was', 'all', 'no', 'out', 'what', 'just', 'here', 'too', 'always', 'never', 'nothing', 'by', 'about', 'than', 'excellent', 'parking', 'terrace', 'beer', 'coffee', 'nice', 'cash']);

function frEnScores(t: string, words: readonly string[]): { fr: number; en: number; s: Record<string, number> } {
  const s = heuristicScores(t);
  let fr = s.fr ?? 0;
  let en = s.en ?? 0;
  for (const w of words) {
    // Words both lists have ("service", "excellent", "parking"…) count for neither.
    const f = FR_EXTRA.has(w);
    const e = EN_EXTRA.has(w);
    if (f && !e) fr += 0.75;
    if (e && !f) en += 0.75;
  }
  // Character statistics: French accents (rare in English), English contractions and endings.
  fr += Math.min(3, (t.match(/[éèêàùâîôûëï]/giu) ?? []).length * 0.5);
  en += Math.min(3, (t.match(/\b\p{L}+['’](?:t|s|re|ve|ll|d|m)\b/giu) ?? []).length);
  en += Math.min(2, words.filter((w) => /^\p{L}{3,}(?:ing|ly)$/u.test(w)).length * 0.5);
  return { fr, en, s };
}

const wordsOf = (t: string): string[] => t.toLowerCase().split(/[^\p{L}'’]+/u).filter((w) => /\p{L}/u.test(w));

export function detectFrEn(text: string): 'fr' | 'en' | null {
  const t = text.normalize('NFC').trim().slice(0, 5000);
  const words = wordsOf(t);
  const letters = (t.match(/\p{L}/gu) ?? []).length;
  if (!words.length || letters === 0) return null;
  // Mostly non-Latin letters (Cyrillic, CJK, Arabic…): neither.
  const latin = (t.match(/[a-zàâäæçéèêëîïôœùûüÿ]/giu) ?? []).length;
  if (latin < letters * 0.8) return null;
  const { fr, en, s } = frEnScores(t, words);
  const others = HEURISTIC_LANGS.filter((l) => l !== 'fr' && l !== 'en').map((l) => s[l] ?? 0);
  const best = Math.max(fr, en);
  if (best <= 0 || Math.max(...others) >= best) return null;
  const short = words.length < 2 || letters < 8;
  const strongFr = /[œç]|\b(?:l|d|qu|j|n|c|s)['’]\p{L}/iu.test(t);
  const strongEn = /\b\p{L}+n['’]t\b|\b(?:i|you|we|they)['’](?:m|re|ve|ll)\b/iu.test(t);
  if (short) {
    if (strongFr && !strongEn) return 'fr';
    if (strongEn && !strongFr) return 'en';
    return null;
  }
  const weak = Math.min(fr, en);
  if (weak >= 1 && weak >= best * 0.4) return null;
  // One sentence in each language ("Very good. Très bon accueil."): mixed.
  const won = new Set<string>();
  for (const part of t.split(/[.!?;\n]+/u)) {
    const w = wordsOf(part);
    if (w.length < 2) continue;
    const x = frEnScores(part, w);
    if (Math.max(x.fr, x.en) >= 1.5 && Math.min(x.fr, x.en) === 0) won.add(x.fr > x.en ? 'fr' : 'en');
  }
  if (won.size > 1) return null;
  const min = words.length <= 4 ? 1.5 : 2;
  if (best < min) return null;
  return fr > en ? 'fr' : 'en';
}

// ------------------------------------------------------------------ French, English or another language

/**
 * The language class of a comment, for the automatic translation into French and English (spec
 * "Automatic translation of the stock of comments"):
 *
 * - `fr` / `en`: `detectFrEn` is sure;
 * - `other`: another language with enough confidence, with its code when the device can tell
 *   (`lang`, else null: the translation source detects it): the common words of German, Spanish,
 *   Italian, Portuguese and Dutch, or of the other European languages of european.ts (Catalan,
 *   Basque, Galician, Breton, Occitan, Corsican, Polish, Czech, Swedish, Hungarian, Turkish…), one
 *   clearly ahead of every other language, French and English included, with at least 2 words; or
 *   a non-Latin script (Greek, the Cyrillic languages told by their letters, Arabic, Hebrew,
 *   Devanagari, Thai, Hangul, kana, Han);
 * - `unknown`: too short (fewer than 2 words, or fewer than 2 letters of a script without spaces)
 *   or ambiguous (mixed, like Basque with Spanish words, or no language clearly ahead). An unknown
 *   comment of at least 3 words is left to the translation source, which detects its language
 *   (`sourceShouldDetect`).
 */
export type LangClass = { kind: 'fr' | 'en'; lang: 'fr' | 'en' } | { kind: 'other'; lang: string | null } | { kind: 'unknown'; lang: null };

/** Scripts that tell the language (or its family) on their own. */
const SCRIPTS: [RegExp, string | null][] = [
  [/[\u3040-\u30ff]/gu, 'ja'],
  [/[\uac00-\ud7af\u1100-\u11ff]/gu, 'ko'],
  [/\p{Script=Han}/gu, 'zh'],
  [/\p{Script=Thai}/gu, 'th'],
  [/\p{Script=Hebrew}/gu, 'he'],
  [/\p{Script=Arabic}/gu, 'ar'],
  [/\p{Script=Greek}/gu, 'el'],
  [/\p{Script=Devanagari}/gu, 'hi'],
  // Cyrillic: Russian, Ukrainian, Bulgarian, Serbian… only a few letters tell (else the source detects it).
  [/\p{Script=Cyrillic}/gu, null],
];

export function classifyLanguage(text: string): LangClass {
  const unknown: LangClass = { kind: 'unknown', lang: null };
  const t = text.normalize('NFC').trim().slice(0, 5000);
  const letters = (t.match(/\p{L}/gu) ?? []).length;
  if (letters === 0) return unknown;
  const latin = (t.match(/\p{Script=Latin}/gu) ?? []).length;
  if (latin < letters * 0.8) {
    // A non-Latin script: the one with most letters.
    let best: { n: number; lang: string | null; re: RegExp } | null = null;
    for (const [re, lang] of SCRIPTS) {
      const n = (t.match(re) ?? []).length;
      if (n > (best?.n ?? 0)) best = { n, lang, re };
    }
    if (!best) return unknown;
    // Kana with Han is Japanese; Han alone, Chinese.
    const lang = best.lang === 'zh' && /[\u3040-\u30ff]/u.test(t) ? 'ja' : best.re.source.includes('Cyrillic') ? cyrillicLang(t) : best.lang;
    const spaced = !['ja', 'zh', 'th'].includes(best.lang ?? '');
    const words = t.split(/[^\p{L}]+/u).filter(Boolean).length;
    if (spaced ? words < 2 : best.n < 2) return unknown;
    return { kind: 'other', lang };
  }
  const words = wordsOf(t);
  const { fr, en, s } = frEnScores(t, words);
  const core = HEURISTIC_LANGS.filter((l) => l !== 'fr' && l !== 'en')
    .map((l) => [l, s[l] ?? 0] as const)
    .sort((a, b) => b[1] - a[1]);
  const [eBest, eSecond] = extraRanked(t);
  const e = eBest?.[1] ?? 0;
  // Another European language (Catalan, Basque, Polish…) clearly ahead of every other one.
  if (eBest && words.length >= 2 && e >= 2 && e >= 1.5 * Math.max(eSecond?.[1] ?? 0, core[0]?.[1] ?? 0, fr, en)) return { kind: 'other', lang: eBest[0] };
  const fe = detectFrEn(t);
  if (fe) {
    // French or English, unless one of those languages comes close (mixed or ambiguous: the source tells).
    const mine = fe === 'fr' ? fr : en;
    if (e >= 1.5 && e * 1.5 > mine) return unknown;
    return { kind: fe, lang: fe };
  }
  if (words.length < 2) return unknown;
  const [best, second] = core;
  if (!best || best[1] < 2) return unknown;
  // Clearly ahead of the next language, French, English and the others of european.ts included.
  const next = Math.max(second?.[1] ?? 0, fr, en, e);
  if (next * 1.5 > best[1] && next > 0.75) return unknown;
  return { kind: 'other', lang: best[0] };
}

/** Words it takes before a comment of unknown language is sent to the translation source to detect. */
export const MIN_WORDS_FOR_SOURCE = 3;

/**
 * Whether the translation source should detect the language of this comment: the device cannot
 * tell (`classifyLanguage` unknown: an unlisted language, or mixed) and it has at least
 * MIN_WORDS_FOR_SOURCE words of 2 letters or more ("Super pizza !" is not sent for that).
 */
export function sourceShouldDetect(text: string): boolean {
  if (classifyLanguage(text).kind !== 'unknown') return false;
  const t = text.normalize('NFC').trim().slice(0, 5000);
  return t.split(/[^\p{L}'’]+/u).filter((w) => (w.match(/\p{L}/gu) ?? []).length >= 2).length >= MIN_WORDS_FOR_SOURCE;
}
