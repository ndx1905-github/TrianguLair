/**
 * Tags as concepts with labels per language (spec "Tags" > "One tag, several languages"). Pure,
 * unit-tested.
 *
 * A tag is one concept: "Glaces" and "Ice cream" are the same tag, shown in the app's language.
 * Its labels (`TagRecord.labels`, optional) win; failing a label in the app's language, a built-in
 * dictionary of common categories, cuisines and OSM values gives one ("African" shows as
 * "Africaine" in French); failing that, the name as the user wrote it.
 *
 * Matching (friends' tags, OSM values, the "Tidy my tags" assistant) goes by concept: any label,
 * accents, case, plurals and French feminine endings ignored ("Éthiopienne" = "Ethiopien"), the
 * dictionary's synonyms ("Coffee shop" = "Café"), and the OSM value (`cuisine=thai`,
 * `amenity=cafe`). A few names depend on their parent: "Grec" under "Snack" is a kebab, not
 * Greek cuisine.
 */
import { CUISINE_NAMES } from './cuisine';
import { foldText } from './text';

export type TagLang = 'fr' | 'en';
export const TAG_LANGS: readonly TagLang[] = ['fr', 'en'];

export interface Concept {
  id: string;
  /** Labels per language, the first one shown; the others are synonyms. */
  fr: readonly string[];
  en: readonly string[];
  /** OSM values (`key=value`) of the concept. */
  osm: readonly string[];
  /** The concept it usually sits under ("Brunch" under "Café"): where the assistant puts it. */
  home?: string;
}

/** Common categories (the cuisines come from `CUISINE_NAMES`, merged in below). */
const CATEGORIES: readonly Concept[] = [
  { id: 'restaurant', fr: ['Restaurant', 'Resto', 'Restau'], en: ['Restaurant', 'Food'], osm: ['amenity=restaurant'] },
  { id: 'cafe', fr: ['Café', 'Coffee shop'], en: ['Café', 'Cafe', 'Coffee shop', 'Coffee', 'Coffeehouse'], osm: ['amenity=cafe', 'cuisine=coffee_shop', 'shop=coffee'] },
  { id: 'tea_room', fr: ['Salon de thé'], en: ['Tea room', 'Teahouse', 'Tea house', 'Tea shop'], osm: ['cuisine=tea', 'shop=tea'] },
  { id: 'bakery', fr: ['Boulangerie'], en: ['Bakery'], osm: ['shop=bakery', 'cuisine=bakery'] },
  { id: 'pastry', fr: ['Pâtisserie'], en: ['Pastry shop', 'Pastry'], osm: ['shop=pastry'] },
  { id: 'bar', fr: ['Bar'], en: ['Bar', 'Pub'], osm: ['amenity=bar', 'amenity=pub'] },
  { id: 'wine_bar', fr: ['Bar à vin', 'Cave à vin'], en: ['Wine bar'], osm: [] },
  { id: 'park', fr: ['Parc', 'Jardin', 'Plein air'], en: ['Park', 'Garden', 'Openair', 'Open air'], osm: ['leisure=park', 'leisure=garden'] },
  { id: 'viewpoint', fr: ['Point de vue', 'Vue'], en: ['Viewpoint', 'View'], osm: ['tourism=viewpoint'] },
  { id: 'museum', fr: ['Musée'], en: ['Museum'], osm: ['tourism=museum'] },
  { id: 'gallery', fr: ['Galerie'], en: ['Gallery', 'Art gallery'], osm: ['tourism=gallery'] },
  { id: 'music', fr: ['Musique', 'Concert'], en: ['Music', 'Live music'], osm: ['amenity=music_venue', 'amenity=concert_hall'] },
  { id: 'shop', fr: ['Boutique', 'Magasin', 'Shopping'], en: ['Shop', 'Store', 'Shopping'], osm: [] },
  { id: 'bookshop', fr: ['Librairie'], en: ['Bookshop', 'Bookstore', 'Book shop'], osm: ['shop=books'] },
  { id: 'hotel', fr: ['Hôtel'], en: ['Hotel'], osm: ['tourism=hotel'] },
  { id: 'market', fr: ['Marché'], en: ['Market', 'Marketplace'], osm: ['amenity=marketplace'] },
  { id: 'snack', fr: ['Snack', 'Restauration rapide', 'Street food'], en: ['Snack', 'Fast food', 'Street food'], osm: ['amenity=fast_food'] },
  { id: 'kebab', fr: ['Kebab'], en: ['Kebab'], osm: ['cuisine=kebab'], home: 'snack' },
  { id: 'ice_cream', fr: ['Glaces', 'Glacier'], en: ['Ice cream', 'Gelato'], osm: ['amenity=ice_cream', 'cuisine=ice_cream', 'shop=ice_cream'] },
  { id: 'breakfast', fr: ['Petit-déjeuner', 'Petit déj'], en: ['Breakfast'], osm: ['cuisine=breakfast'], home: 'cafe' },
  { id: 'brunch', fr: ['Brunch'], en: ['Brunch'], osm: ['cuisine=brunch'], home: 'cafe' },
  { id: 'juice', fr: ['Jus', 'Bar à jus'], en: ['Juice', 'Juice bar', 'Juices'], osm: ['cuisine=juice'], home: 'cafe' },
  { id: 'bagel', fr: ['Bagels'], en: ['Bagels'], osm: ['cuisine=bagel'], home: 'snack' },
  { id: 'falafel', fr: ['Falafels'], en: ['Falafel'], osm: ['cuisine=falafel'], home: 'snack' },
  { id: 'spring_rolls', fr: ['Rouleaux de printemps', 'Nems'], en: ['Spring rolls'], osm: [], home: 'snack' },
  { id: 'sandwich', fr: ['Sandwichs'], en: ['Sandwiches', 'Sandwich'], osm: ['cuisine=sandwich'], home: 'snack' },
  { id: 'galette', fr: ['Galettes', 'Crêpes salées'], en: ['Savory pancakes', 'Savoury pancakes', 'Galettes'], osm: [] },
  { id: 'traditional', fr: ['Traditionnelle', 'Traditionnel'], en: ['Traditional'], osm: [] },
  { id: 'meat', fr: ['Viande'], en: ['Meat'], osm: [] },
  { id: 'soup', fr: ['Soupe', 'Soupes'], en: ['Soup', 'Soups'], osm: ['cuisine=soup'] },
  { id: 'cuban', fr: ['Cubaine'], en: ['Cuban'], osm: ['cuisine=cuban'] },
  { id: 'honduran', fr: ['Hondurienne'], en: ['Honduran'], osm: ['cuisine=honduran'] },
  { id: 'practical', fr: ['Pratique', 'Services'], en: ['Practical', 'Services', 'Errands'], osm: [] },
  { id: 'laundry', fr: ['Laverie'], en: ['Laundry', 'Laundromat'], osm: ['shop=laundry', 'shop=dry_cleaning'] },
  { id: 'supermarket', fr: ['Supermarché', 'Épicerie'], en: ['Supermarket', 'Grocery', 'Grocery store'], osm: ['shop=supermarket', 'shop=convenience'] },
  { id: 'beach', fr: ['Plage'], en: ['Beach'], osm: ['natural=beach'] },
  { id: 'cinema', fr: ['Cinéma'], en: ['Cinema', 'Movie theater'], osm: ['amenity=cinema'] },
  { id: 'theatre', fr: ['Théâtre'], en: ['Theatre', 'Theater'], osm: ['amenity=theatre'] },
];

/** Cuisine values merged into a category above (the same concept). */
const CUISINE_INTO: Readonly<Record<string, string>> = { coffee_shop: 'cafe', bakery: 'bakery', ice_cream: 'ice_cream', breakfast: 'breakfast', brunch: 'brunch', bagel: 'bagel', sandwich: 'sandwich', kebab: 'kebab', bbq: 'barbecue', italian_pizza: 'pizza' };

/** A name that means another concept under a given parent concept: "Snack › Grec" is a kebab. */
const IN_CONTEXT: readonly { parent: string; name: string; concept: string }[] = [
  { parent: 'snack', name: 'grec', concept: 'kebab' },
];

export const CONCEPTS: readonly Concept[] = (() => {
  const byId = new Map<string, { id: string; fr: string[]; en: string[]; osm: string[]; home?: string }>();
  for (const c of CATEGORIES) byId.set(c.id, { ...c, fr: [...c.fr], en: [...c.en], osm: [...c.osm] });
  for (const [value, n] of Object.entries(CUISINE_NAMES)) {
    const id = CUISINE_INTO[value] ?? value;
    const c = byId.get(id) ?? { id, fr: [], en: [], osm: [] };
    if (!c.fr.includes(n.fr)) c.fr.push(n.fr);
    if (!c.en.includes(n.en)) c.en.push(n.en);
    if (!c.osm.includes(`cuisine=${value}`)) c.osm.push(`cuisine=${value}`);
    byId.set(id, c);
  }
  return [...byId.values()];
})();

const CONCEPT_BY_ID = new Map(CONCEPTS.map((c) => [c.id, c]));

export function conceptById(id: string): Concept | undefined {
  return CONCEPT_BY_ID.get(id);
}

/** Singular, masculine form of one folded word (English and French). */
function baseWord(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('eaux')) w = w.slice(0, -1);
  else if (w.endsWith('aux') && w.length > 4) w = `${w.slice(0, -3)}al`;
  else if (/(ch|sh|x|ss)es$/.test(w)) w = w.slice(0, -2);
  else if ((w.endsWith('s') || w.endsWith('x')) && !w.endsWith('ss')) w = w.slice(0, -1);
  // French feminine endings: "éthiopienne" → "ethiopien", "japonaise" → "japonais", "grecque" → "grec".
  const fem: [string, string][] = [['ienne', 'ien'], ['enne', 'en'], ['aise', 'ais'], ['oise', 'ois'], ['aine', 'ain'], ['ecque', 'ec'], ['elle', 'el'], ['aie', 'ai'], ['ine', 'in']];
  for (const [f, m] of fem) if (w.length > f.length + 1 && w.endsWith(f)) return w.slice(0, -f.length) + m;
  return w;
}

/** The matching key of a label: folded, punctuation removed, singular, masculine. */
export function labelKey(label: string): string {
  return foldText(label)
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(baseWord)
    .join(' ');
}

/** key → concept id, and key → languages it is a label in. */
const KEY_INDEX = (() => {
  const concept = new Map<string, string>();
  const langs = new Map<string, Set<TagLang>>();
  for (const c of CONCEPTS) {
    for (const lang of TAG_LANGS) {
      for (const l of c[lang]) {
        const k = labelKey(l);
        if (!concept.has(k)) concept.set(k, c.id);
        if (concept.get(k) === c.id) {
          const s = langs.get(k) ?? new Set<TagLang>();
          s.add(lang);
          langs.set(k, s);
        }
      }
    }
    for (const o of c.osm) {
      const v = labelKey(o.split('=')[1] ?? '');
      if (v && !concept.has(v)) concept.set(v, c.id);
    }
  }
  return { concept, langs };
})();

const OSM_INDEX = (() => {
  const m = new Map<string, string>();
  for (const c of CONCEPTS) for (const o of c.osm) if (!m.has(o)) m.set(o, c.id);
  return m;
})();

/** The dictionary concept of a label ("Coffee shop" → cafe), or null. */
export function conceptOfLabel(label: string, parentConcept?: string | null): string | null {
  const k = labelKey(label);
  if (!k) return null;
  if (parentConcept) {
    const ctx = IN_CONTEXT.find((x) => x.parent === parentConcept && x.name === k);
    if (ctx) return ctx.concept;
  }
  return KEY_INDEX.concept.get(k) ?? null;
}

/** The concept of an OSM value (`amenity=cafe`, `cuisine=thai`), or null. */
export function conceptOfOsm(category: string | null | undefined): string | null {
  return category ? (OSM_INDEX.get(category) ?? null) : null;
}

/** The language a label is written in, when the dictionary says (null: unknown, or the same in both). */
export function labelLang(label: string): TagLang | null {
  const s = KEY_INDEX.langs.get(labelKey(label));
  return s && s.size === 1 ? [...s][0]! : null;
}

/** What a tag carries for its labels. */
export interface Labelled {
  name: string;
  labels?: Readonly<Record<string, string>> | undefined;
}

/**
 * The concept of a tag: a dictionary one (by its name or any label; `parentConcept` for names that
 * depend on it), else its own key (`key:<labelKey>`), so two tags of one name are one concept.
 */
export function conceptOf(t: Labelled, parentConcept?: string | null): string {
  for (const l of [t.name, ...Object.values(t.labels ?? {})]) {
    const c = conceptOfLabel(l, parentConcept);
    if (c) return c;
  }
  return `key:${labelKey(t.name)}`;
}

/** Every key a tag answers to (its name, its labels and its concept's labels). */
export function tagKeys(t: Labelled): Set<string> {
  const out = new Set<string>();
  for (const l of [t.name, ...Object.values(t.labels ?? {})]) out.add(labelKey(l));
  const c = conceptOfLabel(t.name) ?? Object.values(t.labels ?? {}).map((l) => conceptOfLabel(l)).find(Boolean);
  if (c) out.add(`concept:${c}`);
  return out;
}

/** Whether two tags are the same concept (any label, or the dictionary). */
export function sameConcept(a: Labelled, b: Labelled): boolean {
  const ka = tagKeys(a);
  for (const k of tagKeys(b)) if (ka.has(k)) return true;
  return false;
}

/** The dictionary's label of a concept in a language. */
export function conceptLabel(id: string, lang: string): string | null {
  const c = CONCEPT_BY_ID.get(id);
  if (!c) return null;
  return (lang === 'fr' ? c.fr[0] : lang === 'en' ? c.en[0] : undefined) ?? null;
}

/**
 * A tag's label in a language: its own label in it; else the dictionary's, when its name is in
 * another language; else its name.
 */
export function tagLabel(t: Labelled, lang: string): string {
  const own = t.labels?.[lang];
  if (own) return own;
  const from = t.labels && Object.keys(t.labels).length ? Object.values(t.labels) : [t.name];
  for (const l of from) {
    const written = labelLang(l);
    if (written && written !== lang) {
      const c = conceptOfLabel(l);
      const tr = c ? conceptLabel(c, lang) : null;
      if (tr) return tr;
    }
  }
  return t.name;
}

/**
 * Labels for a new tag named `name` in the app language `lang`: the name in the language it is
 * written in (the dictionary's guess, else the app's), the other languages from the dictionary.
 */
export function autoLabels(name: string, lang: string, parentConcept?: string | null): Record<string, string> {
  const n = name.replace(/\s+/g, ' ').trim();
  if (!n) return {};
  const written = labelLang(n) ?? lang;
  const out: Record<string, string> = { [written]: n };
  const c = conceptOfLabel(n, parentConcept);
  if (c) for (const l of TAG_LANGS) if (!out[l]) out[l] = conceptLabel(c, l)!;
  return out;
}

/**
 * The name to store when the labels change: the name stays the label of the language it was
 * written in; when that label changes, the name follows it (cleared: another label).
 */
export function storedName(t: Labelled | null, labels: Readonly<Record<string, string>>, lang: string): string {
  const clean = Object.fromEntries(Object.entries(labels).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  if (!t) return clean[lang] ?? Object.values(clean)[0] ?? '';
  const writtenIn =
    Object.entries(t.labels ?? {}).find(([, v]) => v === t.name)?.[0] ?? labelLang(t.name) ?? lang;
  if (clean[writtenIn] !== undefined) return clean[writtenIn]!;
  return clean[lang] ?? Object.values(clean)[0] ?? t.name;
}
