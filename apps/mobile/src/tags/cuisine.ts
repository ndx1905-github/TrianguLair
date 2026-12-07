/**
 * The cuisine of an eating place as sub-tags (OSM `cuisine=*`, a `;` list such as `italian;pizza`):
 * always under my restaurant tag (the one mapped to `amenity=restaurant`, else the one named
 * "Restaurant"; created when I have none), never under the place's own kind (a café's "Café", a
 * bar's "Bar"); the place gets my restaurant tag too when it lacks it (its main tag stays). Names
 * in my language ("Italian" / "Italienne"), the existing sub-tag reused when I have one by that
 * name (in either language), never twice, and only when I confirm.
 *
 * Cuisine sub-tags an earlier version put under another tag ("Café › Espagnole") can be moved
 * under the restaurant tag in one undoable change (`cuisineCleanup`).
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

/** The OSM category of my restaurant tag. */
export const RESTAURANT_CATEGORY = 'amenity=restaurant';
/** The tag created when I have no restaurant tag (the starter tag's name, color and icon: theme/tags.ts). */
export const NEW_RESTAURANT_TAG = { name: 'Restaurant', osmCategories: [RESTAURANT_CATEGORY, 'amenity=fast_food'] } as const;
/** The id a plan gives the restaurant tag still to create. */
export const NEW_PARENT_ID = '';

/**
 * My restaurant tag, under which every cuisine sub-tag goes: one mapped to `amenity=restaurant`
 * (on this save first, then a top-level one), else one named "Restaurant(s)" / "Resto(s)"; null
 * when I have none.
 */
export function restaurantTag(tags: readonly TagLike[], saveTagIds: readonly string[] = []): TagLike | null {
  const onSave = saveTagIds.map((id) => tags.find((t) => t.id === id)).filter((t): t is TagLike => !!t);
  const mapped = (t: TagLike) => t.osmCategories.includes(RESTAURANT_CATEGORY);
  const named = (t: TagLike) => RESTAURANT_NAMES.has(normalizeText(t.name));
  return (
    onSave.find(mapped) ??
    tags.find((t) => t.parentId === null && mapped(t)) ??
    tags.find(mapped) ??
    onSave.find(named) ??
    tags.find((t) => t.parentId === null && named(t)) ??
    null
  );
}

/**
 * The tag the cuisine sub-tags of a place go under: my restaurant tag, whatever the place's own
 * kind (an eating place only); a tag to create (`id` NEW_PARENT_ID) when I have none; null when
 * the place is not an eating place.
 */
export function cuisineParent(tags: readonly TagLike[], saveTagIds: readonly string[], category: string | null): TagLike | null {
  if (!category || !FOOD_CATEGORIES.has(category)) return null;
  return restaurantTag(tags, saveTagIds) ?? { id: NEW_PARENT_ID, name: NEW_RESTAURANT_TAG.name, parentId: null, osmCategories: [...NEW_RESTAURANT_TAG.osmCategories] };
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
  /** My restaurant tag (`id` NEW_PARENT_ID: to create, on confirming). */
  parent: TagLike;
  /** The place does not have the restaurant tag yet: added too (not as its main tag). */
  addParent?: true;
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
  const children = parent.id === NEW_PARENT_ID ? [] : tags.filter((t) => t.parentId === parent.id);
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
  if (items.length === 0) return null;
  return { parent, items, ...(!input.saveTagIds.includes(parent.id) && { addParent: true as const }) };
}

/** The edits of my data `applyCuisinePlans` needs (a DataStore satisfies it). */
export interface CuisineWriter {
  createTag(input: { name: string; parentId?: string | null; color?: string; icon?: string; osmCategories?: readonly string[] }): string;
  addSaveTag(placeId: string, tagId: string): void;
}

/** The restaurant tag's look when it is created (theme/tags.ts's starter tag). */
export interface NewParentLook {
  color?: string;
  icon?: string;
  /** Its name in my language. */
  name?: string;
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
  /** How the restaurant tag looks when it has to be created. */
  newParent: NewParentLook = {},
): { created: number; places: number } {
  const made = new Map<string, string>();
  const known: PaletteTag[] = myTags ? [...myTags] : [];
  let created = 0;
  let places = 0;
  let createdParent: string | null = null;
  for (const { placeId, plan } of plans) {
    let parentId = plan.parent.id;
    if (parentId === NEW_PARENT_ID) {
      if (!createdParent) {
        createdParent = w.createTag({
          name: newParent.name ?? plan.parent.name,
          parentId: null,
          osmCategories: plan.parent.osmCategories,
          ...(newParent.color && { color: newParent.color }),
          ...(newParent.icon && { icon: newParent.icon }),
        });
        if (newParent.color) known.push({ id: createdParent, parentId: null, color: newParent.color });
        created++;
      }
      parentId = createdParent;
    }
    let any = false;
    for (const item of plan.items) {
      const key = `${parentId}\n${normalizeText(item.name)}`;
      let id = item.tagId ?? made.get(key) ?? null;
      if (!id) {
        const color = myTags ? pickNewTagColor(known, { parentId, name: item.name }) : undefined;
        id = w.createTag({ name: item.name, parentId, ...(color && { color }) });
        if (color) known.push({ id, parentId, color });
        made.set(key, id);
        created++;
      }
      w.addSaveTag(placeId, id);
      any = true;
    }
    // The restaurant tag too, after the place's own tags (its main tag stays).
    if (any && plan.addParent) w.addSaveTag(placeId, parentId);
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

// ------------------------------------------------------------------ cleanup of misplaced sub-tags

/** Cuisine values that also name a kind of place or a drink (a "Bakery" under "Shop" is mine to keep). */
const NOT_ONLY_CUISINE = new Set(['bakery', 'coffee_shop', 'ice_cream', 'bubble_tea', 'breakfast', 'brunch', 'dessert', 'donut', 'crepe', 'pancake', 'bagel', 'sandwich', 'salad']);
/** Every name a cuisine sub-tag may have (both languages), normalized → its value. */
const CUISINE_BY_NAME: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const value of Object.keys(CUISINE_NAMES)) {
    if (NOT_ONLY_CUISINE.has(value)) continue;
    for (const n of namesOf(value)) if (!m.has(n)) m.set(n, value);
  }
  return m;
})();

/** A cuisine sub-tag under another tag than my restaurant one, and where it goes. */
export interface MisplacedCuisine {
  tag: TagLike;
  /** Its parent now ("Café"). */
  from: TagLike;
  /** The restaurant's sub-tag by the same name it merges into (null: it is moved). */
  into: TagLike | null;
}

export interface CuisineCleanupPlan {
  /** My restaurant tag (`id` NEW_PARENT_ID: to create). */
  restaurant: TagLike;
  moves: MisplacedCuisine[];
}

/**
 * The cuisine sub-tags an earlier version put under the place's own kind ("Café › Espagnole"):
 * a sub-tag named as a cuisine (either language) whose parent is not my restaurant tag nor under
 * it. Two of them by one name (under "Café" and under "Bar") become one. Null when none.
 */
export function cuisineCleanup(tags: readonly TagLike[]): CuisineCleanupPlan | null {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const found = restaurantTag(tags);
  const restaurant: TagLike = found ?? { id: NEW_PARENT_ID, name: NEW_RESTAURANT_TAG.name, parentId: null, osmCategories: [...NEW_RESTAURANT_TAG.osmCategories] };
  const under = (t: TagLike): boolean => {
    for (let cur: TagLike | undefined = t, i = 0; cur && i < 50; cur = cur.parentId ? byId.get(cur.parentId) : undefined, i++) if (cur.id === restaurant.id) return true;
    return false;
  };
  const value = (t: TagLike) => CUISINE_BY_NAME.get(normalizeText(t.name));
  const kept = new Map<string, TagLike>();
  for (const t of tags) if (t.parentId === restaurant.id && value(t)) kept.set(value(t)!, t);
  const moves: MisplacedCuisine[] = [];
  for (const t of tags) {
    const v = value(t);
    const from = t.parentId ? byId.get(t.parentId) : undefined;
    if (!v || !from || under(t)) continue;
    const into = kept.get(v) ?? null;
    if (!into) kept.set(v, t);
    moves.push({ tag: t, from, into });
  }
  return moves.length > 0 ? { restaurant, moves } : null;
}

/** A save of mine as the cleanup reads it (and puts back on undo). */
export interface SaveTags {
  placeId: string;
  tagIds: readonly string[];
  mainTagId: string | null;
}

/** The edits the cleanup and its undo need (a DataStore change's transaction satisfies it). */
export interface CleanupWriter extends CuisineWriter {
  updateTag(id: string, patch: { parentId?: string | null }): void;
  deleteTag(id: string): unknown;
  restoreTag(id: string): void;
  setSaveTags(placeId: string, tagIds: readonly string[], mainTagId?: string | null): void;
}

/** What the cleanup did, for its undo. */
export interface CleanupUndo {
  /** The restaurant tag it created (none: it had one). */
  createdParent: string | null;
  /** Sub-tags moved, with their former parent. */
  moved: { id: string; parentId: string }[];
  /** Sub-tags merged into the restaurant's one by that name (to the trash). */
  merged: string[];
  /** The saves it changed, as they were. */
  saves: SaveTags[];
}

/**
 * Moves the misplaced cuisine sub-tags under my restaurant tag (created when I have none),
 * merging each into the restaurant's sub-tag by that name when there is one (its places get that
 * one, the other goes to the trash); the places having one get the restaurant tag too, their
 * main tag kept (the merged one's replacement when it was the main). One change; undoable.
 */
export function applyCuisineCleanup(w: CleanupWriter, plan: CuisineCleanupPlan, saves: readonly SaveTags[], newParent: NewParentLook = {}): CleanupUndo {
  let parentId = plan.restaurant.id;
  let createdParent: string | null = null;
  if (parentId === NEW_PARENT_ID) {
    parentId = createdParent = w.createTag({
      name: newParent.name ?? plan.restaurant.name,
      parentId: null,
      osmCategories: plan.restaurant.osmCategories,
      ...(newParent.color && { color: newParent.color }),
      ...(newParent.icon && { icon: newParent.icon }),
    });
  }
  // Each misplaced tag → the tag it becomes (itself when moved).
  const target = new Map<string, string>();
  for (const m of plan.moves) target.set(m.tag.id, m.into?.id ?? m.tag.id);
  // A tag merged into another one that is itself moved: the final one.
  const final = (id: string) => {
    let cur = id;
    for (let i = 0; i < 10 && target.has(cur) && target.get(cur) !== cur; i++) cur = target.get(cur)!;
    return cur;
  };
  const touched = saves.filter((s) => s.tagIds.some((id) => target.has(id)));
  for (const s of touched) {
    const tagIds: string[] = [];
    for (const id of s.tagIds) {
      const to = target.has(id) ? final(id) : id;
      if (!tagIds.includes(to)) tagIds.push(to);
    }
    if (!tagIds.includes(parentId)) tagIds.push(parentId);
    const main = s.mainTagId && target.has(s.mainTagId) ? final(s.mainTagId) : s.mainTagId;
    w.setSaveTags(s.placeId, tagIds, main);
  }
  const moved: CleanupUndo['moved'] = [];
  const merged: string[] = [];
  for (const m of plan.moves) {
    if (m.into) {
      w.deleteTag(m.tag.id);
      merged.push(m.tag.id);
    } else {
      w.updateTag(m.tag.id, { parentId });
      moved.push({ id: m.tag.id, parentId: m.from.id });
    }
  }
  return { createdParent, moved, merged, saves: touched.map((s) => ({ placeId: s.placeId, tagIds: [...s.tagIds], mainTagId: s.mainTagId })) };
}

/** Undoes `applyCuisineCleanup`: the sub-tags back under their former parents, the saves as they were. */
export function undoCuisineCleanup(w: CleanupWriter, u: CleanupUndo): void {
  for (const id of u.merged) w.restoreTag(id);
  for (const m of u.moved) w.updateTag(m.id, { parentId: m.parentId });
  for (const s of u.saves) w.setSaveTags(s.placeId, s.tagIds, s.mainTagId);
  if (u.createdParent) w.deleteTag(u.createdParent);
}
