/**
 * Suggested color and icon for a new tag from its name (spec: "sushi" →
 * sushi icon), English and French keywords, and the suggested colors of all
 * my tags ("Suggest colors"). Pure, unit-tested; the user can change both.
 */
import type { AppTag } from '../places/model';
import type { IconName } from '../theme/icons';
import { pickNewTagColor, suggestTagColors, tagColorPrefs, type PaletteTag } from '@triangulair/data';

import { iconForCategory, PALETTE } from '../theme/tags';
import { foldText } from './text';
import { buildTagTree } from './tree';

type PaletteName = keyof typeof PALETTE;

/** Keyword (folded, matched at a word start) → icon and color. First match wins. */
const RULES: [RegExp, IconName, PaletteName][] = [
  [/\b(pizz)/, 'pizza', 'red'],
  [/\b(pasta|pates\b|italien|italian|trattoria)/, 'pasta', 'red'],
  [/\b(taco|tacos|burrito)/, 'taco', 'orange'],
  [/\b(steak|viande|meat|grill|barbecue|bbq|boucher|butcher)/, 'steak', 'brown'],
  [/\b(riz\b|rice|poke|bibimbap|coreen|korean)/, 'rice', 'red'],
  [/\b(sushi|japon|japan|ramen|noodle|nouille|asia|chinois|chinese|thai|viet|pho\b|dim sum)/, 'noodles', 'red'],
  [/\b(burger|hamburger)/, 'burger', 'red'],
  [/\b(poisson|fish|seafood|fruits de mer|huitre|oyster)/, 'fish', 'sky'],
  [/\b(epic|spicy|indien|indian|curry|mexic)/, 'chili', 'orange'],
  [/\b(vegan|vegetar|veggie|bio\b|organic|healthy)/, 'leaf', 'lime'],
  [/\b(legume|vegetable|primeur|greengrocer)/, 'carrot', 'lime'],
  [/\b(fromag|cheese)/, 'cheese', 'yellow'],
  [/\b(brunch|petit dej|breakfast|oeuf|egg)/, 'egg', 'amber'],
  [/\b(croissant|viennois)/, 'croissant', 'amber'],
  [/\b(boulang|bakery|pain\b|bread)/, 'bakery', 'amber'],
  [/\b(gateau|cake|anniversaire|birthday)/, 'cake', 'pink'],
  [/\b(patiss|pastry|dessert|sucre|sweet)/, 'cupcake', 'pink'],
  [/\b(glace|ice ?cream|gelat)/, 'iceCream', 'pink'],
  [/\b(tea\b|teas\b|salon de the)/, 'tea', 'earth'],
  [/\b(cafe|coffee|espresso)/, 'cafe', 'orange'],
  [/\b(biere|beer|pub\b|brasserie|brewery)/, 'beer', 'amber'],
  [/\b(vin\b|vins\b|wine|cave\b|caviste)/, 'wine', 'fuchsia'],
  [/\b(cocktail|bar\b|bars\b|apero|aperitif|happy)/, 'bar', 'violet'],
  [/\b(resto|restaurant|manger|eat\b|food|bouffe|cantine|bistro|diner|dinner|dejeuner|lunch)/, 'restaurant', 'red'],
  [/\b(karaoke|chant|sing)/, 'microphone', 'indigo'],
  [/\b(club|boite|nightclub|danse|dance|soiree|party)/, 'dance', 'purple'],
  [/\b(concert|musique|music|jazz)/, 'music', 'indigo'],
  [/\b(spa\b|massage|hammam|sauna|bien.?etre|wellness|yoga|meditat|zen\b)/, 'lotus', 'turquoise'],
  [/\b(coiff|hair|barber|barbier)/, 'scissors', 'emerald'],
  [/\b(beaute|beauty|maquill|makeup|cosmet|ongle|nail|esthet)/, 'lipstick', 'pink'],
  [/\b(laverie|laundry|pressing|dry clean|lavomatic)/, 'laundry', 'slate'],
  [/\b(pharmac|drugstore)/, 'pharmacy', 'emerald'],
  [/\b(hopital|hospital|medecin|doctor|sante|health|clinique|clinic)/, 'hospital', 'slate'],
  [/\b(fete foraine|manege|attraction|amusement|theme park)/, 'ferrisWheel', 'fuchsia'],
  [/\b(theatre|theater|opera|spectacle|show\b)/, 'theatre', 'fuchsia'],
  [/\b(cinema|film|movie)/, 'cinema', 'slate'],
  [/\b(expo|musee|museum)/, 'museum', 'blue'],
  [/\b(galerie|gallery|art\b|arts\b|street art)/, 'palette', 'violet'],
  [/\b(livre|librairie|book|biblio|library)/, 'book', 'earth'],
  [/\b(chateau|castle)/, 'castle', 'earth'],
  [/\b(patrimoine|heritage|monument|ruine|ruin|histoire|history|antique)/, 'monument', 'navy'],
  [/\b(mosquee|mosque)/, 'mosque', 'navy'],
  [/\b(synagog)/, 'synagogue', 'navy'],
  [/\b(temple|pagode|pagoda|bouddh|buddh)/, 'templeBuddhist', 'navy'],
  [/\b(eglise|church|cathedral|chapel|abbaye|abbey)/, 'church', 'navy'],
  [/\b(phare|lighthouse)/, 'lighthouse', 'sky'],
  [/\b(vue|view|rooftop|panorama|belvedere|toit)/, 'view', 'cyan'],
  [/\b(plage|beach|mer\b|sea\b)/, 'beach', 'sky'],
  [/\b(ile\b|iles\b|island)/, 'island', 'cyan'],
  [/\b(kayak|canoe|paddle|lac\b|lake|riviere|river)/, 'kayak', 'sky'],
  [/\b(montagne|mountain|sommet|summit|col\b|peak)/, 'mountain', 'olive'],
  [/\b(rando|hike|hiking|trek)/, 'hiking', 'green'],
  [/\b(foret|forest|bois\b|wood)/, 'pine', 'green'],
  [/\b(fleur|flower|jardin|garden)/, 'flower', 'green'],
  [/\b(parc|park|square)/, 'park', 'green'],
  [/\b(piscine|swim|baignade)/, 'swim', 'sky'],
  [/\b(camping|bivouac|tent)/, 'tent', 'green'],
  [/\b(velo|bike|cycl)/, 'bike', 'turquoise'],
  [/\b(ski\b|skis\b|snowboard|station de ski)/, 'ski', 'sky'],
  [/\b(gym|fitness|muscu)/, 'dumbbell', 'turquoise'],
  [/\b(sport|foot|stade|stadium|tennis|golf|escalade|climb)/, 'sport', 'turquoise'],
  [/\b(activite|activit(y|ies)|loisir|leisure)/, 'activity', 'turquoise'],
  [/\b(marche|market|halle)/, 'storefront', 'pink'],
  [/\b(vetement|clothes|fringue|mode\b|fashion|friperie|vintage)/, 'tshirt', 'pink'],
  [/\b(meuble|furniture|deco\b|decoration|design|brocante|antiquaire)/, 'sofa', 'rose'],
  [/\b(cadeau|gift)/, 'gift', 'pink'],
  [/\b(courses|grocery|epicerie|supermarche|supermarket)/, 'cart', 'pink'],
  [/\b(shop|boutique|magasin|achat)/, 'shop', 'pink'],
  [/\b(hotel|hostel|auberge|chambre|bnb|airbnb|dormir|sleep)/, 'hotel', 'fuchsia'],
  [/\b(gare|train)/, 'train', 'slate'],
  [/\b(aeroport|airport|avion|plane|vol\b|flight)/, 'airplane', 'navy'],
  [/\b(bus\b|car\b|navette|shuttle)/, 'bus', 'slate'],
  [/\b(parking)/, 'parking', 'slate'],
  [/\b(voiture|auto\b|garage|location de voiture|car rental)/, 'car', 'slate'],
  [/\b(station.?service|essence|gas station|fuel|carburant)/, 'gasStation', 'slate'],
  [/\b(bateau|boat|ferry|port\b|voile|sail|croisiere|cruise)/, 'boat', 'navy'],
  [/\b(transport)/, 'train', 'slate'],
  [/\b(reparation|repair|bricol|diy|quincaill|hardware|atelier)/, 'wrench', 'earth'],
  [/\b(banque|bank|distributeur|atm|change\b)/, 'cash', 'olive'],
  [/\b(veto|veterin|chien|dog|chat\b|cat\b|animal|animaux|pet\b|pets\b)/, 'paw', 'brown'],
  [/\b(enfant|kid|child|bebe|baby|creche|aire de jeu|playground)/, 'kids', 'yellow'],
  [/\b(ecole|school|universit|fac\b|campus|college|lycee)/, 'school', 'navy'],
  [/\b(travail|work|bureau|office|cowork)/, 'briefcase', 'slate'],
  [/\b(maison|home|chez moi)/, 'home', 'ink'],
  [/\b(amis|friends|potes|famille|family)/, 'friends', 'rose'],
  [/\b(ville|city|quartier|neighbo)/, 'city', 'slate'],
  [/\b(photo|insta)/, 'camera', 'ink'],
  [/\b(favori|favorite|favourite|love|coup de coeur|adore)/, 'heart', 'red'],
  [/\b(top|star|best|meilleur|incontournable|must)/, 'star', 'yellow'],
];

export interface TagStyle {
  color: string;
  icon: IconName;
}

/** The keyword rule of a tag name: its icon and preferred colour, or null. */
function ruleOf(name: string): [IconName, PaletteName] | null {
  const n = foldText(name);
  const rule = n ? RULES.find(([re]) => re.test(n)) : undefined;
  return rule ? [rule[1], rule[2]] : null;
}

/** Preferred colours of a tag, best first: its name's keyword colour, then its family's (tagPalette.ts). */
export function colorPrefs(tag: { name: string; icon?: string | null; osmCategories?: readonly string[] }): string[] {
  const rule = ruleOf(tag.name);
  return tagColorPrefs(tag, rule?.[1] ?? null).map((k) => PALETTE[k]);
}

/** The icon a tag would get: its name's keyword icon, else its first OSM category's, else null. */
export function suggestIcon(tag: { name: string; osmCategories?: readonly string[] }): IconName | null {
  const rule = ruleOf(tag.name);
  if (rule) return rule[0];
  for (const c of tag.osmCategories ?? []) {
    const i = iconForCategory(c);
    if (i !== 'fallback') return i;
  }
  return null;
}

type ExistingTag = Pick<AppTag, 'color'> & Partial<Pick<AppTag, 'id' | 'parentId' | 'name' | 'icon' | 'osmCategories'>>;

/**
 * Style of a new tag: icon from the name's keywords (fallback pin otherwise); color the palette color
 * least used among my tags, preferring the name's keyword color and its family's, far from the
 * colors of the tags it goes with (packages/data tagPalette.ts `pickNewTagColor`). A sub-tag gets
 * the least used shade of its parent's color.
 */
export function suggestTagStyle(name: string, existing: readonly ExistingTag[] = [], opts: { parentId?: string | null; withTagIds?: readonly string[] } = {}): TagStyle {
  const rule = ruleOf(name);
  const icon: IconName = rule?.[0] ?? 'fallback';
  const tags: PaletteTag[] = existing.map((t, i) => ({ id: t.id ?? `#${i}`, parentId: t.parentId ?? null, color: t.color }));
  const color = pickNewTagColor(tags, {
    parentId: opts.parentId ?? null,
    prefs: colorPrefs({ name, icon }),
    ...(opts.withTagIds && { withTagIds: opts.withTagIds }),
  });
  return { color, icon };
}

/** One row of "Suggest colors": a tag, its current style and the suggested one. */
export interface StyleSuggestion {
  tag: AppTag;
  depth: number;
  color: string;
  /** A new icon, only for a tag without one (the fallback pin). */
  icon: IconName | null;
  /** The suggested color or icon differs from the current one. */
  changed: boolean;
}

/**
 * "Suggest colors" (tag management): the default color of each of my tags (tagPalette.ts
 * `suggestTagColors`: families, tags often on the same places kept apart, sub-tags in shades of
 * their parent) and an icon for those without one. Tags in `keep` keep their color and are avoided
 * by the others. In tree order.
 */
export function suggestTagStyles(tags: readonly AppTag[], placeTagIds: readonly (readonly string[])[], keep: ReadonlySet<string> = new Set()): StyleSuggestion[] {
  const colors = suggestTagColors({
    tags: tags.map((t) => ({ id: t.id, parentId: t.parentId, color: t.color, name: t.name, icon: t.icon, osmCategories: t.osmCategories })),
    places: placeTagIds,
    keep,
    prefs: (t) => colorPrefs({ name: t.name ?? '', icon: t.icon ?? null, osmCategories: t.osmCategories ?? [] }),
  });
  return buildTagTree(tags).map(({ tag, depth }) => {
    const color = keep.has(tag.id) ? tag.color : (colors.get(tag.id) ?? tag.color);
    const icon = tag.icon === 'fallback' ? suggestIcon(tag) : null;
    return { tag, depth, color, icon, changed: color.toUpperCase() !== tag.color.toUpperCase() || !!icon };
  });
}
