/**
 * Which of my places an OpenStreetMap object or a What's new entry is about. My save can move to
 * another place id after the entry was written (linked to OpenStreetMap from the review, unlinked,
 * merged into a duplicate), and a place card can be opened on an OSM object I saved under another
 * place id: a card, a search result or a news entry about one of my places opens my place's card,
 * never "Add to my places". Pure apart from the repository given; unit-tested.
 */
import { normalizeText, parseOsmPlaceId, type PlaceRecord, type SaveRecord } from '@triangulair/data';

export interface MyPlaceRepo {
  meId: string;
  getSave(id: string): Pick<SaveRecord, 'ownerId' | 'placeId' | 'deletedAt'> | null;
  getMySaveForPlace(placeId: string): Pick<SaveRecord, 'deletedAt'> | null;
  getPlace(id: string): Pick<PlaceRecord, 'osmType' | 'osmId' | 'name' | 'lat' | 'lon'> | null;
  myPlaceIdForOsm(osmType: string, osmId: number): string | null;
  queryPlaces(q: { source: 'mine'; sort: 'distance'; from: { lat: number; lon: number }; limit: number }): readonly { id: string; name: string; distanceM: number | null }[];
}

/** How far a save may have moved when it was linked to OpenStreetMap (the import's matching radius). */
export const MOVED_SAVE_RADIUS_M = 250;

const live = (repo: MyPlaceRepo, placeId: string) => repo.getMySaveForPlace(placeId)?.deletedAt === null;

/**
 * The id of my place for a save id and/or a place id, null when it is not one of mine: my live save
 * by its id first, then a live save of mine on that place, then my place on the same OpenStreetMap
 * object, then (for an entry written before my save moved) my place of the same name close to it.
 */
export function myPlaceIdFor(repo: MyPlaceRepo, ref: { saveId?: string | null; placeId?: string | null; name?: string | null }): string | null {
  if (ref.saveId) {
    const s = repo.getSave(ref.saveId);
    if (s && s.ownerId === repo.meId && s.deletedAt === null && live(repo, s.placeId)) return s.placeId;
  }
  const id = ref.placeId;
  if (!id) return null;
  if (live(repo, id)) return id;
  const place = repo.getPlace(id);
  const osm = place?.osmType && place.osmId != null ? { osmType: place.osmType, osmId: place.osmId } : parseOsmPlaceId(id);
  const byOsm = osm ? repo.myPlaceIdForOsm(osm.osmType, osm.osmId) : null;
  if (byOsm) return byOsm;
  if (!ref.name || !place) return null;
  const name = normalizeText(ref.name);
  if (!name) return null;
  const near = repo.queryPlaces({ source: 'mine', sort: 'distance', from: { lat: place.lat, lon: place.lon }, limit: 20 });
  const hit = near.find((h) => h.id !== id && h.distanceM !== null && h.distanceM <= MOVED_SAVE_RADIUS_M && normalizeText(h.name) === name && live(repo, h.id));
  return hit?.id ?? null;
}

/** Saved by me (and which of my places it is) or by friends: what search and the add form show. */
export function knownState(
  repo: MyPlaceRepo & { savesForPlace(placeId: string): readonly Pick<SaveRecord, 'ownerId' | 'deletedAt' | 'sharing'>[] },
  placeId: string,
): { mine: boolean; friendsCount: number; myPlaceId?: string } {
  const myId = myPlaceIdFor(repo, { placeId });
  const friendsCount = repo.savesForPlace(placeId).filter((s) => s.ownerId !== repo.meId && s.deletedAt === null && s.sharing !== 'private').length;
  return { mine: myId !== null, friendsCount, ...(myId && { myPlaceId: myId }) };
}
