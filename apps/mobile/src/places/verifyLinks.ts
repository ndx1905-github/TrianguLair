/**
 * "Check on Google Maps" / "Check on OpenStreetMap" on the card of a place whose existence is in
 * doubt: plain links the user opens to check before answering "I saw it open" or "Still open".
 * No automatic check and no Google API: nothing is sent beyond opening the link. Pure, unit-tested.
 */
import { isPersonalPlace, type PlaceRecord } from '@triangulair/data';

type Linkable = Pick<PlaceRecord, 'name' | 'address' | 'lat' | 'lon'> & Partial<Pick<PlaceRecord, 'osmType' | 'osmId'>>;

const coords = (p: Pick<PlaceRecord, 'lat' | 'lon'>) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lon) ? `${Number(p.lat.toFixed(6))},${Number(p.lon.toFixed(6))}` : '';

/**
 * Google Maps search for the place, always anchored at its saved position (never around where I
 * am: a name alone made Google search near the user): its name (and address when known) searched
 * at `@lat,lon,17z`, which the web and the Google Maps app both follow; a nameless place, its
 * position itself.
 */
export function googleMapsSearchUrl(p: Linkable): string {
  const name = (p.name ?? '').trim();
  const address = (p.address ?? '').trim();
  const at = coords(p);
  const text = [name, address].filter(Boolean).join(', ');
  if (!at) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`;
  if (!name) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(at)}`;
  return `https://www.google.com/maps/search/${encodeURIComponent(text)}/@${at},17z`;
}

/** The OpenStreetMap page of the linked object, or null for a place not on OpenStreetMap. */
export function osmObjectUrl(p: Linkable): string | null {
  if (!p.osmType || p.osmId == null) return null;
  return `https://www.openstreetmap.org/${p.osmType}/${p.osmId}`;
}

/**
 * The discreet "Check on Google Maps" (a small muted link next to "Directions") on every place card
 * (mine, linked to OpenStreetMap or not, a friend's, a community map's, a place of the base map):
 * never for a zone or a personal place ("Personal place": mine, personal.ts `isPersonalPlace`, or,
 * for a friend's place I did not save, one a friend marked personal: their home), nor when the existence section on screen already offers its own Google link (a place whose
 * existence is in doubt): one link, never two. The public pages never show it.
 */
export function discreetGoogleCheck(i: {
  place: Pick<PlaceRecord, 'kind' | 'osmAbsentAt' | 'personal'>;
  existenceLinks: boolean;
  /** A friend's place I did not save, marked personal by a friend (places minor 9). */
  friendPersonal?: boolean;
}): boolean {
  return i.place.kind !== 'zone' && !isPersonalPlace(i.place) && !i.friendPersonal && !i.existenceLinks;
}
