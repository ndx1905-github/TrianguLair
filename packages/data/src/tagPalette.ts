/**
 * Tag colours: the default palette, perceptual colour distances, and the logic that gives a tag
 * its default colour (a new tag, the tags of an import, "Suggest colours" in tag management).
 *
 * - The palette: 24 saturated colours spread around the colour wheel, all carrying a WHITE icon
 *   with a dark outline (so neither pastel nor near-black, except the historical `ink`), readable
 *   on the light and the dark map. The 17 historical colours keep their values (tags store a hex).
 * - Distances: CIEDE2000 on CIELAB, mixed with the same distance under simulated deuteranopia and
 *   protanopia (Machado et al. 2009, severity 1), so two colours that only differ by red/green are
 *   not considered far apart.
 * - Families: a tag's name, icon and OSM categories give it a family (food warm, drinks
 *   purple/violet, culture blue, nature green, shopping pink, services grey…) whose hues come first.
 * - Associations: tags that are often on the same places (co-occurrence of my saves) are pushed
 *   apart, more strongly than any family preference: "Restaurant" red and "Bar" violet.
 * - Sub-tags: a shade (lighter or darker, same hue) of their parent's colour, siblings apart.
 * - New tag: the palette colour least used among my tags, preferring its family, far from the
 *   colours of the tags it will be with (its siblings, for a sub-tag).
 *
 * Pure and deterministic (no randomness): the same tags and saves always give the same colours.
 */

/** The palette, in colour-wheel order. Keys are i18n names (`color.<key>`) in the app. */
export const TAG_PALETTE = {
  red: '#EF4444',
  rose: '#BE123C',
  wine: '#881337',
  pink: '#EC4899',
  fuchsia: '#C026D3',
  purple: '#7E22CE',
  violet: '#8B5CF6',
  indigo: '#6366F1',
  navy: '#1E40AF',
  blue: '#3B82F6',
  sky: '#0284C7',
  cyan: '#0891B2',
  turquoise: '#0D9488',
  emerald: '#047857',
  green: '#16A34A',
  lime: '#65A30D',
  olive: '#3F6212',
  yellow: '#FACC15',
  amber: '#D97706',
  orange: '#EA580C',
  earth: '#A16207',
  brown: '#78350F',
  slate: '#475569',
  ink: '#1E293B',
} as const;

export type PaletteKey = keyof typeof TAG_PALETTE;
export const PALETTE_KEYS = Object.keys(TAG_PALETTE) as PaletteKey[];

/**
 * Colours given automatically (without a family asking for them): not `yellow` (a white icon on it
 * is hard to read) nor `ink` (lost on the dark map), nor `slate` (the colour of untagged places).
 */
export const AUTO_PALETTE_KEYS: readonly PaletteKey[] = PALETTE_KEYS.filter((k) => k !== 'yellow' && k !== 'ink' && k !== 'slate');

// ------------------------------------------------------------------ colour maths

type Rgb = [number, number, number];
type Lab = [number, number, number];

const HEX = /^#?([0-9a-f]{6})$/i;

export function isHexColor(s: string | null | undefined): s is string {
  return !!s && HEX.test(s);
}

function hexToRgb(hex: string): Rgb {
  const m = HEX.exec(hex);
  if (!m) return [128, 128, 128];
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: Rgb): string {
  const c = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);

function linearToLab(r: number, g: number, b: number): Lab {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function rgbToLab([r, g, b]: Rgb): Lab {
  return linearToLab(toLinear(r), toLinear(g), toLinear(b));
}

/** CIEDE2000 colour difference (Sharma et al. 2005). About 2: just noticeable; above 20: clearly different. */
export function deltaE2000(l1: Lab, l2: Lab): number {
  const [L1, a1, b1] = l1;
  const [L2, a2, b2] = l2;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cb7 = ((C1 + C2) / 2) ** 7;
  const G = 0.5 * (1 - Math.sqrt(Cb7 / (Cb7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (b: number, a: number) => {
    if (a === 0 && b === 0) return 0;
    const h = Math.atan2(b, a) / rad;
    return h < 0 ? h + 360 : h;
  };
  const h1p = hue(b1, a1p);
  const h2p = hue(b2, a2p);
  const dL = L2 - L1;
  const dC = C2p - C1p;
  let dh = 0;
  if (C1p * C2p !== 0) {
    dh = h2p - h1p;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh * rad) / 2);
  const Lb = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hb = h1p + h2p;
  if (C1p * C2p !== 0) {
    hb = Math.abs(h1p - h2p) > 180 ? (h1p + h2p + 360) / 2 : (h1p + h2p) / 2;
    if (hb >= 360) hb -= 360;
  }
  const T = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos(2 * hb * rad) + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.2 * Math.cos((4 * hb - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hb - 275) / 25) ** 2));
  const Cbp7 = Cbp ** 7;
  const RC = 2 * Math.sqrt(Cbp7 / (Cbp7 + 25 ** 7));
  const SL = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2);
  const SC = 1 + 0.045 * Cbp;
  const SH = 1 + 0.015 * Cbp * T;
  const RT = -Math.sin(2 * dTheta * rad) * RC;
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}

// Machado, Oliveira & Fernandes 2009, severity 1.0, on linear RGB.
const DEUTAN = [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881];
const PROTAN = [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998];

function simulate(m: number[], [r, g, b]: Rgb): Lab {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const c = (v: number) => Math.min(1, Math.max(0, v));
  return linearToLab(c(m[0]! * lr + m[1]! * lg + m[2]! * lb), c(m[3]! * lr + m[4]! * lg + m[5]! * lb), c(m[6]! * lr + m[7]! * lg + m[8]! * lb));
}

interface ColorInfo {
  lab: Lab;
  deutan: Lab;
  protan: Lab;
}
const infoCache = new Map<string, ColorInfo>();
function info(hex: string): ColorInfo {
  const key = hex.toUpperCase();
  let i = infoCache.get(key);
  if (!i) {
    const rgb = hexToRgb(key);
    i = { lab: rgbToLab(rgb), deutan: simulate(DEUTAN, rgb), protan: simulate(PROTAN, rgb) };
    if (infoCache.size > 2000) infoCache.clear();
    infoCache.set(key, i);
  }
  return i;
}

/** CIEDE2000 between two hex colours, for normal colour vision. */
export function colorDeltaE(a: string, b: string): number {
  return deltaE2000(info(a).lab, info(b).lab);
}

/** CIEDE2000 between two hex colours as seen with the most confusing red/green deficiency. */
export function colorDeltaECvd(a: string, b: string): number {
  const x = info(a);
  const y = info(b);
  return Math.min(deltaE2000(x.deutan, y.deutan), deltaE2000(x.protan, y.protan));
}

/**
 * How far apart two tag colours look, for everyone: 60 % normal vision, 40 % red/green
 * deficiency (CIEDE2000 units). This is the distance the assignment maximises.
 */
export function tagColorDistance(a: string, b: string): number {
  return 0.6 * colorDeltaE(a, b) + 0.4 * colorDeltaECvd(a, b);
}

/** The palette key of a colour, when it is one (case-insensitive). */
export function paletteKeyOf(hex: string | null | undefined): PaletteKey | null {
  if (!hex) return null;
  const u = hex.toUpperCase();
  return PALETTE_KEYS.find((k) => TAG_PALETTE[k] === u) ?? null;
}

/** The palette colour a colour is closest to (the one it "uses"), when it is within `max` ΔE. */
export function nearestPaletteKey(hex: string | null | undefined, max = 6): PaletteKey | null {
  if (!isHexColor(hex)) return null;
  let best: PaletteKey | null = null;
  let bestD = max;
  for (const k of PALETTE_KEYS) {
    const d = colorDeltaE(hex, TAG_PALETTE[k]);
    if (d <= bestD) {
      best = k;
      bestD = d;
    }
  }
  return best;
}

// OKLab, for shades: same hue, other lightness (Björn Ottosson 2020).
function linearToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function oklabToLinear(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** Lightness steps (OKLab L) of the shades of a colour, nearest first; each also less saturated. */
const SHADE_STEPS = [-0.1, 0.08, -0.17, 0.14, -0.24, 0.2, -0.05, 0.04];
const SHADE_CHROMA = [1, 0.62];
/** Lightness range of a shade: a white icon stays readable, and it does not vanish on the dark map. */
const SHADE_MIN_L = 0.32;
const SHADE_MAX_L = 0.74;

/** One shade of a colour: same hue, lightness moved by `step` (OKLab), chroma scaled by `chroma` and reduced to stay in sRGB. */
export function shadeOf(hex: string, step: number, chroma = 1): string {
  const [r, g, b] = hexToRgb(hex);
  const [L, A, B] = linearToOklab(toLinear(r), toLinear(g), toLinear(b));
  const L2 = Math.min(SHADE_MAX_L, Math.max(SHADE_MIN_L, L + step));
  for (let k = chroma; k >= 0; k -= 0.05) {
    const lin = oklabToLinear(L2, A * k, B * k);
    if (lin.every((v) => v >= -1e-4 && v <= 1 + 1e-4)) return rgbToHex(lin.map(fromLinear) as Rgb);
  }
  return rgbToHex(oklabToLinear(L2, 0, 0).map(fromLinear) as Rgb);
}

/**
 * The distinct shades offered to the sub-tags of a tag of this colour, nearest first: same hue,
 * lighter or darker, then also less saturated; never the colour itself nor one too close to it.
 */
export function shadesOf(hex: string): string[] {
  const out: string[] = [];
  for (const k of SHADE_CHROMA)
    for (const s of SHADE_STEPS) {
      const c = shadeOf(hex, s, k);
      if (colorDeltaE(c, hex) < 10) continue;
      if (out.some((o) => colorDeltaE(o, c) < 7)) continue;
      out.push(c);
    }
  return out;
}

// ------------------------------------------------------------------ families

export type TagFamily = 'food' | 'sweet' | 'coffee' | 'drink' | 'nightlife' | 'culture' | 'outdoors' | 'nature' | 'sport' | 'wellness' | 'shopping' | 'lodging' | 'transport' | 'services' | 'personal';

/** Each family's hues, best first. */
export const FAMILY_HUES: Readonly<Record<TagFamily, readonly PaletteKey[]>> = {
  food: ['red', 'orange', 'rose', 'amber', 'brown', 'earth'],
  sweet: ['amber', 'pink', 'rose', 'earth', 'orange'],
  coffee: ['orange', 'brown', 'earth', 'amber'],
  drink: ['violet', 'purple', 'wine', 'fuchsia', 'indigo'],
  nightlife: ['indigo', 'purple', 'fuchsia', 'violet'],
  culture: ['blue', 'navy', 'indigo', 'sky'],
  outdoors: ['cyan', 'sky', 'turquoise'],
  nature: ['green', 'emerald', 'olive', 'lime'],
  sport: ['turquoise', 'lime', 'emerald', 'sky'],
  wellness: ['turquoise', 'emerald', 'cyan', 'pink'],
  shopping: ['pink', 'rose', 'fuchsia', 'wine'],
  lodging: ['fuchsia', 'purple', 'navy'],
  transport: ['slate', 'navy', 'sky'],
  services: ['slate', 'earth', 'brown', 'olive'],
  personal: ['rose', 'yellow', 'pink', 'ink'],
};

/** Name keywords (folded, at a word start; English and French) → family. First match wins. */
const NAME_FAMILIES: [RegExp, TagFamily][] = [
  [/\b(cafe|coffee|espresso|tea\b|teas\b|salon de the)/, 'coffee'],
  [/\b(boulang|bakery|patiss|pastry|gateau|cake|dessert|glace|ice ?cream|gelat|sucre|sweet|chocolat|viennois|croissant|crepe)/, 'sweet'],
  [/\b(bar\b|bars\b|pub\b|cocktail|biere|beer|brasserie|brewery|vin\b|vins\b|wine|cave\b|caviste|apero|aperitif|happy hour|whisk)/, 'drink'],
  [/\b(club|boite|nightlife|soiree|party|danse|dance|concert|musique|music|jazz|karaoke|spectacle|show\b|casino)/, 'nightlife'],
  [/\b(spa\b|massage|hammam|sauna|bien.?etre|wellness|yoga|meditat|beaute|beauty|coiff|hair|barber|ongle|nail|esthet)/, 'wellness'],
  [/\b(sport|gym|fitness|escalade|climb|velo|bike|cycl|piscine|swim|ski\b|surf|tennis|golf|foot|running|course a pied)/, 'sport'],
  [/\b(resto|restaurant|manger|eat\b|food|bouffe|cantine|bistro|diner|dinner|dejeuner|lunch|brunch|breakfast|petit dej|pizz|sushi|ramen|burger|kebab|tapas|traiteur|cuisine|japon|japan|chinois|chinese|thai|viet|indien|indian|italien|italian|mexic|libanais|lebanese|crep|steak|grill|poisson|fish|seafood|fruits de mer|vegan|vegetar|veggie|street food|fast ?food)/, 'food'],
  [/\b(expo|musee|museum|galerie|gallery|art\b|arts\b|street art|theatre|theater|opera|cinema|film|movie|livre|librairie|book|biblio|library|chateau|castle|patrimoine|heritage|monument|eglise|church|cathedral|temple|mosquee|synagog|culture|histoire|history)/, 'culture'],
  [/\b(vue|view|rooftop|panorama|belvedere|plage|beach|mer\b|sea\b|lac\b|lake|riviere|river|cascade|waterfall|ile\b|island|phare|lighthouse)/, 'outdoors'],
  [/\b(parc|park|square|jardin|garden|foret|forest|bois\b|wood|nature|rando|hike|hiking|trek|montagne|mountain|camping|bivouac|pique.?nique|picnic|fleur|flower)/, 'nature'],
  [/\b(shop|boutique|magasin|achat|marche|market|halle|vetement|clothes|fringue|mode\b|fashion|friperie|vintage|cadeau|gift|deco\b|design|courses|grocery|epicerie|supermarche|supermarket|fromag|cheese|primeur|concept store)/, 'shopping'],
  [/\b(hotel|hostel|auberge|chambre|bnb|airbnb|dormir|sleep|gite|logement)/, 'lodging'],
  [/\b(gare|train|transport|metro|bus\b|aeroport|airport|avion|parking|voiture|car\b|bateau|boat|ferry|port\b)/, 'transport'],
  [/\b(laverie|laundry|pressing|dry clean|pharmac|medecin|doctor|hopital|hospital|sante|health|banque|bank|poste|post office|garage|reparation|repair|bricol|travail|work|bureau|office|cowork|ecole|school|mairie|service)/, 'services'],
  [/\b(favori|favorite|favourite|love|coup de coeur|adore|top\b|best|meilleur|incontournable|must|maison|home|chez moi|famille|family|amis|friends)/, 'personal'],
];

/** App icon names (apps/mobile src/theme/icons*.ts) → family. */
const ICON_FAMILIES: Readonly<Record<string, TagFamily>> = {
  restaurant: 'food', pizza: 'food', noodles: 'food', burger: 'food', fish: 'food', chili: 'food', carrot: 'food', cheese: 'shopping', steak: 'food', pasta: 'food', rice: 'food', taco: 'food', egg: 'food',
  bakery: 'sweet', croissant: 'sweet', cupcake: 'sweet', iceCream: 'sweet', cake: 'sweet',
  cafe: 'coffee', mug: 'coffee',
  bar: 'drink', beer: 'drink', wine: 'drink', bottleWine: 'drink',
  music: 'nightlife', ticket: 'nightlife', dance: 'nightlife', microphone: 'nightlife', ferrisWheel: 'nightlife',
  theatre: 'culture', cinema: 'culture', museum: 'culture', palette: 'culture', book: 'culture', castle: 'culture', church: 'culture', monument: 'culture', mosque: 'culture', synagogue: 'culture', templeBuddhist: 'culture',
  view: 'outdoors', beach: 'outdoors', island: 'outdoors', lighthouse: 'outdoors', kayak: 'outdoors',
  park: 'nature', pine: 'nature', flower: 'nature', leaf: 'nature', hiking: 'nature', tent: 'nature', mountain: 'nature',
  swim: 'sport', bike: 'sport', dumbbell: 'sport', sport: 'sport', ski: 'sport', activity: 'sport',
  lotus: 'wellness', scissors: 'wellness', lipstick: 'wellness',
  shop: 'shopping', storefront: 'shopping', cart: 'shopping', tshirt: 'shopping', gift: 'shopping', sofa: 'shopping',
  hotel: 'lodging',
  train: 'transport', car: 'transport', parking: 'transport', bus: 'transport', airplane: 'transport', boat: 'transport', gasStation: 'transport',
  briefcase: 'services', laundry: 'services', wrench: 'services', cash: 'services', pharmacy: 'services', hospital: 'services', school: 'services', paw: 'services', kids: 'services',
  home: 'personal', heart: 'personal', star: 'personal', friends: 'personal', camera: 'personal', city: 'personal',
};

/** OSM category (`key=value`) → family. */
function osmFamily(category: string): TagFamily | null {
  const [key = '', value = ''] = category.split('=');
  if (key === 'amenity') {
    if (['restaurant', 'fast_food', 'food_court'].includes(value)) return 'food';
    if (value === 'cafe') return 'coffee';
    if (value === 'ice_cream') return 'sweet';
    if (['bar', 'pub', 'biergarten'].includes(value)) return 'drink';
    if (['nightclub', 'music_venue', 'concert_hall', 'casino'].includes(value)) return 'nightlife';
    if (['theatre', 'cinema', 'library', 'arts_centre', 'place_of_worship'].includes(value)) return 'culture';
    if (['spa', 'public_bath'].includes(value)) return 'wellness';
    if (['parking', 'bus_station', 'ferry_terminal', 'fuel', 'car_rental', 'bicycle_rental'].includes(value)) return 'transport';
    if (value === 'marketplace') return 'shopping';
    return 'services';
  }
  if (key === 'shop') {
    if (['bakery', 'pastry', 'confectionery', 'chocolate', 'ice_cream'].includes(value)) return 'sweet';
    if (['wine', 'alcohol', 'beverages'].includes(value)) return 'drink';
    if (['massage', 'beauty', 'hairdresser', 'cosmetics'].includes(value)) return 'wellness';
    if (['laundry', 'dry_cleaning'].includes(value)) return 'services';
    return 'shopping';
  }
  if (key === 'tourism') {
    if (['museum', 'gallery', 'artwork', 'attraction'].includes(value)) return 'culture';
    if (value === 'viewpoint') return 'outdoors';
    if (['camp_site', 'picnic_site'].includes(value)) return 'nature';
    if (['hotel', 'guest_house', 'hostel', 'motel', 'apartment', 'chalet'].includes(value)) return 'lodging';
  }
  if (key === 'leisure') {
    if (['park', 'garden', 'nature_reserve'].includes(value)) return 'nature';
    if (['spa', 'sauna'].includes(value)) return 'wellness';
    if (['sports_centre', 'fitness_centre', 'swimming_pool', 'pitch', 'stadium', 'golf_course'].includes(value)) return 'sport';
    if (value === 'beach_resort') return 'outdoors';
  }
  if (key === 'natural') return value === 'beach' || value === 'water' ? 'outdoors' : 'nature';
  if (key === 'historic') return 'culture';
  if (key === 'railway' || key === 'aeroway' || key === 'public_transport') return 'transport';
  if (key === 'craft' || key === 'office' || key === 'healthcare') return 'services';
  return null;
}

/** Accent- and case-insensitive text for keyword matching. */
function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .trim();
}

/** A tag's family from its name (first), its icon, then its OSM categories; null when none says. */
export function tagFamily(tag: { name?: string | null; icon?: string | null; osmCategories?: readonly string[] | null }): TagFamily | null {
  const n = tag.name ? fold(tag.name) : '';
  if (n) for (const [re, f] of NAME_FAMILIES) if (re.test(n)) return f;
  if (tag.icon && Object.prototype.hasOwnProperty.call(ICON_FAMILIES, tag.icon)) return ICON_FAMILIES[tag.icon]!;
  for (const c of tag.osmCategories ?? []) {
    const f = osmFamily(c);
    if (f) return f;
  }
  return null;
}

/** The preferred palette colours of a tag: an explicit first choice (keyword), then its family's. */
export function tagColorPrefs(tag: { name?: string | null; icon?: string | null; osmCategories?: readonly string[] | null }, first?: PaletteKey | null): PaletteKey[] {
  const f = tagFamily(tag);
  const out: PaletteKey[] = first ? [first] : [];
  for (const k of f ? FAMILY_HUES[f] : []) if (!out.includes(k)) out.push(k);
  return out;
}

// ------------------------------------------------------------------ co-occurrence

/** How often tags are on the same places. */
export interface CoOccurrence {
  /** Places per tag. */
  count: ReadonlyMap<string, number>;
  /** Places per pair of tags (key: `pairKey`). */
  pairs: ReadonlyMap<string, number>;
}

export const pairKey = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

/**
 * Co-occurrence of tags on my saves: each place's tag list counts once per tag and per pair.
 * `group` maps a tag to the tag it is counted as (e.g. its top-level ancestor), or null to skip it.
 */
export function coOccurrence(placeTagIds: Iterable<readonly string[]>, group: (id: string) => string | null = (id) => id): CoOccurrence {
  const count = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const tags of placeTagIds) {
    const set = [...new Set(tags.map(group).filter((x): x is string => !!x))].sort();
    for (let i = 0; i < set.length; i++) {
      count.set(set[i]!, (count.get(set[i]!) ?? 0) + 1);
      for (let j = i + 1; j < set.length; j++) {
        const k = pairKey(set[i]!, set[j]!);
        pairs.set(k, (pairs.get(k) ?? 0) + 1);
      }
    }
  }
  return { count, pairs };
}

/** 0..1: how often two tags go together (shared places over the smaller tag's places). */
export function association(co: CoOccurrence, a: string, b: string): number {
  const p = co.pairs.get(pairKey(a, b)) ?? 0;
  if (!p) return 0;
  return p / Math.max(1, Math.min(co.count.get(a) ?? 0, co.count.get(b) ?? 0));
}

// ------------------------------------------------------------------ assignment

/** A tag as the colour logic sees it. */
export interface PaletteTag {
  id: string;
  parentId: string | null;
  color: string | null;
  name?: string | null;
  icon?: string | null;
  osmCategories?: readonly string[] | null;
}

/** Two colours closer than this (blended ΔE) start to cost; beyond it they are "far enough". */
const FAR_ENOUGH = 36;
/** Every pair of tags is kept apart a little; associated pairs much more. */
const BASE_WEIGHT = 0.12;
const ASSOC_WEIGHT = 6;
const SAME_COLOR = 1.2;

function closeness(a: string, b: string): number {
  const d = tagColorDistance(a, b);
  return d >= FAR_ENOUGH ? 0 : (1 - d / FAR_ENOUGH) ** 2;
}

/**
 * Cost of a colour for a tag's preferences: 0 for its first preferred colour, a quarter more for each
 * next one; a colour outside them costs more, the further it is from the nearest preferred one (when
 * a family's hues are all taken, a neighbouring hue rather than any).
 */
function prefCost(prefs: readonly string[], color: string): number {
  if (!prefs.length) return 0;
  const i = prefs.findIndex((p) => p.toUpperCase() === color.toUpperCase());
  if (i >= 0) return i * 0.25;
  const near = Math.min(...prefs.map((p) => colorDeltaE(p, color)));
  return 1.1 + 0.6 * Math.min(1, near / 50);
}

interface GroupItem {
  id: string;
  prefs: string[];
}

/**
 * Colours for a set of sibling tags (the top-level tags, or the sub-tags of one tag), from
 * `candidates`, kept apart from each other and from the `fixed` siblings by their association.
 * Greedy (most associated first), then two passes that move each tag to its best colour given the
 * others.
 */
function assignGroup(items: GroupItem[], fixed: { id: string; color: string }[], candidates: string[], co: CoOccurrence): Map<string, string> {
  const out = new Map<string, string>();
  if (!items.length || !candidates.length) return out;
  const weight = (a: string, b: string) => BASE_WEIGHT + ASSOC_WEIGHT * association(co, a, b);
  const strength = (id: string) => [...items, ...fixed].reduce((s, o) => (o.id === id ? s : s + association(co, id, o.id)), 0);
  const order = [...items].sort((a, b) => strength(b.id) - strength(a.id) || (co.count.get(b.id) ?? 0) - (co.count.get(a.id) ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const cost = (it: GroupItem, color: string) => {
    let c = prefCost(it.prefs, color);
    const others: [string, string][] = fixed.map((f) => [f.id, f.color]);
    for (const [id, col] of out) if (id !== it.id) others.push([id, col]);
    for (const [id, col] of others) {
      const w = weight(it.id, id);
      c += w * closeness(color, col);
      if (col.toUpperCase() === color.toUpperCase()) c += SAME_COLOR * (1 + ASSOC_WEIGHT * association(co, it.id, id));
    }
    return c;
  };
  const best = (it: GroupItem) => {
    const pool = [...new Set([...it.prefs, ...candidates].map((c) => c.toUpperCase()))];
    let bc = pool[0]!;
    let bv = Infinity;
    for (const c of pool) {
      const v = cost(it, c);
      if (v < bv - 1e-9) {
        bv = v;
        bc = c;
      }
    }
    return bc;
  };
  for (const it of order) out.set(it.id, best(it));
  for (let pass = 0; pass < 2; pass++) for (const it of order) out.set(it.id, best(it));
  return out;
}

export interface SuggestColorsInput {
  tags: readonly PaletteTag[];
  /** Each of my saves' tag ids (co-occurrence). */
  places?: Iterable<readonly string[]>;
  /** Tags whose colour must not change (the user unticked them): the others avoid their colours. */
  keep?: ReadonlySet<string>;
  /** Preferred colours per tag (best first); default: `tagColorPrefs` of the tag. */
  prefs?: (tag: PaletteTag) => readonly string[];
}

function parentMap(tags: readonly PaletteTag[]) {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const parentOf = (t: PaletteTag) => (t.parentId && byId.has(t.parentId) && t.parentId !== t.id ? t.parentId : null);
  const root = (id: string) => {
    let cur = byId.get(id);
    for (let i = 0; cur && i < 64; i++) {
      const p = parentOf(cur);
      if (!p) return cur.id;
      cur = byId.get(p);
    }
    return cur?.id ?? null;
  };
  return { byId, parentOf, root };
}

/**
 * Default colours for all my tags ("Suggest colours"): top-level tags get palette colours by family,
 * pushed apart by how often they share places; sub-tags get shades of their parent's (new) colour,
 * siblings apart. Tags in `keep` keep theirs. Returns tag id → colour (#RRGGBB) for the others.
 */
export function suggestTagColors(input: SuggestColorsInput): Map<string, string> {
  const { tags } = input;
  const keep = input.keep ?? new Set<string>();
  const prefsOf = input.prefs ?? ((t: PaletteTag) => tagColorPrefs(t).map((k) => TAG_PALETTE[k]));
  const { parentOf, root } = parentMap(tags);
  const placeList = input.places ? [...input.places] : [];
  const out = new Map<string, string>();
  const colorOf = (t: PaletteTag) => out.get(t.id) ?? (isHexColor(t.color) ? t.color.toUpperCase() : null);

  const tops = tags.filter((t) => !parentOf(t));
  const topCo = coOccurrence(placeList, root);
  const auto = AUTO_PALETTE_KEYS.map((k) => TAG_PALETTE[k]);
  const topFixed = tops.filter((t) => keep.has(t.id) && colorOf(t)).map((t) => ({ id: t.id, color: colorOf(t)! }));
  const topFree = tops.filter((t) => !keep.has(t.id)).map((t) => ({ id: t.id, prefs: prefsOf(t).map((c) => c.toUpperCase()) }));
  for (const [id, c] of assignGroup(topFree, topFixed, auto, topCo)) out.set(id, c);

  // Sub-tags, parents first: shades of the parent's colour.
  const children = new Map<string, PaletteTag[]>();
  for (const t of tags) {
    const p = parentOf(t);
    if (p) children.set(p, [...(children.get(p) ?? []), t]);
  }
  const fullCo = coOccurrence(placeList);
  const visit = (parent: PaletteTag, depth: number) => {
    const kids = children.get(parent.id) ?? [];
    const base = colorOf(parent);
    if (kids.length && base && depth < 32) {
      const fixed = kids.filter((k) => keep.has(k.id) && colorOf(k)).map((k) => ({ id: k.id, color: colorOf(k)! }));
      // The parent itself is a fixed neighbour: a shade must not be mistaken for it.
      fixed.push({ id: parent.id, color: base });
      const free = kids.filter((k) => !keep.has(k.id)).map((k) => ({ id: k.id, prefs: [] as string[] }));
      for (const [id, c] of assignGroup(free, fixed, shadesOf(base), fullCo)) out.set(id, c);
    }
    for (const k of kids) visit(k, depth + 1);
  };
  for (const t of tops) visit(t, 0);
  return out;
}

export interface NewTagColorOptions {
  parentId?: string | null;
  name?: string | null;
  icon?: string | null;
  osmCategories?: readonly string[] | null;
  /** Preferred colours, best first (default: from name, icon and OSM categories). */
  prefs?: readonly string[];
  /** Tags the new one will be with on places (when known): it keeps away from their colours. */
  withTagIds?: readonly string[];
}

/**
 * The default colour of a new tag: the palette colour least used among my tags (by top-level tags;
 * a colour counts as used by tags within ΔE 6 of it), preferring the tag's family, and as far as
 * possible from the colours of the tags it will be with. A sub-tag: the least used shade of its
 * parent's colour among its siblings, far from them.
 */
export function pickNewTagColor(existing: readonly PaletteTag[], opts: NewTagColorOptions = {}): string {
  const live = existing.filter((t) => isHexColor(t.color));
  const parent = opts.parentId ? live.find((t) => t.id === opts.parentId) : undefined;
  if (parent) {
    const siblings = live.filter((t) => t.parentId === parent.id);
    const near = [parent.color!, ...siblings.map((s) => s.color!)];
    const shades = shadesOf(parent.color!);
    let best = shades[0] ?? parent.color!.toUpperCase();
    let bv = Infinity;
    shades.forEach((c, i) => {
      const used = siblings.filter((s) => colorDeltaE(s.color!, c) < 4).length;
      const v = used * 10 + near.reduce((s, n) => s + closeness(c, n), 0) + i * 0.01;
      if (v < bv) {
        bv = v;
        best = c;
      }
    });
    return best;
  }
  const prefs = (opts.prefs ?? tagColorPrefs(opts).map((k) => TAG_PALETTE[k])).map((c) => c.toUpperCase());
  const tops = live.filter((t) => !t.parentId || !live.some((p) => p.id === t.parentId));
  const usage = new Map<string, number>();
  for (const t of tops) {
    const k = nearestPaletteKey(t.color);
    if (k) usage.set(TAG_PALETTE[k], (usage.get(TAG_PALETTE[k]) ?? 0) + 1);
    else usage.set(t.color!.toUpperCase(), (usage.get(t.color!.toUpperCase()) ?? 0) + 1);
  }
  const withColors = (opts.withTagIds ?? []).map((id) => live.find((t) => t.id === id)?.color).filter(isHexColor);
  const pool = [...new Set([...prefs, ...AUTO_PALETTE_KEYS.map((k) => TAG_PALETTE[k])])];
  let best = pool[0]!;
  let bv = Infinity;
  pool.forEach((c, i) => {
    const used = usage.get(c) ?? 0;
    const pref = prefs.length ? (prefs.indexOf(c) < 0 ? 0.9 : prefs.indexOf(c) * 0.15) : 0;
    const assoc = withColors.reduce((s, w) => s + 3 * closeness(c, w), 0);
    const crowd = tops.reduce((s, t) => s + 0.05 * closeness(c, t.color!), 0);
    const v = used + pref + assoc + crowd + i * 1e-4;
    if (v < bv) {
      bv = v;
      best = c;
    }
  });
  return best;
}
