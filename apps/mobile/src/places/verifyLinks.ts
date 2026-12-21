/**
 * "Check on Google Maps" / "Check on OpenStreetMap" on the card of a place whose existence is in
 * doubt: plain links the user opens to check before answering "I saw it open" or "Still open".
 * No automatic check and no Google API: nothing is sent beyond opening the link. Pure, unit-tested.
 */
import type { PlaceRecord } from '@triangulair/data';

type Linkable = Pick<PlaceRecord, 'name' | 'address' | 'lat' | 'lon'> & Partial<Pick<PlaceRecord, 'osmType' | 'osmId'>>;

const coords = (p: Pick<PlaceRecord, 'lat' | 'lon'>) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lon) ? `${Number(p.lat.toFixed(6))},${Number(p.lon.toFixed(6))}` : '';

/** Google Maps search for the place: its name and address, or its name and position (lat,lon). */
export function googleMapsSearchUrl(p: Linkable): string {
  const name = (p.name ?? '').trim();
  const address = (p.address ?? '').trim();
  const query = [name, address || coords(p)].filter(Boolean).join(address ? ', ' : ' ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/** The OpenStreetMap page of the linked object, or null for a place not on OpenStreetMap. */
export function osmObjectUrl(p: Linkable): string | null {
  if (!p.osmType || p.osmId == null) return null;
  return `https://www.openstreetmap.org/${p.osmType}/${p.osmId}`;
}
