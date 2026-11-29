/**
 * The language of a comment, found on the device and never over the network.
 *
 * 1. The browser's on-device Language Detector API (Chrome and Edge on desktop, `LanguageDetector`
 *    in `self`), only when its model is already there (`availability()` is "available": a
 *    download is never started for this).
 * 2. Otherwise a small heuristic: common words of the main European languages (English, French,
 *    German, Spanish, Italian, Portuguese, Dutch) and a few letters only one of them uses. It
 *    answers only when one language clearly wins (null for "Super pizza !").
 *
 * The author can correct the result in manage mode; it is a hint for readers and their browser.
 */
import { normalizeLangTag } from '@triangulair/data';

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

/** The heuristic's answer: a language when one clearly wins (at least 2 points, twice the next one), else null. */
export function detectLanguageLocally(text: string): string | null {
  const ranked = Object.entries(heuristicScores(text)).sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (!best || best[1] < 2) return null;
  if (second && second[1] * 2 > best[1]) return null;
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
