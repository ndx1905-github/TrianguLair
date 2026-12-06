/**
 * The cuisine of a restaurant as sub-tags (OSM `cuisine=*`, a `;` list such as `italian;pizza`):
 * offered under my tag for its kind of place (my "Restaurant" tag, or the tag mapped to its OSM
 * category), with names in my language ("Italian" / "Italienne"), the existing sub-tag reused
 * when I have one by that name (in either language), never twice, and only when I confirm.
 * Pure, unit-tested.
 */
import { normalizeText, pickNewTagColor, type PaletteTag } from '@triangulair/data';

import type { Locale } from '../i18n/core';

/** Common OSM cuisine values and their names as tags ("cuisine" understood: feminine in French). */
export const CUISINE_NAMES: Readonly<Record<string, { en: string; fr: string }>> = {
  african: { en: 'African', fr: 'Africaine' },
  american: { en: 'American', fr: 'Américaine' },
  arab: { en: 'Arab', fr: 'Arabe' },
  argentinian: { en: 'Argentinian', fr: 'Argentine' },
  asian: { en: 'Asian', fr: 'Asiatique' },
  bagel: { en: 'Bagels', fr: 'Bagels' },
  bakery: { en: 'Bakery', fr: 'Boulangerie' },
  barbecue: { en: 'Barbecue', fr: 'Barbecue' },
  bbq: { en: 'Barbecue', fr: 'Barbecue' },
  brazilian: { en: 'Brazilian', fr: 'Brésilienne' },
  breakfast: { en: 'Breakfast', fr: 'Petit-déjeuner' },
  brunch: { en: 'Brunch', fr: 'Brunch' },
  bubble_tea: { en: 'Bubble tea', fr: 'Bubble tea' },
  burger: { en: 'Burger', fr: 'Burger' },
  cambodian: { en: 'Cambodian', fr: 'Cambodgienne' },
  cantonese: { en: 'Cantonese', fr: 'Cantonaise' },
  caribbean: { en: 'Caribbean', fr: 'Caribéenne' },
  chicken: { en: 'Chicken', fr: 'Poulet' },
  chinese: { en: 'Chinese', fr: 'Chinoise' },
  coffee_shop: { en: 'Coffee shop', fr: 'Coffee shop' },
  crepe: { en: 'Crêpes', fr: 'Crêpes' },
  dessert: { en: 'Desserts', fr: 'Desserts' },
  donut: { en: 'Donuts', fr: 'Donuts' },
  dumpling: { en: 'Dumplings', fr: 'Raviolis' },
  ethiopian: { en: 'Ethiopian', fr: 'Éthiopienne' },
  fish: { en: 'Fish', fr: 'Poisson' },
  fish_and_chips: { en: 'Fish and chips', fr: 'Fish and chips' },
  french: { en: 'French', fr: 'Française' },
  friture: { en: 'Fries', fr: 'Friterie' },
  georgian: { en: 'Georgian', fr: 'Géorgienne' },
  german: { en: 'German', fr: 'Allemande' },
  greek: { en: 'Greek', fr: 'Grecque' },
  ice_cream: { en: 'Ice cream', fr: 'Glaces' },
  indian: { en: 'Indian', fr: 'Indienne' },
  indonesian: { en: 'Indonesian', fr: 'Indonésienne' },
  international: { en: 'International', fr: 'Internationale' },
  italian: { en: 'Italian', fr: 'Italienne' },
  italian_pizza: { en: 'Pizza', fr: 'Pizza' },
  japanese: { en: 'Japanese', fr: 'Japonaise' },
  kebab: { en: 'Kebab', fr: 'Kebab' },
  korean: { en: 'Korean', fr: 'Coréenne' },
  lebanese: { en: 'Lebanese', fr: 'Libanaise' },
  mediterranean: { en: 'Mediterranean', fr: 'Méditerranéenne' },
  mexican: { en: 'Mexican', fr: 'Mexicaine' },
  middle_eastern: { en: 'Middle Eastern', fr: 'Orientale' },
  moroccan: { en: 'Moroccan', fr: 'Marocaine' },
  nepalese: { en: 'Nepalese', fr: 'Népalaise' },
  noodle: { en: 'Noodles', fr: 'Nouilles' },
  pakistani: { en: 'Pakistani', fr: 'Pakistanaise' },
  pancake: { en: 'Pancakes', fr: 'Pancakes' },
  pasta: { en: 'Pasta', fr: 'Pâtes' },
  persian: { en: 'Persian', fr: 'Persane' },
  peruvian: { en: 'Peruvian', fr: 'Péruvienne' },
  pizza: { en: 'Pizza', fr: 'Pizza' },
  poke: { en: 'Poke', fr: 'Poké' },
  polish: { en: 'Polish', fr: 'Polonaise' },
  portuguese: { en: 'Portuguese', fr: 'Portugaise' },
  ramen: { en: 'Ramen', fr: 'Ramen' },
  regional: { en: 'Regional', fr: 'Régionale' },
  russian: { en: 'Russian', fr: 'Russe' },
  salad: { en: 'Salads', fr: 'Salades' },
  sandwich: { en: 'Sandwiches', fr: 'Sandwichs' },
  seafood: { en: 'Seafood', fr: 'Fruits de mer' },
  sichuan: { en: 'Sichuan', fr: 'Sichuanaise' },
  spanish: { en: 'Spanish', fr: 'Espagnole' },
  steak_house: { en: 'Steakhouse', fr: 'Grill' },
  sushi: { en: 'Sushi', fr: 'Sushi' },
  syrian: { en: 'Syrian', fr: 'Syrienne' },
  tapas: { en: 'Tapas', fr: 'Tapas' },
  tex_mex: { en: 'Tex-Mex', fr: 'Tex-Mex' },
  thai: { en: 'Thai', fr: 'Thaïe' },
  tibetan: { en: 'Tibetan', fr: 'Tibétaine' },
  turkish: { en: 'Turkish', fr: 'Turque' },
  vegan: { en: 'Vegan', fr: 'Végane' },
  vegetarian: { en: 'Vegetarian', fr: 'Végétarienne' },
  vietnamese: { en: 'Vietnamese', fr: 'Vietnamienne' },
};

/** The values of a `cuisine` tag: lower case, spaces and dashes as `_`, each once, in order. */
export function parseCuisine(value: string | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of (value ?? '').split(';')) {
    const v = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (v && /^[\p{L}\p{N}_]+$/u.test(v) && !out.includes(v)) out.push(v);
  }
  return out;
}

/** A value made readable when the table does not know it: "bubble_tea" → "Bubble tea". */
export function prettifyCuisine(value: string): string {
  const s = value.replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The name of a cuisine sub-tag in my language. */
export function cuisineTagName(value: string, locale: Locale): string {
  return CUISINE_NAMES[value]?.[locale] ?? prettifyCuisine(value);
}

/** Every name a sub-tag of this cuisine may already have (both languages, the raw value). */
function namesOf(value: string): string[] {
  const t = CUISINE_NAMES[value];
  return [...new Set([t?.en, t?.fr, prettifyCuisine(value), value].filter((x): x is string => !!x).map(normalizeText))];
}

export interface TagLike {
  id: string;
  name: string;
  parentId: string | null;
  osmCategories: readonly string[];
}

/** Names that make a tag of mine the "restaurant" one when no tag is mapped to the category. */
const RESTAURANT_NAMES = new Set(['restaurant', 'restaurants', 'resto', 'restos', 'restaurant s']);
const FOOD_CATEGORIES = new Set(['amenity=restaurant', 'amenity=fast_food', 'amenity=cafe', 'amenity=food_court', 'amenity=bar', 'amenity=pub', 'amenity=ice_cream']);

/**
 * The tag the cuisine sub-tags go under, for a place of `category` that has `saveTagIds`: one of
 * its tags mapped to that category, else one of my tags mapped to it, else (an eating place) its
 * tag or one of mine named "Restaurant", else null (nothing offered).
 */
export function cuisineParent(tags: readonly TagLike[], saveTagIds: readonly string[], category: string | null): TagLike | null {
  const onSave = saveTagIds.map((id) => tags.find((t) => t.id === id)).filter((t): t is TagLike => !!t);
  if (category) {
    const mapped = onSave.find((t) => t.osmCategories.includes(category)) ?? tags.find((t) => t.osmCategories.includes(category));
    if (mapped) return mapped;
  }
  if (!category || !FOOD_CATEGORIES.has(category)) return null;
  const named = (t: TagLike) => RESTAURANT_NAMES.has(normalizeText(t.name));
  return onSave.find(named) ?? tags.find((t) => t.parentId === null && named(t)) ?? null;
}

export interface CuisineItem {
  /** The OSM value ("italian"). */
  value: string;
  /** The sub-tag's name ("Italienne"). */
  name: string;
  /** My existing sub-tag by that name under the parent, or null: it will be created. */
  tagId: string | null;
}

export interface CuisinePlan {
  parent: TagLike;
  /** The cuisines this save does not have yet as a sub-tag. */
  items: CuisineItem[];
}

/**
 * What adding the cuisine of a place would do: under which tag, which sub-tags (existing or to
 * create), leaving out those the save already has. Null when there is nothing to add.
 */
export function cuisinePlan(
  input: { cuisine: string | null | undefined; category: string | null; saveTagIds: readonly string[] },
  tags: readonly TagLike[],
  locale: Locale,
): CuisinePlan | null {
  const values = parseCuisine(input.cuisine);
  if (values.length === 0) return null;
  const parent = cuisineParent(tags, input.saveTagIds, input.category);
  if (!parent) return null;
  const children = tags.filter((t) => t.parentId === parent.id);
  const items: CuisineItem[] = [];
  for (const value of values) {
    const names = namesOf(value);
    const existing = children.find((t) => names.includes(normalizeText(t.name)));
    const name = existing?.name ?? cuisineTagName(value, locale);
    // Two values giving one tag ("pizza;italian_pizza"): once.
    if (items.some((i) => (existing && i.tagId === existing.id) || normalizeText(i.name) === normalizeText(name))) continue;
    if (existing && input.saveTagIds.includes(existing.id)) continue;
    items.push({ value, name, tagId: existing?.id ?? null });
  }
  return items.length ? { parent, items } : null;
}

/** The edits of my data `applyCuisinePlans` needs (a DataStore satisfies it). */
export interface CuisineWriter {
  createTag(input: { name: string; parentId: string; color?: string }): string;
  addSaveTag(placeId: string, tagId: string): void;
}

/**
 * Adds the planned sub-tags to each place, creating the missing ones once (a sub-tag created for
 * the first place is reused by the next ones). Call it inside one change of my document.
 * Returns how many sub-tags were created and how many places got one.
 */
export function applyCuisinePlans(
  w: CuisineWriter,
  plans: readonly { placeId: string; plan: CuisinePlan }[],
  /** My tags with their colors: a new sub-tag then gets the least used shade of its parent's color (tagPalette.ts). */
  myTags?: readonly PaletteTag[],
): { created: number; places: number } {
  const made = new Map<string, string>();
  const known: PaletteTag[] = myTags ? [...myTags] : [];
  let created = 0;
  let places = 0;
  for (const { placeId, plan } of plans) {
    let any = false;
    for (const item of plan.items) {
      const key = `${plan.parent.id}\n${normalizeText(item.name)}`;
      let id = item.tagId ?? made.get(key) ?? null;
      if (!id) {
        const color = myTags ? pickNewTagColor(known, { parentId: plan.parent.id, name: item.name }) : undefined;
        id = w.createTag({ name: item.name, parentId: plan.parent.id, ...(color && { color }) });
        if (color) known.push({ id, parentId: plan.parent.id, color });
        made.set(key, id);
        created++;
      }
      w.addSaveTag(placeId, id);
      any = true;
    }
    if (any) places++;
  }
  return { created, places };
}

/** The reads `cuisinePlansFor` needs (a Repository satisfies it). */
export interface CuisineReader {
  getPlace(id: string): { id: string; name: string; myName?: string; osmType: string | null; category: string | null; osmTags: Record<string, string> | null } | null;
  getMySaveForPlace(id: string): { tagIds: string[]; deletedAt: number | null } | null;
}

/** "Add cuisines to N restaurants": the plan of each of these places of mine that has one. */
export function cuisinePlansFor(
  repo: CuisineReader,
  placeIds: readonly string[],
  tags: readonly TagLike[],
  locale: Locale,
): { placeId: string; name: string; plan: CuisinePlan }[] {
  const out: { placeId: string; name: string; plan: CuisinePlan }[] = [];
  for (const id of new Set(placeIds)) {
    const place = repo.getPlace(id);
    const save = repo.getMySaveForPlace(id);
    if (!place?.osmType || !save || save.deletedAt !== null) continue;
    const plan = cuisinePlan({ cuisine: place.osmTags?.cuisine, category: place.category, saveTagIds: save.tagIds }, tags, locale);
    if (plan) out.push({ placeId: id, name: place.myName || place.name, plan });
  }
  return out;
}

/** The cuisine values I ticked, by place id (nothing is ticked at first). */
export type CuisinePicks = ReadonlyMap<string, ReadonlySet<string>>;

/** The plans cut to the ticked values; a place with nothing ticked is left out. */
export function pickedPlans<P extends { placeId: string; plan: CuisinePlan }>(plans: readonly P[], picks: CuisinePicks): P[] {
  const out: P[] = [];
  for (const p of plans) {
    const values = picks.get(p.placeId);
    const items = p.plan.items.filter((i) => values?.has(i.value));
    if (items.length > 0) out.push({ ...p, plan: { ...p.plan, items } });
  }
  return out;
}

/** Ticks or unticks one value of a place. */
export function toggleValue(picks: CuisinePicks, placeId: string, value: string): Map<string, Set<string>> {
  const next = new Map([...picks].map(([k, v]) => [k, new Set(v)]));
  const set = next.get(placeId) ?? new Set<string>();
  if (set.has(value)) set.delete(value);
  else set.add(value);
  if (set.size > 0) next.set(placeId, set);
  else next.delete(placeId);
  return next;
}

/** Ticks every value of a place, or none when all were ticked. */
export function togglePlace(picks: CuisinePicks, plan: { placeId: string; plan: CuisinePlan }): Map<string, Set<string>> {
  const next = new Map([...picks].map(([k, v]) => [k, new Set(v)]));
  const all = plan.plan.items.every((i) => picks.get(plan.placeId)?.has(i.value));
  if (all) next.delete(plan.placeId);
  else next.set(plan.placeId, new Set(plan.plan.items.map((i) => i.value)));
  return next;
}

/** Every value of every place ticked ("Select all"), or none when all were. */
export function toggleAll(picks: CuisinePicks, plans: readonly { placeId: string; plan: CuisinePlan }[]): Map<string, Set<string>> {
  const all = plans.every((p) => p.plan.items.every((i) => picks.get(p.placeId)?.has(i.value)));
  return all ? new Map() : new Map(plans.map((p) => [p.placeId, new Set(p.plan.items.map((i) => i.value))]));
}
