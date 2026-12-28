/**
 * "Moved or redrawn on OpenStreetMap": the element my place was linked to was deleted (410 Gone)
 * and the same place (same name, same kind) stands under another element within ~50 m (a node
 * merged into its building, a place redrawn under a new id). The card proposes « Relier au
 * nouveau »: one tap, never done by itself; Undo on the card as after any link made by hand.
 */
import type { DataStore, PlaceRecord } from '@triangulair/data';

import { customNameAfter, linkByHand, nameChoiceOf } from '../osmLink/manual';
import type { LinkCandidate } from '../osmLink/match';
import { remapTargetOf } from './glue';

export interface Relinked {
  from: PlaceRecord;
  /** The place id my save is on now. */
  to: string;
  /** The name shown now. */
  name: string;
}

/**
 * Links my save to the new element (my tags, comment, status, photos and lists stay; my custom
 * name too, when I had one). Null when the place has no such proposal, or is not mine.
 */
export function relinkRemapped(place: PlaceRecord, mutate: <T>(fn: (store: DataStore) => T) => T): Relinked | null {
  const target = remapTargetOf(place);
  if (!target) return null;
  const candidate: LinkCandidate = {
    ref: target.ref,
    name: target.name,
    lat: target.lat,
    lon: target.lon,
    category: target.category,
    similarity: 1,
    distanceM: 0,
  };
  const custom = customNameAfter(nameChoiceOf(place, target.name), true);
  const to = mutate((s) => linkByHand(s, place, candidate, custom));
  return to ? { from: place, to, name: custom ?? target.name } : null;
}
