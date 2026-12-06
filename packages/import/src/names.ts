// SPDX-License-Identifier: MPL-2.0
/**
 * Comparing my name for a place with OpenStreetMap's names for it (matching, match.ts).
 *
 * Names in exports differ from OSM's in predictable ways: a category word added or missing
 * ("Restaurant X", "Chez X", "Café X"), a city or a description appended ("X - Restaurant
 * Méditerranéen Montpellier", "X (Lyon)"), punctuation and case, accents and letters such as
 * Polish ł or Turkish ı dropped, Greek or Cyrillic written in Latin letters, words in another
 * order, a typo, or a name OSM only has as `name:fr`, `alt_name`, `old_name` or `brand`.
 *
 * So a name is reduced to its significant words (lower case, no accents, transliterated, articles
 * and category words set aside) and two names are compared word by word: how much of the shorter
 * one the longer one holds (with a little tolerance per word), and how much the longer adds. Every
 * name variant of the OSM object is compared and the best counts. Pure, unit-tested.
 */
import { latinForms, normalizeText } from '@triangulair/data';

const GREEK: [RegExp, string][] = [
  [/αι/g, 'ai'],
  [/ει/g, 'ei'],
  [/οι/g, 'oi'],
  [/ου/g, 'ou'],
  [/αυ/g, 'av'],
  [/ευ/g, 'ev'],
  [/(^|\s)μπ/g, '$1b'],
  [/μπ/g, 'mp'],
  [/(^|\s)ντ/g, '$1d'],
  [/ντ/g, 'nt'],
  [/γκ/g, 'gk'],
  [/γγ/g, 'ng'],
  [/θ/g, 'th'],
  [/χ/g, 'ch'],
  [/ψ/g, 'ps'],
  [/ξ/g, 'x'],
  [/φ/g, 'f'],
  [/β/g, 'v'],
  [/γ/g, 'g'],
  [/δ/g, 'd'],
  [/ζ/g, 'z'],
  [/η/g, 'i'],
  [/ι/g, 'i'],
  [/κ/g, 'k'],
  [/λ/g, 'l'],
  [/μ/g, 'm'],
  [/ν/g, 'n'],
  [/ο/g, 'o'],
  [/π/g, 'p'],
  [/ρ/g, 'r'],
  [/[σς]/g, 's'],
  [/τ/g, 't'],
  [/υ/g, 'y'],
  [/ω/g, 'o'],
  [/ε/g, 'e'],
  [/α/g, 'a'],
];

const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu',
  я: 'ya', і: 'i', ї: 'i', є: 'e', ґ: 'g',
};

/** Lower case, no accents, Greek and Cyrillic in Latin letters, `&` as "and", punctuation as spaces. */
export function matchText(s: string): string {
  let t = normalizeText(s.replace(/&/g, ' and ').replace(/[’'`´]/g, ' '));
  if (/[Ͱ-Ͽ]/.test(t)) for (const [re, to] of GREEK) t = t.replace(re, to);
  if (/[Ѐ-ӿ]/.test(t)) t = t.replace(/[Ѐ-ӿ]/g, (c) => CYRILLIC[c] ?? c);
  return t;
}

/** Articles and linking words, ignored (several languages). */
const ARTICLES = new Set([
  'le', 'la', 'les', 'l', 'de', 'du', 'des', 'd', 'au', 'aux', 'et', 'chez', 'a', 'en',
  'the', 'an', 'of', 'and', 'at', 'by',
  'il', 'lo', 'gli', 'el', 'los', 'las', 'da', 'di', 'del', 'della', 'dei', 'y', 'e',
  'der', 'die', 'das', 'zum', 'zur', 'und',
  'i', 'w', 'na', 've', 'o', 'to', 'ta', 'oi', 'tou', 'tis', 'ton',
]);

/** Words that say what kind of place it is, not which: set aside, kept as a category hint. */
const CATEGORY_WORDS: Record<string, string> = {
  restaurant: 'food', restaurants: 'food', resto: 'food', restaurante: 'food', ristorante: 'food', restauracja: 'food', restoran: 'food',
  restorani: 'food', lokanta: 'food', lokantasi: 'food', estiatorio: 'food', taverna: 'food', tavern: 'food', taberna: 'food', trattoria: 'food',
  osteria: 'food', brasserie: 'food', bistro: 'food', bistrot: 'food', pizzeria: 'food', creperie: 'food', cantine: 'food', canteen: 'food',
  pierogarnia: 'food', bar: 'drink', pub: 'drink', meyhane: 'drink', tavernaki: 'food', ouzeri: 'food', mezedopoleio: 'food', gastropub: 'drink',
  cafe: 'cafe', caffe: 'cafe', coffee: 'cafe', kawiarnia: 'cafe', kahve: 'cafe', kahvesi: 'cafe', kafe: 'cafe', kafeneio: 'cafe', cafeteria: 'cafe',
  salon: 'cafe', teahouse: 'cafe', kebab: 'fastfood', kebap: 'fastfood', kebabi: 'fastfood', doner: 'fastfood', snack: 'fastfood',
  boulangerie: 'bakery', bakery: 'bakery', piekarnia: 'bakery', firin: 'bakery', patisserie: 'bakery', cukiernia: 'bakery', fournos: 'bakery',
  hotel: 'hotel', hostel: 'hotel', otel: 'hotel', auberge: 'hotel', pension: 'hotel',
  musee: 'museum', museum: 'museum', muzeum: 'museum', muzesi: 'museum', mouseio: 'museum',
  cave: 'drink', vins: 'drink', wine: 'drink', winebar: 'drink', cocktail: 'drink', cocktails: 'drink',
  epicerie: 'shop', shop: 'shop', store: 'shop', boutique: 'shop', sklep: 'shop', magasin: 'shop',
};

/** Which OSM categories each hint is compatible with. */
const HINT_CATEGORIES: Record<string, readonly string[]> = {
  food: ['amenity=restaurant', 'amenity=fast_food', 'amenity=food_court', 'amenity=pub', 'amenity=bar', 'amenity=cafe'],
  drink: ['amenity=bar', 'amenity=pub', 'amenity=biergarten', 'amenity=nightclub', 'amenity=restaurant', 'shop=wine', 'amenity=cafe'],
  cafe: ['amenity=cafe', 'shop=coffee', 'shop=tea', 'amenity=restaurant', 'shop=bakery', 'shop=pastry', 'amenity=bar'],
  fastfood: ['amenity=fast_food', 'amenity=restaurant', 'amenity=food_court'],
  bakery: ['shop=bakery', 'shop=pastry', 'shop=confectionery', 'amenity=cafe'],
  hotel: ['tourism=hotel', 'tourism=hostel', 'tourism=guest_house', 'tourism=motel', 'tourism=apartment'],
  museum: ['tourism=museum', 'tourism=gallery', 'tourism=attraction', 'historic=*'],
  shop: ['shop=*'],
};

/** Descriptions appended after the name: everything after " - ", " | ", " – ", ", " or "(". */
const TAIL = /\s+[-–—|]\s+|\s*[|•·]\s*|\s*\(|,\s+/;

/** Names that are no name: a dropped pin, a default title, coordinates. */
const UNNAMED = [
  /^$/,
  /^(dropped|pinned|marked|my|saved|new)?\s*(pin|location|place|point|position|lieu|repere|endroit|emplacement|marker)\s*\d*$/,
  /^(untitled|unnamed|sans nom|sans titre|lieu sans nom|nouveau lieu|point|unknown|inconnu)(\s+\d+)?$/,
  /^point\s+\d+$/,
  /^-?\d+(\s\d+)*$/,
];

export function looksUnnamed(name: string): boolean {
  const t = matchText(name);
  return UNNAMED.some((re) => re.test(t));
}

export interface NameForm {
  /** Significant words (no articles, no category words); all words when nothing else is left. */
  core: string[];
  /** True when `core` is made of category words only ("Restaurant", "Le Bar"). */
  genericOnly: boolean;
  /** Category hints from the words set aside ("food", "drink"…). */
  hints: string[];
}

const formCache = new Map<string, NameForm>();

/** The significant words of a name, and what its category words hint at. */
export function nameForm(name: string): NameForm {
  const hit = formCache.get(name);
  if (hit) return hit;
  const words = matchText(name).split(' ').filter(Boolean);
  const hints: string[] = [];
  const core: string[] = [];
  for (const w of words) {
    const h = CATEGORY_WORDS[w];
    if (h) {
      if (!hints.includes(h)) hints.push(h);
    } else if (!ARTICLES.has(w)) core.push(w);
  }
  const f: NameForm =
    core.length > 0 ? { core, genericOnly: false, hints } : { core: words.filter((w) => !ARTICLES.has(w)).length ? words.filter((w) => !ARTICLES.has(w)) : words, genericOnly: true, hints };
  if (formCache.size > 20_000) formCache.clear();
  formCache.set(name, f);
  return f;
}

/** Edit similarity of two words (optimal string alignment: a swap of two letters is one edit), 0 to 1. */
export function wordSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const short = a.length <= b.length ? a : b;
  const long = a.length <= b.length ? b : a;
  // One is the start of the other ("pierogarnia" / "pierog", "kawiarni" / "kawiarnia").
  if (short.length >= 4 && long.startsWith(short)) return 0.85 + 0.1 * (short.length / long.length);
  if (Math.abs(a.length - b.length) > 3) return 0;
  const n = a.length;
  const m = b.length;
  let prev2: number[] = [];
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
    }
    prev2 = prev;
    prev = cur;
  }
  const s = 1 - prev[m]! / Math.max(n, m);
  // Short words must be (nearly) equal: "bar" / "bay" is not a typo worth counting.
  const floor = long.length <= 4 ? 0.99 : long.length <= 6 ? 0.8 : 0.7;
  return s >= floor ? s : 0;
}

/** How much of `xs` (weighted by word length) `ys` holds. */
function cover(xs: readonly string[], ys: readonly string[]): number {
  let got = 0;
  let total = 0;
  for (const x of xs) {
    let best = 0;
    for (const y of ys) best = Math.max(best, wordSimilarity(x, y));
    got += best * x.length;
    total += x.length;
  }
  return total === 0 ? 0 : got / total;
}

function bigramDice(x: string, y: string): number {
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i + 1 < x.length; i++) grams.set(x.slice(i, i + 2), (grams.get(x.slice(i, i + 2)) ?? 0) + 1);
  let inter = 0;
  for (let i = 0; i + 1 < y.length; i++) {
    const g = y.slice(i, i + 2);
    const c = grams.get(g) ?? 0;
    if (c > 0) {
      inter++;
      grams.set(g, c - 1);
    }
  }
  return (2 * inter) / (x.length - 1 + y.length - 1);
}

/**
 * Similarity of two names, 0 to 1. 1: the same significant words (in any order, spaces aside).
 * One name holding all of the other's ("X" in "X - Restaurant Méditerranéen Montpellier") scores
 * 0.85 to 1 depending on how much is added; a word in common among others, much less.
 */
export function namesSimilarity(a: string, b: string): number {
  const x = nameForm(a);
  const y = nameForm(b);
  if (x.core.length === 0 || y.core.length === 0) return 0;
  // A name made of category words only ("Restaurant", "Le Bar") is only like the very same name.
  if (x.genericOnly || y.genericOnly) return x.core.join(' ') === y.core.join(' ') && x.genericOnly === y.genericOnly ? 0.9 : 0;
  const cx = x.core.join('');
  const cy = y.core.join('');
  if (cx === cy) return 1;
  const [s, l] = cx.length <= cy.length ? [x.core, y.core] : [y.core, x.core];
  const sLen = Math.min(cx.length, cy.length);
  const covS = cover(s, l);
  const covL = cover(l, s);
  let sim = covS * (0.85 + 0.15 * covL);
  // A short single word held by a long name ("Roma" in "Pizzeria Roma Nova Bella") says little.
  if (sLen < 4) sim *= 0.6;
  else if (s.length === 1 && sLen < 6 && covL < 0.5) sim *= 0.9;
  // Whole-string likeness catches typos across word boundaries.
  const dice = bigramDice(cx, cy);
  return Math.min(1, Math.max(sim, dice >= 0.75 ? dice : 0));
}

/** Tags whose values are names of the object, with how much a match on each counts. */
const NAME_KEYS: [RegExp, number][] = [
  [/^name$/, 1],
  [/^(official_name|short_name|int_name|loc_name|reg_name|nat_name|alt_name)$/, 1],
  [/^name:[a-z]{2,3}(-[A-Za-z]+)?$/, 1],
  [/^(alt_name|official_name|short_name):[a-z]{2,3}$/, 0.97],
  [/^old_name(:[a-z]{2,3})?$/, 0.93],
  [/^brand(:[a-z]{2,3})?$/, 0.93],
];

/** Every name of an OSM object (each once), with its weight. */
export function namesOf(c: { name: string; tags?: Record<string, string> }): { name: string; weight: number }[] {
  const out = new Map<string, number>([[c.name, 1]]);
  // A name in another script: its Latin forms too (`int_name`, `name:xx-Latn`, the transliteration; data/latin.ts).
  for (const n of latinForms(c.name, c.tags)) if (!out.has(n)) out.set(n, 1);
  for (const [k, v] of Object.entries(c.tags ?? {})) {
    const w = NAME_KEYS.find(([re]) => re.test(k))?.[1];
    if (!w || !v) continue;
    for (const part of v.split(';')) {
      const n = part.trim();
      if (n && (out.get(n) ?? 0) < w) out.set(n, w);
    }
    if (out.size > 16) break;
  }
  return [...out.entries()].map(([name, weight]) => ({ name, weight }));
}

/** My name without an appended description ("X - Restaurant Méditerranéen Montpellier" → "X"). */
export function headOf(name: string): string {
  const head = name.split(TAIL)[0]?.trim() ?? '';
  return nameForm(head).core.length > 0 && !nameForm(head).genericOnly ? head : name;
}

/**
 * Words common in names that do not tell one place from another: food, cuisines, kinds of venue
 * (several languages), beside the category words. Sharing one of them is no evidence.
 */
const WEAK_WORDS = new Set([
  'pizza', 'pizzas', 'pizze', 'burger', 'burgers', 'sushi', 'grill', 'grillbar', 'steak', 'steakhouse', 'diner', 'deli', 'kitchen',
  'cuisine', 'cucina', 'cocina', 'kuche', 'food', 'foods', 'eatery', 'sandwich', 'sandwiches', 'tacos', 'taco', 'ramen', 'noodle',
  'noodles', 'wok', 'tapas', 'pasta', 'gelato', 'gelateria', 'glacier', 'ice', 'cream', 'juice', 'tea', 'bagel', 'bagels', 'donut',
  'donuts', 'crepe', 'crepes', 'kebabs', 'gyros', 'falafel', 'shawarma', 'pide', 'lahmacun', 'cig', 'kofte', 'pierogi', 'souvlaki',
  'thai', 'chinese', 'indian', 'italian', 'japanese', 'vietnamese', 'mexican', 'greek', 'turkish', 'lebanese', 'korean', 'french',
  'asian', 'american', 'spanish', 'portuguese', 'hungarian', 'polish', 'oriental',
  'lounge', 'club', 'inn', 'lodge', 'motel', 'guesthouse', 'apartments', 'apartment', 'suites', 'rooms', 'resort', 'spa',
  'gasthaus', 'gasthof', 'kneipe', 'imbiss', 'baeckerei', 'backerei', 'konditorei', 'wirtshaus', 'birreria', 'enoteca', 'cerveceria',
  'pasteleria', 'panaderia', 'padaria', 'pastelaria', 'cervejaria', 'tasca', 'churrascaria', 'etterem', 'kavezo', 'cukraszda',
  'pekseg', 'bistrobar', 'pizzaria', 'bierstube', 'kawiarenka', 'bar', 'house', 'haus', 'maison', 'casa', 'chez',
]);

/** The words of a locality's name ("1051 Budapest", "Saint-Germain"), for a stop-list: no numbers, no articles. */
export function localityWords(name: string | undefined | null): string[] {
  if (!name) return [];
  return matchText(name)
    .split(' ')
    .filter((w) => w.length >= 3 && !/\d/.test(w) && !ARTICLES.has(w));
}

/** How alike two names are, and the distinctive words they share (what tells it is the same place). */
export interface NameEvidence {
  similarity: number;
  /**
   * Distinctive words in common: not a place name of the area (a city, a district…), not a generic
   * word ("restaurant", "kebab", "pizza"). Empty: the names only share such words, or nothing.
   */
  shared: string[];
  /** How much of the shorter name's distinctive words the other holds, 0 to 1 (by word length). */
  coverage: number;
}

/**
 * A candidate whose names share no distinctive word with mine is at most this similar: a place
 * nearby, never a name match ("Red Heron Lisbon" / "Lisbon Burger").
 */
export const NEARBY_SIMILARITY = 0.3;

const NO_STOP: ReadonlySet<string> = new Set();

const wordsOf = (name: string) => matchText(name).split(' ').filter(Boolean);
const withoutStop = (name: string, stop: ReadonlySet<string>) => (stop.size === 0 ? name : wordsOf(name).filter((w) => !stop.has(w)).join(' '));

/** The distinctive words of a name: significant, not generic, not a place name of the area. */
export function distinctiveWords(name: string, stop: ReadonlySet<string> = NO_STOP): string[] {
  const f = nameForm(name);
  if (f.genericOnly) return [];
  return f.core.filter((w) => !stop.has(w) && !WEAK_WORDS.has(w) && !/^\d+$/.test(w));
}

/** One of my names against one of the object's. */
function evidence(mine: string, theirs: string, stop: ReadonlySet<string>): NameEvidence {
  const mineD = distinctiveWords(mine, stop);
  if (mineD.length === 0) {
    // My name says nothing beyond place names and generic words ("Kebab Budapest"): only the same words.
    const a = wordsOf(mine).filter((w) => !ARTICLES.has(w)).sort();
    const b = wordsOf(theirs).filter((w) => !ARTICLES.has(w)).sort();
    const sim = namesSimilarity(mine, theirs);
    return a.length > 0 && a.join(' ') === b.join(' ') ? { similarity: sim, shared: a, coverage: 1 } : { similarity: Math.min(sim, NEARBY_SIMILARITY), shared: [], coverage: 0 };
  }
  const a = withoutStop(mine, stop);
  const b = withoutStop(theirs, stop);
  const theirWords = nameForm(b).genericOnly ? [] : nameForm(b).core;
  const theirD = theirWords.filter((w) => !WEAK_WORDS.has(w) && !/^\d+$/.test(w));
  let shared = mineD.filter((w) => theirWords.some((y) => wordSimilarity(w, y) > 0));
  const [s, l] = mineD.join('').length <= theirD.join('').length ? [mineD, theirD] : [theirD, mineD];
  let coverage = s.length > 0 ? cover(s, l) : 0;
  if (theirWords.length > 0) {
    // Across word boundaries ("Monbelsol" / "Mon Bel Sol"), or a typo between words.
    const jm = mineD.join('');
    const jt = theirD.join('');
    const whole = (jm.length >= 4 && jt.includes(jm)) || (jt.length >= 4 && jm.includes(jt)) ? 1 : bigramDice(jm, jt);
    if (whole >= 0.75) {
      if (shared.length === 0) shared = [jm];
      coverage = Math.max(coverage, whole);
    }
  }
  const sim = b.trim() ? namesSimilarity(a, b) : 0;
  return shared.length > 0 ? { similarity: sim, shared, coverage } : { similarity: Math.min(sim, NEARBY_SIMILARITY), shared: [], coverage: 0 };
}

/**
 * Best evidence that the object is my place, over its names (my name whole, or without its tail).
 * `stop`: the words of the place names around (city, district, region…, as `localityWords` gives
 * them): set aside on both sides, so "Red Heron Lisbon" is compared with "Red Heron", and a shared
 * city name alone is no match. Without a distinctive word in common the similarity stays at most
 * `NEARBY_SIMILARITY`.
 */
export function nameEvidence(mine: string, c: { name: string; tags?: Record<string, string> }, stop: ReadonlySet<string> = NO_STOP): NameEvidence {
  if (looksUnnamed(mine)) return { similarity: 0, shared: [], coverage: 0 };
  const head = headOf(mine);
  let best: NameEvidence = { similarity: 0, shared: [], coverage: 0 };
  for (const { name, weight } of namesOf(c)) {
    const whole = evidence(mine, name, stop);
    const short = head !== mine ? evidence(head, name, stop) : null;
    const e = short && short.similarity * 0.97 > whole.similarity ? { ...short, similarity: short.similarity * 0.97 } : whole;
    const s = e.similarity * weight;
    if (s > best.similarity || (s === best.similarity && best.shared.length === 0 && e.shared.length > 0)) best = { ...e, similarity: s };
    if (best.similarity >= 1) break;
  }
  return best;
}

/** Best similarity of my name to any of the object's names (my name whole, or without its tail). */
export function bestNameSimilarity(mine: string, c: { name: string; tags?: Record<string, string> }, stop: ReadonlySet<string> = NO_STOP): number {
  return nameEvidence(mine, c, stop).similarity;
}

/** The category hints of my place: from its name's category words, and its own OSM category. */
export function categoryHints(name: string, category?: string | null): string[] {
  const hints = [...nameForm(name).hints];
  if (category) for (const [h, cats] of Object.entries(HINT_CATEGORIES)) if (cats.includes(category) && !hints.includes(h)) hints.push(h);
  return hints;
}

/**
 * Whether an OSM category fits my place's hints: 1 (fits), -1 (does not), 0 (nothing to tell).
 * A tie-breaker only.
 */
export function categoryFit(hints: readonly string[], category: string | null): number {
  if (hints.length === 0 || !category) return 0;
  const key = category.split('=')[0];
  for (const h of hints) {
    const cats = HINT_CATEGORIES[h] ?? [];
    if (cats.includes(category) || cats.includes(`${key}=*`)) return 1;
  }
  return -1;
}

/** Words of an address line ("12 rue de la Paix, 34000 Montpellier" → number and street words). */
export function sameStreetAndNumber(myAddress: string | undefined, tags: Record<string, string> | undefined): boolean {
  if (!myAddress || !tags) return false;
  const nb = tags['addr:housenumber'];
  const street = tags['addr:street'];
  if (!nb || !street) return false;
  const mine = ` ${matchText(myAddress)} `;
  const streetWords = matchText(street)
    .split(' ')
    .filter((w) => w.length >= 3 && !ARTICLES.has(w) && !['rue', 'avenue', 'boulevard', 'place', 'street', 'road', 'ulica', 'ul', 'odos', 'sokak', 'caddesi'].includes(w));
  return mine.includes(` ${matchText(nb)} `) && streetWords.length > 0 && streetWords.every((w) => mine.includes(` ${w} `));
}
