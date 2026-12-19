/**
 * One of my own places (or zones) into a community map (spec "Community maps" > "My places in a
 * map"): what goes there, whether it is already there (the duplicate rule of "Add my review"), and
 * the link kept between my place and its copy ("Also in the map …", "Update in the map", "Remove
 * from the map"). Pure apart from the community service it is given; unit-tested with a fake one.
 *
 * What goes: my name for it, its shape, category and OpenStreetMap link, my tags by name (and
 * colour, icon, parent), and the review chosen in the dialog (prefilled with my comment and rating,
 * editable: my comment in the map may differ). An "Only me" comment, or any comment of a private
 * place, is never prefilled: it goes only when I ask for it. Status, price, sharing, lists and photos
 * stay mine (community maps have no photos yet).
 */
import type { PlaceRecord, Rating, SaveRecord } from '@triangulair/data';
import { findCommunityDuplicate, type CommunityPlace, type CommunityTag, type Communities, type MyPlaceLink, type NewPlaceInput } from '@triangulair/sync';

import type { AppTag } from '../places/model';
import { detectLanguageLocally } from '../translation/detect';

export type MinePlace = {
  place: Pick<PlaceRecord, 'id' | 'name' | 'osmType' | 'osmId' | 'category' | 'kind' | 'geometry' | 'lat' | 'lon'>;
  save: Pick<SaveRecord, 'customName' | 'comment' | 'commentVisibility' | 'sharing' | 'rating' | 'tagIds'>;
};

export interface ReviewChoice {
  comment: string;
  rating: Rating | null;
}

type Svc = Pick<Communities, 'view' | 'addPlace' | 'review' | 'setTag' | 'editPlace' | 'setLink' | 'linksOf' | 'withdraw'>;

/** My tags as a community map takes them (by name; each reader maps them to their own tags). */
export function communityTags(tagIds: readonly string[], tags: readonly AppTag[]): CommunityTag[] {
  const byId = new Map(tags.map((t) => [t.id, t]));
  return tagIds.flatMap((id) => {
    const t = byId.get(id);
    if (!t) return [];
    const parent = t.parentId ? byId.get(t.parentId)?.name : undefined;
    return [{ name: t.name, color: t.color, ...(t.icon !== 'fallback' && { icon: t.icon }), ...(parent && { parent }) }];
  });
}

export const isPrivatePlace = (save: MinePlace['save']): boolean => save.sharing === 'private';
/** My comment is for me only: "Only me", or the whole place is private. */
export const commentOnlyMe = (save: MinePlace['save']): boolean => save.commentVisibility === 'private' || save.sharing === 'private';

/** The dialog's starting review: my comment (unless it is mine only) and my rating. */
export function defaultReview(save: MinePlace['save']): ReviewChoice & { held: string | null } {
  const comment = save.comment.trim();
  const held = commentOnlyMe(save) && comment ? comment : null;
  return { comment: held ? '' : comment, rating: save.rating, held };
}

export function osmOf(place: MinePlace['place']): string | null {
  return place.osmType && place.osmId ? `osm:${place.osmType}/${place.osmId}` : null;
}

function reviewOf(r: ReviewChoice): NewPlaceInput['review'] | undefined {
  const comment = r.comment.trim();
  if (!comment && !r.rating) return undefined;
  const lang = comment ? detectLanguageLocally(comment) : null;
  return { ...(comment && { comment }), ...(lang && { lang }), ...(r.rating && { rating: r.rating }) };
}

export function mineInput(m: MinePlace, tags: readonly AppTag[], review: ReviewChoice): NewPlaceInput {
  const osm = osmOf(m.place);
  const r = reviewOf(review);
  return {
    name: (m.save.customName || m.place.name).trim(),
    geometry: m.place.geometry,
    ...(m.place.category && { category: m.place.category }),
    ...(osm && { osm }),
    kind: m.place.kind === 'zone' ? 'zone' : 'place',
    tags: communityTags(m.save.tagIds, tags),
    ...(r && { review: r }),
  };
}

export type AddPlan = { kind: 'add' } | { kind: 'merge'; place: CommunityPlace };

/** A new place in the map, or my review on the one already there (same OSM object, or within 50 m with a similar name). */
export function planAdd(places: Iterable<CommunityPlace>, m: MinePlace, name: string): AddPlan {
  const d = findCommunityDuplicate(places, { name, lat: m.place.lat, lon: m.place.lon, osm: osmOf(m.place), kind: m.place.kind === 'zone' ? 'zone' : 'place' });
  return d ? { kind: 'merge', place: d.place } : { kind: 'add' };
}

const pushed = (r: ReviewChoice): MyPlaceLink['review'] => {
  const comment = r.comment.trim();
  return { ...(comment && { comment }), ...(r.rating && { rating: r.rating }) };
};

export interface AddResult {
  result: 'added' | 'merged';
  p: string;
  name: string;
}

/** Puts my place in the map (or my review on the place already there) and remembers the link. */
export function addMineToMap(svc: Svc, map: string, m: MinePlace, tags: readonly AppTag[], review: ReviewChoice, now: Date): AddResult {
  const input = mineInput(m, tags, review);
  const places = svc.view(map).places;
  const linked = svc.linksOf(m.place.id).find((l) => l.map === map && places.has(l.p));
  const plan: AddPlan = linked ? { kind: 'merge', place: places.get(linked.p)! } : planAdd(places.values(), m, input.name);
  const at = now.toISOString();
  const names = (input.tags ?? []).map((t) => t.name);
  if (plan.kind === 'add') {
    const p = svc.addPlace(map, input);
    svc.setLink(map, m.place.id, { p, via: 'added', at, tags: names, review: pushed(review) });
    return { result: 'added', p, name: input.name };
  }
  const pl = plan.place;
  if (input.review) svc.review(map, pl.p, input.review);
  const there = new Set(pl.tags.map((t) => t.name));
  for (const t of input.tags ?? []) if (!there.has(t.name)) svc.setTag(map, pl.p, t, true);
  svc.setLink(map, m.place.id, { p: pl.p, via: linked?.via ?? 'review', at, tags: [...new Set([...(linked?.tags ?? []), ...names])], review: input.review ? pushed(review) : (linked?.review ?? {}) });
  return { result: 'merged', p: pl.p, name: pl.name };
}

/**
 * "Update in the map": my latest name, shape, category and OpenStreetMap link (a place I added; a
 * place I only reviewed keeps others' values) and my tags (added, and those I pushed before and no
 * longer have, removed). Never my review: it is independent once in the map ("Replace my review").
 */
export function updateInMap(svc: Svc, link: MyPlaceLink, m: MinePlace, tags: readonly AppTag[], now: Date): void {
  const pl = svc.view(link.map).places.get(link.p);
  if (!pl) return;
  const input = mineInput(m, tags, { comment: '', rating: null });
  if (link.via === 'added') svc.editPlace(link.map, link.p, { name: input.name, geometry: input.geometry, category: input.category ?? null, osm: input.osm ?? null });
  const want = input.tags ?? [];
  const wantNames = new Set(want.map((t) => t.name));
  const there = new Set(pl.tags.map((t) => t.name));
  for (const t of want) if (!there.has(t.name)) svc.setTag(link.map, link.p, t, true);
  for (const name of link.tags) if (!wantNames.has(name) && there.has(name)) svc.setTag(link.map, link.p, { name }, false);
  svc.setLink(link.map, m.place.id, { p: link.p, via: link.via, at: now.toISOString(), tags: [...wantNames], ...(link.review && { review: link.review }) });
}

/** "Replace my review in the map" (after its preview): the review given, no other change. */
export function replaceReview(svc: Svc, link: MyPlaceLink, placeId: string, review: ReviewChoice, now: Date): void {
  svc.review(link.map, link.p, reviewOf(review) ?? {});
  svc.setLink(link.map, placeId, { p: link.p, via: link.via, at: now.toISOString(), tags: link.tags, review: pushed(review) });
}

/** "Remove from the map": my contribution goes (the place too when nobody else touched it); the link goes. */
export function removeFromMap(svc: Svc, link: MyPlaceLink, placeId: string): 'removed' | 'kept' {
  const r = svc.view(link.map).places.has(link.p) ? svc.withdraw(link.map, link.p) : 'removed';
  svc.setLink(link.map, placeId, null);
  return r;
}

export interface BulkOptions {
  /** My comments as they are (never an "Only me" one), or none ("without comments"). */
  withComments: boolean;
  /** Private places too (asked first). */
  includePrivate: boolean;
}

export interface BulkSummary {
  added: string[];
  merged: string[];
  skipped: { name: string; reason: 'private' | 'linked' | 'failed' }[];
}

/** "Add the N places shown to a community map": each one added, merged as my review, or skipped. */
export function bulkAddToMap(svc: Svc, map: string, items: readonly MinePlace[], tags: readonly AppTag[], opts: BulkOptions, now: Date): BulkSummary {
  const out: BulkSummary = { added: [], merged: [], skipped: [] };
  for (const m of items) {
    const name = (m.save.customName || m.place.name).trim();
    if (isPrivatePlace(m.save) && !opts.includePrivate) {
      out.skipped.push({ name, reason: 'private' });
      continue;
    }
    if (svc.linksOf(m.place.id).some((l) => l.map === map)) {
      out.skipped.push({ name, reason: 'linked' });
      continue;
    }
    const comment = opts.withComments && !commentOnlyMe(m.save) ? m.save.comment : '';
    try {
      const r = addMineToMap(svc, map, m, tags, { comment, rating: m.save.rating }, now);
      (r.result === 'added' ? out.added : out.merged).push(name);
    } catch {
      out.skipped.push({ name, reason: 'failed' });
    }
  }
  return out;
}

/** My review in the map differs from the one I pushed last: edited there (never overwritten by an update). */
export function reviewEditedInMap(link: MyPlaceLink, mine: { comment?: string; rating?: Rating } | null): boolean {
  const a = link.review ?? {};
  return (mine?.comment ?? '') !== (a.comment ?? '') || (mine?.rating ?? null) !== (a.rating ?? null);
}
