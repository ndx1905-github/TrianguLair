/**
 * A place of the base map tapped on the map (a shop, restaurant… drawn from the tiles' `poi` layer,
 * OpenMapTiles schema) becomes an add candidate at once, without the slow Overpass "places around
 * this spot" search: its name, position, OSM category (`key=value`, from the tile's class and
 * subclass) and OSM reference come from the tile feature itself.
 *
 * OSM reference: OpenFreeMap builds its tiles with Planetiler, whose feature ids are the OSM id
 * times 10 plus 1 for a node, 2 for a way, 3 for a relation (0: not from OSM). An id that does not
 * decode leaves the reference empty; the add screen then matches the place by name and position
 * in the background (as it fetches the details of a decoded one: hours, address, website), without
 * blocking the form. Pure, unit-tested.
 */
import { haversineM, isLatinName, needsLatin, placeIdFromOsm } from '@triangulair/data';
import type { OsmRef, OsmType, PlaceInfo } from '@triangulair/osm';

import { annotate, type Candidate, type KnownState } from './add';

export interface BasePoi {
  /** Empty for a place drawn without a name (`unnamed`). */
  name: string;
  /** Drawn without a name (an unnamed `amenity=cafe`…): only the pickers of a link to OSM take it. */
  unnamed?: true;
  lat: number;
  lon: number;
  /** `key=value` (null when the class is not one we can tell). */
  osmCategory: string | null;
  /** From the tile's feature id; null when it does not decode. */
  ref: OsmRef | null;
  /**
   * The tile's other names (`name:latin`, `name_int`, `name:en`, `name:fr`…) when the name is not
   * in the Latin alphabet: its Latin forms (names.ts).
   */
  names?: Record<string, string>;
  /**
   * The tile's names in other languages and its other names, whatever the script (`name:fr`,
   * `name:en`, `name_int`…, as OSM keys: `name:xx`, `int_name`), to match my name against them.
   */
  variants?: Record<string, string>;
}

/** At most this many name variants are kept from a tile feature. */
const MAX_VARIANTS = 16;

/** The tile feature's other names as OSM keys (`name_en` → `name:en`, `name_int` → `int_name`), none when they are all its name. */
export function tileVariants(props: Record<string, unknown>, name: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, v] of Object.entries(props)) {
    if (n >= MAX_VARIANTS) break;
    if (typeof v !== 'string' || !v.trim() || v.trim() === name) continue;
    const key = k === 'name_int' ? 'int_name' : /^name_[a-z]{2,3}$/.test(k) ? `name:${k.slice(5)}` : k;
    if (!/^(int_name|name:latin|name:nonlatin|name:[a-z]{2,3}(?:-[A-Za-z]+)?|alt_name|official_name|old_name|short_name)$/.test(key) || key in out) continue;
    out[key] = v.trim();
    n++;
  }
  return n ? out : undefined;
}

/** At most this many other names are kept from a tile feature. */
const MAX_NAMES = 12;

/** The Latin names of a tile feature whose name is in another script (none otherwise). */
export function tileNames(props: Record<string, unknown>, name: string): Record<string, string> | undefined {
  if (!needsLatin(name)) return undefined;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, v] of Object.entries(props)) {
    if (n >= MAX_NAMES) break;
    if (k === 'name' || !(k === 'int_name' || /^name(?:[:_][A-Za-z0-9_-]+)$/.test(k)) || !isLatinName(typeof v === 'string' ? v : null)) continue;
    out[k] = (v as string).trim();
    n++;
  }
  return n ? out : undefined;
}

const TYPES: Record<number, OsmType> = { 1: 'node', 2: 'way', 3: 'relation' };

/** Planetiler's feature id (`osm id × 10 + 1 node, 2 way, 3 relation`) to an OSM reference. */
export function osmRefFromTileId(id: unknown): OsmRef | null {
  const n = typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 10) return null;
  const type = TYPES[n % 10];
  return type ? { type, id: Math.floor(n / 10) } : null;
}

const AMENITY = new Set([
  'restaurant', 'fast_food', 'cafe', 'bar', 'pub', 'biergarten', 'ice_cream', 'food_court', 'nightclub', 'pharmacy', 'hospital',
  'clinic', 'doctors', 'dentist', 'veterinary', 'cinema', 'theatre', 'library', 'arts_centre', 'bank', 'atm', 'post_office',
  'marketplace', 'place_of_worship', 'school', 'college', 'university', 'kindergarten', 'police', 'fire_station', 'townhall',
  'toilets', 'drinking_water', 'fuel', 'parking', 'bicycle_rental', 'bicycle_parking', 'car_rental', 'community_centre',
  'music_venue', 'concert_hall', 'recycling', 'shelter', 'bus_station', 'ferry_terminal', 'courthouse', 'nursing_home', 'casino',
  'taxi', 'charging_station', 'internet_cafe', 'coworking_space', 'events_venue', 'social_facility', 'fountain', 'post_box',
]);
const TOURISM = new Set([
  'museum', 'gallery', 'attraction', 'viewpoint', 'hotel', 'hostel', 'guest_house', 'motel', 'camp_site', 'caravan_site', 'zoo',
  'theme_park', 'information', 'artwork', 'picnic_site', 'aquarium', 'apartment', 'chalet', 'alpine_hut',
]);
const LEISURE = new Set([
  'park', 'garden', 'playground', 'sports_centre', 'stadium', 'pitch', 'swimming_pool', 'fitness_centre', 'dog_park',
  'nature_reserve', 'marina', 'golf_course', 'water_park', 'ice_rink', 'bowling_alley', 'escape_game', 'amusement_arcade',
]);
const HISTORIC = new Set(['castle', 'monument', 'memorial', 'ruins', 'archaeological_site', 'fort', 'wayside_cross', 'wayside_shrine', 'city_gate']);
const RAILWAY = new Set(['station', 'halt', 'tram_stop', 'subway_entrance']);
/** Classes of the schema whose subclass is a `shop=*` value. */
const SHOP_CLASSES = new Set([
  'shop', 'grocery', 'clothing_store', 'alcohol_shop', 'butcher', 'florist', 'jewelry', 'mobile_phone', 'shoes', 'bakery', 'music',
  'books', 'hairdresser', 'laundry', 'car', 'bicycle', 'gift', 'furniture', 'hardware', 'optician', 'stationery', 'toys', 'pet',
]);

/** The OSM `key=value` of a tile place's class and subclass (null when it cannot be told). */
export function osmCategoryOf(cls: unknown, subclass: unknown): string | null {
  const c = typeof cls === 'string' ? cls : '';
  const v = typeof subclass === 'string' && /^[a-z0-9_;:-]+$/.test(subclass) ? subclass : '';
  if (!v) return null;
  if (c === 'railway' && ['subway', 'light_rail', 'monorail', 'train'].includes(v)) return 'railway=station';
  if (c === 'office') return `office=${v}`;
  if (AMENITY.has(v)) return `amenity=${v}`;
  if (TOURISM.has(v)) return `tourism=${v}`;
  if (LEISURE.has(v)) return `leisure=${v}`;
  if (HISTORIC.has(v)) return `historic=${v}`;
  if (RAILWAY.has(v)) return `railway=${v}`;
  if (SHOP_CLASSES.has(c)) return `shop=${v}`;
  return null;
}

interface FeatureLike {
  id?: unknown;
  properties?: Record<string, unknown> | null;
  geometry?: { type?: string; coordinates?: unknown } | null;
}

/** The amenities layer's kinds (amenitiesOverpass.ts) as OSM categories. */
const AMENITY_KINDS: Record<string, string> = { toilets: 'amenity=toilets', drinking_water: 'amenity=drinking_water' };

/**
 * A tapped feature (a tile's place, or the amenities layer's `{ id: 'node/1', kind }`) to a place;
 * null when it has no point, or no name unless `unnamed` (then its name is empty, `unnamed` set).
 */
export function basePoiFromFeature(f: FeatureLike, opts: { unnamed?: boolean } = {}): BasePoi | null {
  const p = f.properties ?? {};
  const raw = p.name ?? p['name:latin'];
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name && !opts.unnamed) return null;
  const g = f.geometry;
  const c = g?.type === 'Point' && Array.isArray(g.coordinates) ? (g.coordinates as unknown[]) : null;
  const lon = Number(c?.[0]);
  const lat = Number(c?.[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const kind = typeof p.kind === 'string' ? AMENITY_KINDS[p.kind] : undefined;
  const refMatch = typeof p.id === 'string' ? /^(node|way|relation)\/(\d+)$/.exec(p.id) : null;
  const ref: OsmRef | null = refMatch ? { type: refMatch[1] as OsmType, id: Number(refMatch[2]) } : osmRefFromTileId(f.id);
  const osmCategory = kind ?? osmCategoryOf(p.class, p.subclass);
  if (!name) return { name: '', unnamed: true, lat, lon, osmCategory, ref };
  const names = tileNames(p, name);
  const variants = tileVariants(p, name);
  return { name, lat, lon, osmCategory, ref, ...(names ? { names } : {}), ...(variants ? { variants } : {}) };
}

/**
 * The place drawn nearest to a tap among the features under it (all the places layers, within a
 * few pixels): named or not (`unnamed`), whatever the layer; `shown` leaves out those not drawn.
 * The same feature from two layers (a dot and its glyph) counts once.
 */
export function nearestBasePoi<F extends FeatureLike>(
  features: readonly F[],
  distanceOf: (poi: BasePoi) => number | null,
  opts: { unnamed?: boolean; shown?: (f: F) => boolean } = {},
): BasePoi | null {
  let best: BasePoi | null = null;
  let bestD = Infinity;
  for (const f of features) {
    if (opts.shown && !opts.shown(f)) continue;
    const poi = basePoiFromFeature(f, { unnamed: !!opts.unnamed });
    if (!poi) continue;
    const d = distanceOf(poi);
    // A named place wins a tie with an unnamed one at the same spot.
    if (d === null || !(d < bestD || (d === bestD && best?.unnamed && !poi.unnamed))) continue;
    best = poi;
    bestD = d;
  }
  return best;
}

/** The add screen's route parameters for a tapped place. */
export function basePoiParams(poi: BasePoi): Record<string, string> {
  return {
    poi: '1',
    name: poi.name,
    lat: String(poi.lat),
    lon: String(poi.lon),
    ...(poi.osmCategory ? { cat: poi.osmCategory } : {}),
    ...(poi.ref ? { osm: `${poi.ref.type}/${poi.ref.id}` } : {}),
    ...(poi.names ? { names: JSON.stringify(poi.names) } : {}),
    ...(poi.variants ? { variants: JSON.stringify(poi.variants) } : {}),
  };
}

function parseNames(v: string | undefined, max = MAX_NAMES): Record<string, string> | undefined {
  if (!v || v.length > 2000) return undefined;
  try {
    const o = JSON.parse(v) as unknown;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
    const out: Record<string, string> = {};
    for (const [k, x] of Object.entries(o).slice(0, max)) if ((k === 'int_name' || /^(alt|official|old|short)_name$/.test(k) || /^name[:_]/.test(k)) && typeof x === 'string') out[k] = x;
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

/** Back from the route parameters (null unless they describe a tapped place). */
export function basePoiFromParams(p: { poi?: string; name?: string; lat?: string; lon?: string; cat?: string; osm?: string; names?: string; variants?: string }): BasePoi | null {
  if (p.poi !== '1') return null;
  const name = (p.name ?? '').trim();
  const lat = Number(p.lat);
  const lon = Number(p.lon);
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const m = /^(node|way|relation)\/(\d+)$/.exec(p.osm ?? '');
  const id = m ? Number(m[2]) : NaN;
  return {
    name,
    lat,
    lon,
    osmCategory: p.cat && /^[a-z_]+=[a-z0-9_;:-]+$/.test(p.cat) ? p.cat : null,
    ref: m && Number.isSafeInteger(id) && id > 0 ? { type: m[1] as OsmType, id } : null,
    ...(parseNames(p.names) ? { names: parseNames(p.names)! } : {}),
    ...(parseNames(p.variants, MAX_VARIANTS) ? { variants: parseNames(p.variants, MAX_VARIANTS)! } : {}),
  };
}

/** The add candidate of a tapped place (marked if already mine or my friends'). */
export function basePoiCandidate(poi: BasePoi, known: (placeId: string) => KnownState | null = () => null): Candidate {
  const cand: Candidate = {
    key: poi.ref ? `osm:${poi.ref.type}/${poi.ref.id}` : `basemap:${poi.lat},${poi.lon}`,
    source: 'basemap',
    ref: poi.ref,
    placeId: poi.ref ? placeIdFromOsm(poi.ref.type, poi.ref.id) : null,
    name: poi.name,
    category: null,
    osmCategory: poi.osmCategory,
    lat: poi.lat,
    lon: poi.lon,
    distance: null,
    address: null,
    tags: null,
    ...(poi.names ? { names: poi.names } : {}),
    alreadyMine: false,
    friendsCount: 0,
  };
  return annotate([cand], known)[0]!;
}

/** Lower case, no accents, letters and digits only (to compare names). */
export function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Within this of the tile's point (a way's centre may be some way off its label point). */
export const MATCH_RADIUS_M = 80;

/** Is this OSM place the tapped one (same name, close by)? */
export function sameplace(poi: Pick<BasePoi, 'name' | 'lat' | 'lon'>, place: Pick<PlaceInfo, 'name' | 'location'>): boolean {
  if (!place.location || !place.name) return false;
  const a = normalizeName(poi.name);
  const b = normalizeName(place.name);
  if (!a || !b || !(a === b || a.includes(b) || b.includes(a))) return false;
  return haversineM({ lat: poi.lat, lon: poi.lon }, place.location) <= MATCH_RADIUS_M;
}

/** The nearest place of a list that is the tapped one, if any. */
export function matchPlace<T extends Pick<PlaceInfo, 'name' | 'location'>>(poi: Pick<BasePoi, 'name' | 'lat' | 'lon'>, places: readonly T[]): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const p of places) {
    if (!sameplace(poi, p)) continue;
    const d = haversineM({ lat: poi.lat, lon: poi.lon }, p.location!);
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/** The candidate completed with the details fetched in the background (the tapped point is kept). */
export function withDetails(c: Candidate, place: Pick<PlaceInfo, 'ref' | 'category' | 'primaryTag' | 'tags' | 'address'>): Candidate {
  return {
    ...c,
    key: `osm:${place.ref.type}/${place.ref.id}`,
    ref: place.ref,
    placeId: placeIdFromOsm(place.ref.type, place.ref.id),
    category: place.category ?? c.category,
    osmCategory: place.primaryTag ? `${place.primaryTag.key}=${place.primaryTag.value}` : c.osmCategory,
    address: place.address?.formatted ?? c.address,
    tags: place.tags ?? c.tags,
  };
}
