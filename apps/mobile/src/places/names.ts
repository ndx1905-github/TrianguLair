/**
 * OpenStreetMap names in the Latin alphabet (Settings › Map, "Show names in the Latin alphabet", on
 * by default): an OSM name written in another script is shown by a Latin name when one is known
 * (`latinName` of the data package: `name:<app language>`, `int_name`, `name:en`, `name:latin`,
 * `name:xx-Latn`, then a Greek or Cyrillic transliteration), the original under it on the card.
 *
 * Display only: the stored name stays the OSM one, and my own names (a name I gave a place, the
 * name of a point I placed myself) are shown as they are. Search finds both forms. Pure; the
 * hooks for the current settings are in useNames.ts.
 */
import { latinName, type ShownName } from '@triangulair/data';

export type { ShownName };

/** How names are shown: the app's language, and whether in the Latin alphabet. */
export interface NameDisplay {
  lang: string;
  latin: boolean;
}

export const LATIN_DISPLAY: NameDisplay = { lang: 'en', latin: true };

export type Tags = Readonly<Record<string, string | undefined | null>> | null | undefined;

/** The name to show for an OSM name and its tags (or the names of a tile feature). */
export function shownOsmName(name: string, tags: Tags, d: NameDisplay): ShownName {
  return latinName(name, tags, d.lang, d.latin);
}

/** A place on this device: my name for it as is, a point of mine as is, an OSM name in Latin. */
export function shownPlaceName(
  p: { name: string; myName?: string | null; osmType?: string | null; osmTags?: Tags },
  d: NameDisplay,
): ShownName {
  if (p.myName) return { name: p.myName, original: null };
  if (!p.osmType) return { name: p.name, original: null };
  return shownOsmName(p.name, p.osmTags, d);
}

/** What a candidate (add screen, search) needs for its name. */
export interface NamedCandidate {
  name: string;
  source: string;
  placeId: string | null;
  tags?: Tags;
  names?: Tags;
}

/**
 * The name to show for a candidate: a point I am placing, as typed; a place on this device, as
 * `shownPlaceName` (my name for it first); an OSM place (the tile's names, then its tags).
 */
export function shownCandidateName(
  c: NamedCandidate,
  d: NameDisplay,
  getPlace?: (id: string) => { name: string; myName?: string | null; osmType?: string | null; osmTags?: Tags } | null,
): ShownName {
  if (c.source === 'manual') return { name: c.name, original: null };
  if (c.source === 'local') {
    const p = c.placeId && getPlace ? getPlace(c.placeId) : null;
    return p ? shownPlaceName(p, d) : { name: c.name, original: null };
  }
  return shownOsmName(c.name, { ...(c.names ?? {}), ...(c.tags ?? {}) }, d);
}

/** One line: "Mirmitzeli (Μιρμιτζέλι)", or the name alone. */
export function withOriginal(s: ShownName): string {
  return s.original ? `${s.name} (${s.original})` : s.name;
}
