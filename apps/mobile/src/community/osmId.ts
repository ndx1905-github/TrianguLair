/** An OpenStreetMap link typed by hand in a community place's editor. */
import { parseOsmPlaceId } from '@triangulair/data';

/** `node/123`, `osm:node/123` or an openstreetmap.org address → `osm:node/123`; '' → null; anything else → undefined. */
export function osmIdFrom(text: string): string | null | undefined {
  const s = text.trim();
  if (!s) return null;
  const m = /(node|way|relation)[/ ]?(\d+)/.exec(s);
  const id = m ? `osm:${m[1]}/${m[2]}` : s;
  return parseOsmPlaceId(id) ? id : undefined;
}
