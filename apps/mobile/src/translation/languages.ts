/**
 * Languages offered for a comment and its versions, their names, and the reader's language.
 */
import { normalizeLangTag, primaryLang } from '@triangulair/data';

/** Offered in the pickers (others can still come from friends or files). */
export const PICKER_LANGS = ['en', 'fr', 'es', 'de', 'it', 'pt', 'nl', 'ca', 'pl', 'sv', 'da', 'ja', 'zh', 'ko', 'ar', 'ru', 'tr', 'uk'] as const;

/**
 * Names of the European languages in French and English, the same on every engine (some have no
 * `Intl.DisplayNames`, or name the regional ones differently): the EU's official languages, other
 * common European ones and regional ones (Catalan, Basque, Galician, Breton, Occitan, Corsican).
 */
const EUROPEAN_NAMES: Record<string, [fr: string, en: string]> = {
  bg: ['bulgare', 'Bulgarian'], hr: ['croate', 'Croatian'], cs: ['tchèque', 'Czech'], da: ['danois', 'Danish'],
  nl: ['néerlandais', 'Dutch'], en: ['anglais', 'English'], et: ['estonien', 'Estonian'], fi: ['finnois', 'Finnish'],
  fr: ['français', 'French'], de: ['allemand', 'German'], el: ['grec', 'Greek'], hu: ['hongrois', 'Hungarian'],
  ga: ['irlandais', 'Irish'], it: ['italien', 'Italian'], lv: ['letton', 'Latvian'], lt: ['lituanien', 'Lithuanian'],
  mt: ['maltais', 'Maltese'], pl: ['polonais', 'Polish'], pt: ['portugais', 'Portuguese'], ro: ['roumain', 'Romanian'],
  sk: ['slovaque', 'Slovak'], sl: ['slovène', 'Slovenian'], es: ['espagnol', 'Spanish'], sv: ['suédois', 'Swedish'],
  no: ['norvégien', 'Norwegian'], nb: ['norvégien', 'Norwegian'], nn: ['norvégien', 'Norwegian'], is: ['islandais', 'Icelandic'],
  ca: ['catalan', 'Catalan'], eu: ['basque', 'Basque'], gl: ['galicien', 'Galician'], br: ['breton', 'Breton'],
  oc: ['occitan', 'Occitan'], co: ['corse', 'Corsican'], cy: ['gallois', 'Welsh'], lb: ['luxembourgeois', 'Luxembourgish'],
  sq: ['albanais', 'Albanian'], sr: ['serbe', 'Serbian'], bs: ['bosnien', 'Bosnian'], mk: ['macédonien', 'Macedonian'],
  uk: ['ukrainien', 'Ukrainian'], be: ['biélorusse', 'Belarusian'], ru: ['russe', 'Russian'], tr: ['turc', 'Turkish'],
};

/** A language's name in the UI language (`fr` → "French" / "français"), or the tag itself. */
export function languageName(tag: string, uiLocale: string): string {
  const ui = primaryLang(uiLocale);
  const named = (ui === 'fr' || ui === 'en') && !tag.includes('-') ? EUROPEAN_NAMES[primaryLang(tag)] : undefined;
  if (named) return named[ui === 'fr' ? 0 : 1];
  try {
    const n = new Intl.DisplayNames([uiLocale], { type: 'language' }).of(tag);
    if (n) return n;
  } catch {
    // Engines without Intl.DisplayNames.
  }
  return tag;
}

/** The same, capitalized, for a label of its own (a chip). */
export function languageLabel(tag: string, uiLocale: string): string {
  const n = languageName(tag, uiLocale);
  return n.charAt(0).toLocaleUpperCase(uiLocale) + n.slice(1);
}

/** Same language for a reader (`en-GB` and `en`). */
export const sameLanguage = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && primaryLang(a) === primaryLang(b);

/**
 * The language a version is added in by default: English for a comment that is not in English,
 * else French; a language that already has a version is skipped.
 */
export function defaultVersionLang(commentLang: string | null, existing: readonly string[]): string {
  const taken = new Set([...(commentLang ? [primaryLang(commentLang)] : []), ...existing.map(primaryLang)]);
  return PICKER_LANGS.find((l) => !taken.has(l) && (l === 'en' || l === 'fr')) ?? PICKER_LANGS.find((l) => !taken.has(l)) ?? 'en';
}

function deviceLanguages(): string[] {
  const out: string[] = [];
  // Browsers (React Native's `navigator` has no languages: the engine's locale below is the device's).
  if (typeof navigator !== 'undefined' && Array.isArray(navigator.languages)) out.push(...navigator.languages);
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') out.push(navigator.language);
  try {
    out.push(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    // ignore
  }
  return out.filter(Boolean);
}

function urlLang(): boolean {
  const search = typeof window !== 'undefined' ? window.location?.search : undefined;
  if (typeof search !== 'string') return false;
  try {
    return new URLSearchParams(search).has('lang');
  } catch {
    return false;
  }
}

/**
 * The reader's language: the app's language when it was chosen (Settings, or `?lang=` on the web),
 * else the device's first language, which may be one the app itself is not translated into (a
 * German tourist reads the app in English but gets comments in German when they exist).
 */
export function readerLanguage(uiLocale: string, chosen: string | null, device: readonly string[] = deviceLanguages()): string {
  if (chosen || urlLang()) return uiLocale;
  for (const d of device) {
    const tag = normalizeLangTag(d.replace('_', '-'));
    if (tag) return tag;
  }
  return uiLocale;
}

/**
 * "from <language>" for « Translated automatically from Spanish »: in French with the article
 * (« de l’espagnol », « du néerlandais », « de l’hindi », « du hongrois »), in English the name.
 */
export function fromLanguage(tag: string, uiLocale: string): string {
  const name = languageName(tag, uiLocale);
  if (primaryLang(uiLocale) !== 'fr') return name;
  const n = name.toLocaleLowerCase('fr');
  // Elided before a vowel or a mute h (hébreu, hindi); a few names start with an aspirated h.
  const elide = /^[aeiouyàâäéèêëîïôöûü]/u.test(n) || /^h(?:ébreu|indi|awaïen)/u.test(n);
  return elide ? `de l’${n}` : `du ${n}`;
}
