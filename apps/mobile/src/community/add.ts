/**
 * Adding a place "In the map …" (spec "Community maps"): what the add screen's form becomes in the
 * community map (pure, unit-tested). My tags go with it by name, colour, icon and parent name (the
 * map's tags are names: each reader maps them to their own tags like a friend's), with the map's
 * categories I picked (as the map shows them); my comment and my ♥ / "not tested yet" (coup de
 * cœur / to test) become my review in the map; a link and the place's status (temporarily closed,
 * closed) go with the place; price, visibility and sharing are mine only and stay out.
 */
import type { CommunityStatus, CommunityTag, NewPlaceInput } from '@triangulair/sync';

import type { Candidate, SaveForm } from '../places/add';
import type { AppTag } from '../places/model';
import { detectLanguageLocally } from '../translation/detect';
import { communityTags, favOfStatus } from './fromMine';

/** The OSM place id of a candidate (`osm:node/123`), or null for a point placed by hand. */
export function candidateOsmId(c: Pick<Candidate, 'ref'>): string | null {
  return c.ref ? `osm:${c.ref.type}/${c.ref.id}` : null;
}

export { favOfStatus };

/** What I add besides my form: the map's categories I picked, a link, the place's status. */
export interface MapExtra {
  tags: readonly CommunityTag[];
  url?: string | null;
  status?: CommunityStatus | null;
}

/** My tags and the map's ones picked, once per name (case-insensitive; the map's looks win). */
export function mergeTags(mine: readonly CommunityTag[], picked: readonly CommunityTag[]): CommunityTag[] {
  const out = new Map<string, CommunityTag>();
  for (const t of [...picked, ...mine]) if (!out.has(t.name.trim().toLowerCase())) out.set(t.name.trim().toLowerCase(), t);
  return [...out.values()];
}

export function communityPlaceInput(c: Candidate, form: SaveForm, tags: readonly AppTag[], extra: MapExtra = { tags: [] }): NewPlaceInput {
  const osm = candidateOsmId(c);
  const comment = form.comment.trim();
  const lang = comment ? detectLanguageLocally(comment) : null;
  const fav = favOfStatus(form.status);
  return {
    name: (c.name || form.name).trim(),
    geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
    ...(c.osmCategory && { category: c.osmCategory }),
    ...(osm && { osm }),
    tags: mergeTags(communityTags(form.tagIds, tags), extra.tags),
    ...(extra.url && { url: extra.url }),
    ...(extra.status && { status: extra.status }),
    ...((comment || fav) && { review: { ...(comment && { comment }), ...(comment && lang && { lang }), ...(fav && { fav }) } }),
  };
}
