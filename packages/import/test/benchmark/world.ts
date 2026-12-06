// SPDX-License-Identifier: MPL-2.0
/**
 * An invented benchmark of "my places" (as Mapstr or Pin Drop exports them) and the OpenStreetMap
 * objects they stand for: positions off by up to a few hundred meters, names that differ
 * ("Restaurant X", "Chez X", "X - Restaurant Méditerranéen Montpellier", accents dropped, Polish,
 * Greek and Turkish names, word order, a translated or former name only in `name:fr`, `alt_name`,
 * `old_name` or `brand`), places mapped as ways (their center far from my point), unnamed pins,
 * places not on OpenStreetMap with look-alike neighbours, chain branches. Every name is invented.
 *
 * Deterministic (seeded). `simulatedLookup` answers like Overpass (named POIs whose extent touches
 * a bbox, ways by their center) and like Photon (a text search biased to a point).
 */
import type { BBoxLike, ImportedPlace, MatchOutcome, OsmCandidate, OsmLookup, SearchHit } from '../../src/index.ts';

export function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Lang = 'fr' | 'pl' | 'gr' | 'tr';

interface City {
  name: string;
  lat: number;
  lon: number;
  lang: Lang;
}

const CITIES: City[] = [
  { name: 'Montpellier', lat: 43.6108, lon: 3.8767, lang: 'fr' },
  { name: 'Lyon', lat: 45.764, lon: 4.8357, lang: 'fr' },
  { name: 'Paris', lat: 48.8566, lon: 2.3522, lang: 'fr' },
  { name: 'Kraków', lat: 50.0614, lon: 19.9366, lang: 'pl' },
  { name: 'Gdańsk', lat: 54.352, lon: 18.6466, lang: 'pl' },
  { name: 'Athens', lat: 37.9838, lon: 23.7275, lang: 'gr' },
  { name: 'Istanbul', lat: 41.0082, lon: 28.9784, lang: 'tr' },
];

const SYLLABLES: Record<Lang, string[]> = {
  fr: ['bel', 'mar', 'ti', 'gou', 'lu', 'ro', 'sa', 'vin', 'cé', 'lette', 'ber', 'nard', 'pé', 'ri', 'mon', 'tal', 'dé', 'vo', 'quin', 'fè', 'ran', 'sol'],
  pl: ['zło', 'ta', 'ka', 'czka', 'ły', 'wą', 'żo', 'ró', 'ść', 'bo', 'gu', 'sław', 'pie', 'ro', 'gar', 'nia', 'ma', 'łe', 'szy', 'ję', 'dą', 'ców'],
  gr: ['tha', 'na', 'sis', 'ko', 'ri', 'ki', 'pa', 'po', 'li', 'mi', 'ka', 'ta', 'ro', 'dos', 'la', 'ni', 'ste', 'fa', 'chri', 'so', 'me', 'nos'],
  tr: ['çi', 'ya', 'sof', 'ra', 'sı', 'köf', 'te', 'hü', 'se', 'yin', 'us', 'ğa', 'şe', 'kar', 'de', 'ler', 'ka', 'dı', 'öz', 'ba', 'tan', 'gül'],
};

const CATEGORY_WORD: Record<Lang, { word: string; tag: string }[]> = {
  fr: [
    { word: 'Restaurant', tag: 'amenity=restaurant' },
    { word: 'Café', tag: 'amenity=cafe' },
    { word: 'Bar', tag: 'amenity=bar' },
    { word: 'Brasserie', tag: 'amenity=restaurant' },
    { word: 'Boulangerie', tag: 'shop=bakery' },
  ],
  pl: [
    { word: 'Restauracja', tag: 'amenity=restaurant' },
    { word: 'Kawiarnia', tag: 'amenity=cafe' },
    { word: 'Pierogarnia', tag: 'amenity=restaurant' },
    { word: 'Bar', tag: 'amenity=bar' },
  ],
  gr: [
    { word: 'Ταβέρνα', tag: 'amenity=restaurant' },
    { word: 'Καφέ', tag: 'amenity=cafe' },
    { word: 'Εστιατόριο', tag: 'amenity=restaurant' },
  ],
  tr: [
    { word: 'Lokanta', tag: 'amenity=restaurant' },
    { word: 'Kahve', tag: 'amenity=cafe' },
    { word: 'Meyhane', tag: 'amenity=bar' },
    { word: 'Kebap', tag: 'amenity=fast_food' },
  ],
};

/** Latin → Greek script, longest first (the way a Greek name would be written on OpenStreetMap). */
const TO_GREEK: [string, string][] = [
  ['chri', 'χρη'],
  ['th', 'θ'],
  ['ch', 'χ'],
  ['ps', 'ψ'],
  ['ou', 'ου'],
  ['a', 'α'],
  ['b', 'μπ'],
  ['d', 'δ'],
  ['e', 'ε'],
  ['f', 'φ'],
  ['g', 'γ'],
  ['i', 'ι'],
  ['k', 'κ'],
  ['l', 'λ'],
  ['m', 'μ'],
  ['n', 'ν'],
  ['o', 'ο'],
  ['p', 'π'],
  ['r', 'ρ'],
  ['s', 'σ'],
  ['t', 'τ'],
  ['v', 'β'],
  ['x', 'ξ'],
  ['z', 'ζ'],
];

export function toGreek(latin: string): string {
  let out = '';
  let s = latin.toLowerCase();
  while (s.length > 0) {
    const hit = TO_GREEK.find(([l]) => s.startsWith(l));
    if (hit) {
      out += hit[1];
      s = s.slice(hit[0].length);
    } else {
      out += s[0];
      s = s.slice(1);
    }
  }
  // Final sigma, capitalised words.
  return out
    .replace(/σ(?=\s|$)/g, 'ς')
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** Accents and Polish/Turkish letters dropped, as a hurried typist (or an export) does. */
export function plain(s: string): string {
  return s
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '');
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export interface OsmObject extends OsmCandidate {
  /** Ways and relations: their extent (meters around the center), for the bbox answers. */
  extentM: number;
}

export type CaseKind =
  | 'exact'
  | 'offset 40-150 m'
  | 'offset 150-250 m'
  | 'offset 250-600 m'
  | 'prefix/suffix'
  | 'city/description appended'
  | 'punctuation/case'
  | 'accents dropped'
  | 'greek transliterated'
  | 'turkish/polish plain'
  | 'word order'
  | 'name:fr/en, alt, old, brand'
  | 'way/relation centroid'
  | 'typo'
  | 'combined'
  | 'chain branch'
  | 'chain, my branch missing'
  | 'unnamed pin'
  | 'not on OSM'
  | 'city word only in common'
  | 'city appended, true one there'
  | 'city in the middle'
  | 'district word only in common';

export interface Case {
  kind: CaseKind;
  place: ImportedPlace;
  /** The OSM object it is, or null (an unnamed pin, a place not on OpenStreetMap). */
  truth: string | null;
}

export interface World {
  cases: Case[];
  objects: OsmObject[];
}

const M_LAT = 1 / 111_320;
const mLon = (lat: number) => 1 / (111_320 * Math.cos((lat * Math.PI) / 180));

function offset(lat: number, lon: number, meters: number, r: () => number): { lat: number; lon: number } {
  const a = r() * 2 * Math.PI;
  return { lat: lat + Math.sin(a) * meters * M_LAT, lon: lon + Math.cos(a) * meters * mLon(lat) };
}

export const refKey = (c: { ref: { type: string; id: number } }) => `${c.ref.type}/${c.ref.id}`;

/**
 * Builds the benchmark: `n` cases (about 12% without a true match), with decoys around each. Half
 * the OSM objects carry `addr:city`. Then `localityCases` cases where a place name of the area is
 * the only word my name shares with a neighbour ("Red Heron Lisbon" next to "Lisbon Burger").
 */
export function buildWorld(n = 400, seed = 2026, o: { lookAlikes?: number; localityCases?: number } = {}): World {
  const lookAlikes = o.lookAlikes ?? 0.25;
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const objects: OsmObject[] = [];
  const cases: Case[] = [];
  let nextId = 1;
  const used = new Set<string>();

  const word = (lang: Lang) => {
    for (;;) {
      const n = 2 + Math.floor(r() * 2);
      let w = '';
      for (let i = 0; i < n; i++) w += pick(SYLLABLES[lang]);
      if (!used.has(w) && w.length >= 4) {
        used.add(w);
        return w;
      }
    }
  };
  const core = (lang: Lang, words = 1 + Math.floor(r() * 2)) => Array.from({ length: words }, () => cap(word(lang))).join(' ');

  const add = (o: Omit<OsmObject, 'ref' | 'extentM'> & { type?: 'node' | 'way' | 'relation'; extentM?: number }): OsmObject => {
    const { type = 'node', extentM = 0, ...rest } = o;
    const obj: OsmObject = { ...rest, ref: { type, id: nextId++ }, extentM };
    objects.push(obj);
    return obj;
  };
  const tagsOf = (name: string, category: string, extra: Record<string, string> = {}) => {
    const [k, v] = category.split('=') as [string, string];
    return { name, [k]: v, ...extra };
  };
  /** An OSM object for a place in `city`: its name (script of the language), category, tags. */
  const poiName = (lang: Lang, withWord = r() < 0.4) => {
    const cw = pick(CATEGORY_WORD[lang]);
    const latin = core(lang);
    const local = lang === 'gr' ? toGreek(plain(latin)) : latin;
    const name = withWord ? `${cw.word} ${local}` : local;
    return { name, latin, cw, category: cw.tag };
  };

  /** Look-alike and random neighbours around a point (the true object is never one of them). */
  const decoys = (city: City, lat: number, lon: number, shared?: string) => {
    const k = 3 + Math.floor(r() * 6);
    for (let i = 0; i < k; i++) {
      const at = offset(lat, lon, 15 + r() * 330, r);
      const p = poiName(city.lang);
      let name = p.name;
      // Some share a word with my place (one in four), or its category word ("Café X" next to "Café Y").
      if (shared && i === 0 && r() < lookAlikes) name = `${shared} ${cap(word(city.lang))}`;
      if (i === 1) name = `${p.cw.word} ${core(city.lang, 1)}`;
      add({ name, lat: at.lat, lon: at.lon, category: p.category, tags: tagsOf(name, p.category) });
    }
  };

  const KINDS: { kind: CaseKind; weight: number }[] = [
    { kind: 'exact', weight: 3 },
    { kind: 'offset 40-150 m', weight: 2 },
    { kind: 'offset 150-250 m', weight: 2 },
    { kind: 'offset 250-600 m', weight: 2 },
    { kind: 'prefix/suffix', weight: 3 },
    { kind: 'city/description appended', weight: 2 },
    { kind: 'punctuation/case', weight: 2 },
    { kind: 'accents dropped', weight: 2 },
    { kind: 'greek transliterated', weight: 2 },
    { kind: 'turkish/polish plain', weight: 2 },
    { kind: 'word order', weight: 1 },
    { kind: 'name:fr/en, alt, old, brand', weight: 3 },
    { kind: 'way/relation centroid', weight: 2 },
    { kind: 'typo', weight: 1 },
    { kind: 'combined', weight: 2 },
    { kind: 'chain branch', weight: 1 },
    { kind: 'chain, my branch missing', weight: 1 },
    { kind: 'unnamed pin', weight: 1.5 },
    { kind: 'not on OSM', weight: 2 },
  ];
  const totalW = KINDS.reduce((s, k) => s + k.weight, 0);
  const kindAt = (i: number): CaseKind => {
    // Spread evenly by weight (deterministic, every kind present).
    let x = ((i * 0.6180339887) % 1) * totalW;
    for (const k of KINDS) {
      if (x < k.weight) return k.kind;
      x -= k.weight;
    }
    return 'exact';
  };

  for (let i = 0; i < n; i++) {
    const firstObject = objects.length;
    const kind = kindAt(i);
    const city: City =
      kind === 'greek transliterated'
        ? CITIES.find((c) => c.lang === 'gr')!
        : kind === 'turkish/polish plain'
          ? pick(CITIES.filter((c) => c.lang === 'tr' || c.lang === 'pl'))
          : kind === 'accents dropped' || kind === 'punctuation/case' || kind === 'city/description appended' || kind === 'prefix/suffix'
            ? pick(CITIES.filter((c) => c.lang !== 'gr'))
            : pick(CITIES);
    // Spread over the city (±6 km): places rarely share a neighbourhood.
    const center = offset(city.lat, city.lon, r() * 6000, r);
    const key = `c${i}`;
    let dist = r() * 40;
    let mine: string;
    let truth: OsmObject | null = null;
    const p = poiName(city.lang, kind === 'prefix/suffix' ? r() < 0.5 : undefined);
    const make = (name: string, extra: Record<string, string> = {}, type: 'node' | 'way' | 'relation' = 'node', extentM = 0) =>
      add({ name, lat: center.lat, lon: center.lon, category: p.category, tags: tagsOf(name, p.category, extra), type, extentM });
    const latinName = p.name.startsWith(p.cw.word) && city.lang === 'gr' ? p.latin : p.name;

    switch (kind) {
      case 'exact':
        truth = make(p.name);
        mine = latinName;
        break;
      case 'offset 40-150 m':
        truth = make(p.name);
        mine = latinName;
        dist = 40 + r() * 110;
        break;
      case 'offset 150-250 m':
        truth = make(p.name);
        mine = latinName;
        dist = 150 + r() * 100;
        break;
      case 'offset 250-600 m':
        truth = make(p.name);
        mine = latinName;
        dist = 250 + r() * 350;
        break;
      case 'prefix/suffix': {
        truth = make(p.name);
        const bare = p.name.startsWith(`${p.cw.word} `) ? p.name.slice(p.cw.word.length + 1) : null;
        const prefixes = city.lang === 'fr' ? ['Restaurant', 'Chez', 'Le', 'La', 'Bar', 'Café'] : ['Restaurant', 'The', 'Bar', 'Café'];
        mine = bare && r() < 0.6 ? bare : `${pick(prefixes)} ${p.name}`;
        dist = r() * 120;
        break;
      }
      case 'city/description appended': {
        truth = make(p.name);
        const desc = pick(['Restaurant Méditerranéen', 'Bar à vins', 'Cuisine maison', 'Pizzeria', 'Brunch & Coffee']);
        mine = pick([`${p.name} - ${desc} ${city.name}`, `${p.name} ${city.name}`, `${p.name} (${city.name})`, `${p.name} | ${desc}`]);
        dist = r() * 120;
        break;
      }
      case 'punctuation/case': {
        const a = core(city.lang, 1);
        const b = core(city.lang, 1);
        const form = Math.floor(r() * 4);
        const osm = [`L’${a} de ${b}`, `${a} & ${b}`, `${a}-${b}`, `${a} ${b}`][form]!;
        truth = make(osm);
        mine = [`L'${a} De ${b}`.toUpperCase(), `${a} et ${b}`, `${a} ${b}`, `${a}${b.toLowerCase()}`][form]!;
        dist = r() * 100;
        break;
      }
      case 'accents dropped':
        truth = make(p.name);
        mine = plain(p.name);
        dist = r() * 120;
        break;
      case 'greek transliterated': {
        // OSM: the Greek name; mine: its Latin form, sometimes with the category word in English.
        truth = make(p.name);
        mine = r() < 0.4 ? `Taverna ${p.latin}` : p.latin;
        mine = plain(mine);
        dist = r() * 120;
        break;
      }
      case 'turkish/polish plain':
        truth = make(p.name);
        mine = plain(p.name);
        dist = r() * 150;
        break;
      case 'word order': {
        const a = cap(word(city.lang));
        const b = cap(word(city.lang));
        truth = make(`${a} ${b}`);
        mine = `${b} ${a}`;
        dist = r() * 100;
        break;
      }
      case 'name:fr/en, alt, old, brand': {
        const other = core(city.lang === 'gr' ? 'fr' : city.lang);
        const which = Math.floor(r() * 5);
        const key2 = ['name:fr', 'name:en', 'alt_name', 'old_name', 'brand'][which]!;
        // My name is the translated (or former, or brand) one; OSM's own name is something else.
        const osmName = which === 4 ? `${p.name} ${cap(word(city.lang))}` : p.name;
        truth = make(osmName, { [key2]: other });
        mine = other;
        dist = r() * 120;
        break;
      }
      case 'way/relation centroid': {
        const extent = 80 + r() * 220;
        truth = make(p.name, {}, r() < 0.8 ? 'way' : 'relation', extent);
        mine = latinName;
        // My pin at its entrance: near its edge, far from its center.
        dist = extent * (0.6 + r() * 0.4);
        break;
      }
      case 'typo': {
        truth = make(p.name);
        const s = latinName;
        const at = 2 + Math.floor(r() * Math.max(1, s.length - 3));
        mine = r() < 0.5 ? s.slice(0, at) + s.slice(at + 1) : s.slice(0, at) + s[at + 1] + s[at] + s.slice(at + 2);
        dist = r() * 100;
        break;
      }
      case 'combined': {
        truth = make(p.name);
        mine = `${pick(['Restaurant', 'Chez', 'Café'])} ${plain(latinName)} ${pick([city.name, ''])}`.trim();
        dist = 100 + r() * 300;
        break;
      }
      case 'chain branch': {
        const brand = cap(word('fr'));
        truth = make(`${brand} ${pick(['Coffee', 'Burger', 'Pizza'])}`, { brand });
        // Another branch a few hundred meters away.
        const far = offset(center.lat, center.lon, 220 + r() * 300, r);
        add({ name: truth.name, lat: far.lat, lon: far.lon, category: p.category, tags: tagsOf(truth.name, p.category, { brand }) });
        mine = brand;
        dist = r() * 50;
        break;
      }
      case 'chain, my branch missing': {
        // My branch is not on OpenStreetMap; another one is, a few hundred meters away.
        const brand = cap(word('fr'));
        const far = offset(center.lat, center.lon, 150 + r() * 400, r);
        const nm = `${brand} ${pick(['Coffee', 'Burger', 'Pizza'])}`;
        add({ name: nm, lat: far.lat, lon: far.lon, category: p.category, tags: tagsOf(nm, p.category, { brand }) });
        mine = brand;
        dist = r() * 30;
        break;
      }
      case 'unnamed pin': {
        // Something is there, but my pin has no name to tell which.
        make(p.name);
        mine = pick(['Dropped pin', 'Pin', 'Lieu sans nom', 'Untitled', 'Point 12', '']);
        dist = r() * 30;
        break;
      }
      case 'not on OSM': {
        // A look-alike neighbour (a word and the category in common), but not my place.
        const a = cap(word(city.lang));
        const nb = offset(center.lat, center.lon, 20 + r() * 150, r);
        add({ name: `${p.cw.word} ${a} ${cap(word(city.lang))}`, lat: nb.lat, lon: nb.lon, category: p.category, tags: tagsOf('x', p.category) });
        objects.at(-1)!.tags!.name = objects.at(-1)!.name;
        mine = `${p.cw.word} ${a} ${cap(word(city.lang))}`;
        dist = 0;
        break;
      }
    }
    const at = offset(center.lat, center.lon, dist, r);
    decoys(city, center.lat, center.lon, p.latin.split(' ')[0]);
    // As on OpenStreetMap, many objects tell their city (no draw: the world is the same without it).
    for (const obj of objects.slice(firstObject)) if (obj.ref.id % 2 === 0) obj.tags = { ...obj.tags, 'addr:city': city.name };
    cases.push({ kind, truth: truth ? refKey(truth) : null, place: { key, name: mine!, lat: at.lat, lon: at.lon, tags: [], ids: {} } });
  }

  // A place name of the area as the only word in common: never a match. Half the time the OSM
  // objects tell their locality (`addr:city`, `addr:suburb`), half the time only my address does.
  const LOCALITY_KINDS: CaseKind[] = ['city word only in common', 'city appended, true one there', 'city in the middle', 'district word only in common'];
  const GENERIC = [
    { word: 'Kebab', tag: 'amenity=fast_food' },
    { word: 'Burger', tag: 'amenity=fast_food' },
    { word: 'Pizza', tag: 'amenity=restaurant' },
    { word: 'Bistro', tag: 'amenity=restaurant' },
    { word: 'Grill', tag: 'amenity=restaurant' },
    { word: 'Café', tag: 'amenity=cafe' },
    { word: 'Pub', tag: 'amenity=pub' },
  ];
  for (let j = 0; j < (o.localityCases ?? 0); j++) {
    const kind = LOCALITY_KINDS[j % LOCALITY_KINDS.length]!;
    const city = pick(CITIES.filter((c) => c.lang !== 'gr'));
    const center = offset(city.lat, city.lon, r() * 6000, r);
    const district = kind === 'district word only in common' ? cap(word(city.lang)) : null;
    const locality = district ?? city.name;
    const tagged = j % 2 === 0;
    const where = (extra: Record<string, string> = {}) => (tagged ? { 'addr:city': city.name, ...(district && { 'addr:suburb': district }), ...extra } : extra);
    const g = pick(GENERIC);
    // The neighbour sharing only the place name, within 100 m of my pin.
    const nb = offset(center.lat, center.lon, 10 + r() * 80, r);
    const nbName = r() < 0.5 ? `${locality} ${g.word}` : `${g.word} ${locality}`;
    add({ name: nbName, lat: nb.lat, lon: nb.lon, category: g.tag, tags: tagsOf(nbName, g.tag, where()) });
    const a = cap(word(city.lang));
    const b = cap(word(city.lang));
    let truth: OsmObject | null = null;
    let mine = `${a} ${b} ${locality}`;
    let at = center;
    if (kind === 'city appended, true one there') {
      truth = add({ name: `${a} ${b}`, lat: center.lat, lon: center.lon, category: 'amenity=bar', tags: tagsOf(`${a} ${b}`, 'amenity=bar', where()) });
      mine = `${a} ${b} ${locality}`;
      at = offset(center.lat, center.lon, 20 + r() * 100, r);
    } else if (kind === 'city in the middle') {
      truth = add({ name: `${a} ${b}`, lat: center.lat, lon: center.lon, category: 'amenity=restaurant', tags: tagsOf(`${a} ${b}`, 'amenity=restaurant', where()) });
      mine = `${a} ${locality} ${b}`;
      at = offset(center.lat, center.lon, r() * 80, r);
    } else {
      mine = r() < 0.5 ? `${a} ${locality}` : `${a} ${b} ${locality}`;
    }
    decoys(city, center.lat, center.lon);
    const address = tagged ? undefined : `${1 + Math.floor(r() * 40)} ${cap(word(city.lang))} Street, ${10000 + Math.floor(r() * 9000)} ${district ? `${district}, ` : ''}${city.name}`;
    cases.push({
      kind,
      truth: truth ? refKey(truth) : null,
      place: { key: `l${j}`, name: mine, lat: at.lat, lon: at.lon, tags: [], ids: {}, ...(address && { address }) },
    });
  }
  return { cases, objects };
}

const touches = (b: BBoxLike, o: OsmObject) => {
  const mLa = o.extentM * M_LAT;
  const mLo = o.extentM * mLon(o.lat);
  return o.lat + mLa >= b.south && o.lat - mLa <= b.north && o.lon + mLo >= b.west && o.lon - mLo <= b.east;
};

/** Normalised words, for the simulated Photon (it folds accents; Greek is indexed as written). */
const words = (s: string) =>
  plain(s.toLowerCase())
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3);

export interface SimStats {
  overpassRequests: number;
  overpassBoxes: number;
  overpassKm2: number;
  searches: number;
}

/** Overpass and Photon as seen by the engine, answering from the world. */
export function simulatedLookup(world: World, opts: { latencyMs?: number; searchLatencyMs?: number } = {}): { lookup: OsmLookup; stats: SimStats } {
  const stats: SimStats = { overpassRequests: 0, overpassBoxes: 0, overpassKm2: 0, searches: 0 };
  const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
  const asCandidate = ({ extentM: _e, ...o }: OsmObject): OsmCandidate => o;
  const lookup: OsmLookup = {
    async inBBox(b) {
      return world.objects.filter((o) => touches(b, o)).map(asCandidate);
    },
    async inBBoxes(boxes) {
      stats.overpassRequests++;
      stats.overpassBoxes += boxes.length;
      for (const b of boxes) {
        const mid = ((b.south + b.north) / 2) * (Math.PI / 180);
        stats.overpassKm2 += (b.north - b.south) * 111.32 * (b.east - b.west) * 111.32 * Math.cos(mid);
      }
      if (opts.latencyMs) await sleep(opts.latencyMs);
      return { candidates: world.objects.filter((o) => boxes.some((b) => touches(b, o))).map(asCandidate), truncated: false };
    },
    async search(q, o) {
      stats.searches++;
      if (opts.searchLatencyMs) await sleep(opts.searchLatencyMs);
      const qw = new Set(words(q));
      if (qw.size === 0) return [];
      const near = o.near;
      const scored = world.objects
        .map((obj) => {
          const names = [obj.name, ...Object.entries(obj.tags ?? {}).filter(([k]) => /^(name:|alt_name|old_name|official_name|short_name|brand$)/.test(k)).map(([, v]) => v)];
          const hit = Math.max(...names.map((nm) => words(nm).filter((w) => qw.has(w)).length));
          const d = near ? Math.hypot((obj.lat - near.lat) / M_LAT, (obj.lon - near.lon) / mLon(near.lat)) : 0;
          return { obj, hit, d };
        })
        .filter((x) => x.hit > 0)
        .sort((a, b) => b.hit - a.hit || a.d - b.d)
        .slice(0, 10);
      return scored.map(
        ({ obj }): SearchHit => ({ ref: obj.ref, name: obj.name, lat: obj.lat, lon: obj.lon, category: obj.category, kind: 'poi' }),
      );
    },
  };
  return { lookup, stats };
}

// ------------------------------------------------------------------ scoring

export interface Score {
  n: number;
  positives: number;
  found: number;
  offered: number;
  wrong: number;
}

export function score(cases: readonly Case[], out: Map<string, MatchOutcome>): { all: Score; byKind: Map<CaseKind, Score> } {
  const blank = (): Score => ({ n: 0, positives: 0, found: 0, offered: 0, wrong: 0 });
  const all = blank();
  const byKind = new Map<CaseKind, Score>();
  for (const c of cases) {
    const s = byKind.get(c.kind) ?? byKind.set(c.kind, blank()).get(c.kind)!;
    const o = out.get(c.place.key);
    for (const t of [all, s]) {
      t.n++;
      if (c.truth) t.positives++;
      if (!o) continue;
      if (o.kind === 'matched') {
        if (refKey(o.best) === c.truth) {
          t.found++;
          t.offered++;
        } else t.wrong++;
      } else if (c.truth && o.candidates.some((x) => refKey(x) === c.truth)) {
        t.offered++;
      }
    }
  }
  return { all, byKind };
}

const pct = (a: number, b: number) => (b === 0 ? '  –  ' : `${((100 * a) / b).toFixed(1).padStart(5)} %`);

export function table(r: ReturnType<typeof score>): string {
  const rows = [...r.byKind.entries()].map(
    ([k, s]) => `${k.padEnd(30)} ${String(s.n).padStart(4)}  found ${pct(s.found, s.positives)}  offered ${pct(s.offered, s.positives)}  wrong ${s.wrong}`,
  );
  const a = r.all;
  rows.push(`${'ALL'.padEnd(30)} ${String(a.n).padStart(4)}  found ${pct(a.found, a.positives)}  offered ${pct(a.offered, a.positives)}  wrong ${pct(a.wrong, a.n)}`);
  return rows.join('\n');
}

