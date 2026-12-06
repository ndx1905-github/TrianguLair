import { TAG_PALETTE } from '@triangulair/data';

import { ICON_PATHS, type IconName } from './icons';

/**
 * Vivid palette from the spec ("Interface" > "Colors and categories"):
 * saturated colors that all carry a WHITE icon with a dark outline. 24 hues
 * around the color wheel; the logic that picks one by default (families,
 * tags often on the same places kept apart, sub-tag shades) is in
 * packages/data src/tagPalette.ts.
 */
export const PALETTE = TAG_PALETTE;

/**
 * Starter tags, created on first launch (src/data/demo.ts `seedStarterTags`); the import's tag
 * matching (packages/import tagMatch.ts) has a synonym group for each.
 * Names are i18n keys (`demoTag.<id>`), resolved in the device language when
 * the tags are created; after that they are the user's own data.
 */
export type TagId =
  | 'restaurant'
  | 'cafe'
  | 'bakery'
  | 'bar'
  | 'park'
  | 'view'
  | 'museum'
  | 'music'
  | 'shop'
  | 'hotel';

export interface TagDef {
  id: TagId;
  /** English label (reference; the seed uses the i18n key `demoTag.<id>`). */
  label: string;
  color: string;
  icon: IconName;
  /** OSM categories (`key=value`) linked to the tag (spec "Through the common category"). */
  osmCategories: string[];
}

export const TAGS: Record<TagId, TagDef> = {
  restaurant: { id: 'restaurant', label: 'Restaurant', color: PALETTE.red, icon: 'restaurant', osmCategories: ['amenity=restaurant', 'amenity=fast_food'] },
  cafe: { id: 'cafe', label: 'Café', color: PALETTE.orange, icon: 'cafe', osmCategories: ['amenity=cafe'] },
  bakery: { id: 'bakery', label: 'Bakery', color: PALETTE.amber, icon: 'bakery', osmCategories: ['shop=bakery', 'shop=pastry'] },
  park: { id: 'park', label: 'Park', color: PALETTE.green, icon: 'park', osmCategories: ['leisure=park', 'leisure=garden'] },
  view: { id: 'view', label: 'Viewpoint', color: PALETTE.cyan, icon: 'view', osmCategories: ['tourism=viewpoint'] },
  museum: { id: 'museum', label: 'Museum', color: PALETTE.blue, icon: 'museum', osmCategories: ['tourism=museum', 'tourism=gallery'] },
  music: { id: 'music', label: 'Music', color: PALETTE.indigo, icon: 'music', osmCategories: ['amenity=music_venue', 'amenity=concert_hall'] },
  bar: { id: 'bar', label: 'Bar', color: PALETTE.violet, icon: 'bar', osmCategories: ['amenity=bar', 'amenity=pub'] },
  shop: { id: 'shop', label: 'Shop', color: PALETTE.pink, icon: 'shop', osmCategories: [] },
  hotel: { id: 'hotel', label: 'Hotel', color: PALETTE.fuchsia, icon: 'hotel', osmCategories: ['tourism=hotel'] },
};

export const TAG_IDS = Object.keys(TAGS) as TagId[];

/** Fallback for places without a (visible) tag. */
export const UNTAGGED_COLOR: string = PALETTE.slate;
/** Pins and clusters outside the active filter. */
export const GREYED_COLOR = '#9CA3AF';

export function tagColor(id: TagId): string {
  return TAGS[id]?.color ?? UNTAGGED_COLOR;
}

export function isIconName(name: string | null | undefined): name is IconName {
  return !!name && Object.prototype.hasOwnProperty.call(ICON_PATHS, name);
}

export function iconPath(name: IconName | string | null | undefined): string {
  return isIconName(name) ? ICON_PATHS[name] : ICON_PATHS.fallback;
}

/**
 * Default icon for an OSM category (`key=value`) when the tag has none
 * (spec "Pins": the tag's icon, failing that the OSM category's).
 */
export function iconForCategory(category: string | null | undefined): IconName {
  if (!category) return 'fallback';
  const [key, value = ''] = category.split('=');
  const v = CATEGORY_ICONS[key ?? '']?.[value];
  if (v) return v;
  if (key === 'shop') return 'shop';
  if (key === 'historic') return 'museum';
  return 'fallback';
}

/** OSM `key` → `value` → icon. */
const CATEGORY_ICONS: Readonly<Record<string, Readonly<Record<string, IconName>>>> = {
  amenity: {
    restaurant: 'restaurant', fast_food: 'restaurant', food_court: 'restaurant',
    cafe: 'cafe', ice_cream: 'iceCream',
    bar: 'bar', pub: 'beer', biergarten: 'beer', nightclub: 'dance',
    music_venue: 'music', concert_hall: 'music', theatre: 'theatre', cinema: 'cinema', arts_centre: 'palette', library: 'book',
    marketplace: 'storefront', spa: 'lotus', public_bath: 'lotus',
    pharmacy: 'pharmacy', hospital: 'hospital', clinic: 'hospital', doctors: 'hospital', veterinary: 'paw',
    school: 'school', university: 'school', college: 'school', kindergarten: 'kids',
    parking: 'parking', fuel: 'gasStation', bus_station: 'bus', ferry_terminal: 'boat', car_rental: 'car', bicycle_rental: 'bike',
    bank: 'cash', atm: 'cash', bureau_de_change: 'cash', coworking_space: 'briefcase',
  },
  shop: {
    bakery: 'bakery', pastry: 'cupcake', confectionery: 'cupcake', chocolate: 'cupcake', ice_cream: 'iceCream',
    wine: 'wine', alcohol: 'wine', beverages: 'bottleWine', coffee: 'cafe', tea: 'tea', cheese: 'cheese', butcher: 'steak', seafood: 'fish', greengrocer: 'carrot',
    supermarket: 'cart', convenience: 'cart', clothes: 'tshirt', boutique: 'tshirt', fashion: 'tshirt', second_hand: 'tshirt', books: 'book', gift: 'gift', furniture: 'sofa', interior_decoration: 'sofa',
    massage: 'lotus', beauty: 'lotus', cosmetics: 'lipstick', perfumery: 'lipstick', hairdresser: 'scissors', barber: 'scissors',
    laundry: 'laundry', dry_cleaning: 'laundry', hardware: 'wrench', doityourself: 'wrench', car_repair: 'wrench', bicycle: 'bike', pet: 'paw', toys: 'kids', chemist: 'pharmacy', sports: 'sport', outdoor: 'hiking',
  },
  tourism: {
    museum: 'museum', gallery: 'palette', artwork: 'palette', viewpoint: 'view', attraction: 'star', theme_park: 'ferrisWheel', zoo: 'paw',
    hotel: 'hotel', guest_house: 'hotel', hostel: 'hotel', motel: 'hotel', apartment: 'hotel', chalet: 'hotel', camp_site: 'tent', caravan_site: 'tent', picnic_site: 'park',
  },
  leisure: {
    park: 'park', garden: 'flower', nature_reserve: 'pine', spa: 'lotus', sauna: 'lotus', beach_resort: 'beach',
    swimming_pool: 'swim', water_park: 'swim', sports_centre: 'sport', pitch: 'sport', stadium: 'sport', fitness_centre: 'dumbbell', golf_course: 'sport',
    dance: 'dance', amusement_arcade: 'ticket', marina: 'boat', playground: 'kids',
  },
  natural: { beach: 'beach', peak: 'mountain', volcano: 'mountain', wood: 'pine', water: 'kayak' },
  historic: { monument: 'monument', memorial: 'monument', castle: 'castle', fort: 'castle', church: 'church', ruins: 'monument' },
  man_made: { lighthouse: 'lighthouse' },
  craft: { winery: 'wine', brewery: 'beer' },
  aeroway: { aerodrome: 'airplane', terminal: 'airplane' },
  railway: { station: 'train', halt: 'train' },
  sport: { skiing: 'ski' },
};
