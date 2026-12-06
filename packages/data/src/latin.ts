// SPDX-License-Identifier: MPL-2.0
/**
 * Place names in the Latin alphabet (Settings › Map, "Show names in the Latin alphabet").
 *
 * An OpenStreetMap `name` written in another script (Greek, Cyrillic, Arabic, Chinese…) is shown
 * by a Latin name when one is known: the `name:<language>` of the app's language, `int_name`,
 * `name:en`, `name:latin` (OpenMapTiles), a `name:<xx>-Latn` tag (`name:ja-Latn`,
 * `name:zh-Latn-pinyin`), and last a transliteration (Greek and Cyrillic only, written here). The
 * original stays available (`original`), shown under it on the card. Names already in the Latin
 * alphabet are left alone (Polish, Czech, Vietnamese… keep their own name).
 *
 * Display only: nothing here changes a stored name. Pure, unit-tested.
 */

type Tags = Readonly<Record<string, string | undefined | null>> | null | undefined;

/** Code point ranges of the Latin script (Basic Latin to Latin Extended-E, full-width). */
const LATIN_RANGES: readonly (readonly [number, number])[] = [
  [0x0041, 0x005a],
  [0x0061, 0x007a],
  [0x00aa, 0x00aa],
  [0x00ba, 0x00ba],
  [0x00c0, 0x024f],
  [0x0250, 0x02af],
  [0x1d00, 0x1d7f],
  [0x1e00, 0x1eff],
  [0x2c60, 0x2c7f],
  [0xa720, 0xa7ff],
  [0xab30, 0xab6f],
  [0xff21, 0xff3a],
  [0xff41, 0xff5a],
];

function isLatinLetter(cp: number): boolean {
  for (const [a, b] of LATIN_RANGES) if (cp >= a && cp <= b) return true;
  return false;
}

const LETTER = /\p{L}/u;

/** True when the text has a letter of another script than Latin (digits and punctuation aside). */
export function needsLatin(text: string): boolean {
  for (const ch of text) {
    if (LETTER.test(ch) && !isLatinLetter(ch.codePointAt(0)!)) return true;
  }
  return false;
}

/** True when the text has letters and all of them are Latin. */
export function isLatinName(text: string | null | undefined): text is string {
  if (!text || !text.trim()) return false;
  let letters = false;
  for (const ch of text) {
    if (!LETTER.test(ch)) continue;
    if (!isLatinLetter(ch.codePointAt(0)!)) return false;
    letters = true;
  }
  return letters;
}

// ---- Transliteration (Greek: ELOT 743 / UN; Cyrillic: a common romanization) ----

const GREEK: Record<string, string> = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x',
  ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
};
/** After αυ, ευ, ηυ: these letters (and the end of a word) make the υ an "f". */
const GREEK_VOICELESS = new Set(['θ', 'κ', 'ξ', 'π', 'σ', 'ς', 'τ', 'φ', 'χ', 'ψ']);

const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  // Ukrainian, Belarusian
  є: 'ye', і: 'i', ї: 'yi', ґ: 'g', ў: 'u',
  // Serbian, Macedonian
  ђ: 'đ', ј: 'j', љ: 'lj', њ: 'nj', ћ: 'ć', џ: 'dž', ѓ: 'gj', ќ: 'kj', ѕ: 'dz',
};

/** Ukrainian (a text with і, ї, є or ґ): the national romanization (2010), first letter of a word apart. */
const UKRAINIAN: Record<string, string> = { и: 'y', г: 'h', ґ: 'g', х: 'kh', щ: 'shch' };
const UKRAINIAN_START: Record<string, [string, string]> = {
  є: ['ye', 'ie'],
  ї: ['yi', 'i'],
  й: ['y', 'i'],
  ю: ['yu', 'iu'],
  я: ['ya', 'ia'],
};

interface Unit {
  /** Lower-case base letter (marks removed). */
  base: string;
  upper: boolean;
  /** Greek diaeresis (ϊ, ϋ): never part of a digraph. */
  diaeresis: boolean;
  /** Anything that is not a Greek or Cyrillic letter, kept as it is. */
  raw?: string;
}

function units(text: string): Unit[] {
  const out: Unit[] = [];
  for (const ch of text.normalize('NFC')) {
    const lower = ch.toLowerCase();
    const parts = lower.normalize('NFD');
    const base = parts[0] ?? '';
    // Ё / Й are letters of their own (do not split their marks).
    if (CYRILLIC[lower] !== undefined) {
      out.push({ base: lower, upper: ch !== lower, diaeresis: false });
    } else if (GREEK[base] !== undefined) {
      out.push({ base, upper: ch !== lower, diaeresis: parts.includes('̈') });
    } else {
      out.push({ base: '', upper: false, diaeresis: false, raw: ch });
    }
  }
  return out;
}

const isGreekUnit = (u: Unit | undefined): boolean => !!u && !u.raw && GREEK[u.base] !== undefined;
const isLetterUnit = (u: Unit | undefined): boolean => !!u && (!u.raw || LETTER.test(u.raw));

/** Writes `latin` with the case of the source letters (Θ → Th, ΘΕΑ → THEA). */
function cased(latin: string, from: readonly Unit[], next: Unit | undefined): string {
  if (!latin || !from[0]?.upper) return latin;
  // A whole word in capitals stays in capitals.
  const allCaps = from.every((u) => u.upper) && (from.length > 1 || (!!next && !next.raw && next.upper));
  return allCaps ? latin.toUpperCase() : latin[0]!.toUpperCase() + latin.slice(1);
}

/**
 * The Latin transliteration of a Greek or Cyrillic text; null when it has letters of another
 * non-Latin script (Chinese, Arabic…), which are not transliterated here.
 */
export function transliterate(text: string): string | null {
  const u = units(text);
  const ukrainian = /[іїєґ]/iu.test(text);
  let out = '';
  for (let i = 0; i < u.length; i++) {
    const a = u[i]!;
    if (a.raw !== undefined) {
      out += a.raw;
      continue;
    }
    const b = u[i + 1];
    const prev = u[i - 1];
    if (CYRILLIC[a.base] !== undefined) {
      const start = UKRAINIAN_START[a.base];
      const latin = !ukrainian ? CYRILLIC[a.base]! : start ? start[isLetterUnit(prev) ? 1 : 0] : (UKRAINIAN[a.base] ?? CYRILLIC[a.base]!);
      out += cased(latin, [a], b);
      continue;
    }
    const pair = isGreekUnit(b) && !b!.diaeresis ? a.base + b!.base : '';
    const wordStart = !isLetterUnit(prev);
    let latin: string | null = null;
    switch (pair) {
      case 'ου':
        latin = 'ou';
        break;
      case 'αυ':
      case 'ευ':
      case 'ηυ': {
        const after = u[i + 2];
        const f = !isGreekUnit(after) || GREEK_VOICELESS.has(after!.base);
        latin = (a.base === 'α' ? 'a' : a.base === 'ε' ? 'e' : 'i') + (f ? 'f' : 'v');
        break;
      }
      case 'γγ':
        latin = 'ng';
        break;
      case 'γξ':
        latin = 'nx';
        break;
      case 'γχ':
        latin = 'nch';
        break;
      case 'γκ':
        latin = wordStart ? 'g' : 'gk';
        break;
      case 'μπ':
        latin = wordStart ? 'b' : 'mp';
        break;
      case 'ντ':
        latin = wordStart ? 'd' : 'nt';
        break;
    }
    if (latin !== null) {
      out += cased(latin, [a, b!], u[i + 2]);
      i++;
      continue;
    }
    out += cased(GREEK[a.base]!, [a], b);
  }
  return needsLatin(out) ? null : out;
}

// ---- The name to show ----

export interface ShownName {
  /** The name to show. */
  name: string;
  /** The OSM name, when `name` is another (shown under it), else null. */
  original: string | null;
}

/** `name:<xx>-Latn…` tags (romanizations), in a stable order. */
function latnTags(tags: Tags): string[] {
  if (!tags) return [];
  return Object.keys(tags)
    .filter((k) => /^name:[a-z]{2,3}-Latn(?:-[A-Za-z0-9-]+)?$/.test(k))
    .sort()
    .map((k) => tags[k] ?? '')
    .filter(Boolean);
}

/** The Latin names of a place, in the order they are preferred (the transliteration last). */
function latinCandidates(name: string, tags: Tags, lang: string): string[] {
  const t = tags ?? {};
  const l = lang.slice(0, 2).toLowerCase();
  const list = [t[`name:${l}`], t.int_name, t.name_int, t['name:en'], t.name_en, t['name:latin'], ...latnTags(tags), transliterate(name)];
  return list.map((v) => (typeof v === 'string' ? v.trim() : '')).filter((v) => isLatinName(v));
}

/**
 * The name to show for an OSM name and its tags: itself when it is in the Latin alphabet (or when
 * `latin` is off), else the first Latin name known (see the file's comment), with the original.
 * A name with no Latin form known (a Chinese name with no tag, no transliteration) stays as it is.
 */
export function latinName(name: string, tags: Tags, lang: string, latin = true): ShownName {
  if (!latin || !name || !needsLatin(name)) return { name, original: null };
  const found = latinCandidates(name, tags, lang)[0];
  return found && found !== name ? { name: found, original: name } : { name, original: null };
}

/**
 * Every Latin form of a name that is not in the Latin alphabet (for search: "Mirmitzeli" finds
 * "Μιρμιτζέλι"): the preferred ones, every Latin `name:xx`, and the transliteration. Empty when the
 * name is already in the Latin alphabet.
 */
export function latinForms(name: string, tags: Tags): string[] {
  if (!name || !needsLatin(name)) return [];
  const out = new Set(latinCandidates(name, tags, 'en'));
  for (const [k, v] of Object.entries(tags ?? {})) {
    if (/^name:[a-z]{2,3}$/.test(k) && isLatinName(v)) out.add(v.trim());
  }
  return [...out];
}
