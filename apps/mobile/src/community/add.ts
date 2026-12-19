/**
 * Adding a place "In the map …" (spec "Community maps"): what the add screen's form becomes in the
 * community map (pure, unit-tested). My tags go with it by name, colour, icon and parent name (the
 * map's tags are names: each reader maps them to their own tags like a friend's); my comment and
 * rating become my review in the map; status, price, visibility and sharing are mine only and stay
 * out.
 */
import type { NewPlaceInput } from '@triangulair/sync';

import type { Candidate, SaveForm } from '../places/add';
import type { AppTag } from '../places/model';
import { detectLanguageLocally } from '../translation/detect';
import { communityTags } from './fromMine';

/** The OSM place id of a candidate (`osm:node/123`), or null for a point placed by hand. */
export function candidateOsmId(c: Pick<Candidate, 'ref'>): string | null {
  return c.ref ? `osm:${c.ref.type}/${c.ref.id}` : null;
}

export function communityPlaceInput(c: Candidate, form: SaveForm, tags: readonly AppTag[]): NewPlaceInput {
  const osm = candidateOsmId(c);
  const comment = form.comment.trim();
  const lang = comment ? detectLanguageLocally(comment) : null;
  return {
    name: (c.name || form.name).trim(),
    geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
    ...(c.osmCategory && { category: c.osmCategory }),
    ...(osm && { osm }),
    tags: communityTags(form.tagIds, tags),
    ...((comment || form.rating) && { review: { ...(comment && { comment }), ...(lang && { lang }), ...(form.rating && { rating: form.rating }) } }),
  };
}
