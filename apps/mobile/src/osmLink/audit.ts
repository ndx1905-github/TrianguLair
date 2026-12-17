/**
 * "Check my OpenStreetMap links": every place of mine linked to an OpenStreetMap place, checked
 * again with the matching's rules of today (`checkLink`: a place name of the area or a generic word
 * in common is no evidence, the distinctive words in common must cover most of the name, the
 * distance must suit the category). Suspicious links first, each with my name → the OSM name, the
 * distance and the reason, to unlink (match.ts `unlinkPlaces`) or keep.
 *
 * My name before the link: what this device remembers of the links made here (review.ts `links`:
 * bulk tool, review, card, import from this version on); else my own name for the place (a custom
 * name, or the import's name, which stays the place's name); else it cannot be told (the link only
 * has the OSM name now): such links are listed apart, "cannot be checked". Pure, unit-tested.
 */
import type { PlaceRecord } from '@triangulair/data';
import { checkLink, type ImportedPlace, type LinkConcern, type OsmCandidate } from '@triangulair/import';

import type { LinkRecord, ReviewState } from './review';

export interface AuditRow {
  /** The OSM place my save is on. */
  placeId: string;
  /** My name for the place before the link (null: not known). */
  mine: string | null;
  osmName: string;
  /** Meters between my former position and the OSM place (null: my position is not known). */
  distanceM: number | null;
  /** Unknown: my name before the link is not known, nothing to compare. */
  verdict: 'suspicious' | 'ok' | 'unknown';
  concerns: LinkConcern[];
  shared: string[];
  /** Linked automatically (a confident match linked in bulk, or by the import); null: not known. */
  auto: boolean | null;
  /** I checked this link and kept it. */
  kept: boolean;
  /** My place before the link, as this device remembers it (for the unlink). */
  before?: LinkRecord['from'];
}

const VERDICT_RANK = { suspicious: 0, unknown: 1, ok: 2 } as const;

/** My places linked to OpenStreetMap (points I save, not in the trash). */
export function linkedPlaces(repo: {
  queryPlaces(q: { source: 'mine' }): { id: string }[];
  getPlace(id: string): PlaceRecord | null;
  getMySaveForPlace(id: string): { deletedAt: number | null } | null;
}): PlaceRecord[] {
  const out: PlaceRecord[] = [];
  for (const { id } of repo.queryPlaces({ source: 'mine' })) {
    const s = repo.getMySaveForPlace(id);
    const p = s && s.deletedAt === null ? repo.getPlace(id) : null;
    if (p && p.osmType && p.kind === 'place') out.push(p);
  }
  return out;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** One link checked. */
export function auditLink(p: PlaceRecord, s: Pick<ReviewState, 'links' | 'linksKept'>): AuditRow {
  const rec = s.links[p.id];
  const osmName = p.osmTags?.name ?? rec?.osmName ?? p.name;
  // My name: remembered here; or my own name for it (a custom name, or the import's, kept as the place's name).
  const mine = rec?.from.name ?? (p.myName && !same(p.myName, osmName) ? p.myName : !same(p.name, osmName) ? p.name : null);
  // Linked by hand: I chose it, it is never listed as suspicious.
  const kept = s.linksKept.includes(p.id) || rec?.manual === true;
  const auto = rec ? rec.auto : null;
  const base = { placeId: p.id, mine, osmName, kept, auto, ...(rec && { before: rec.from }) };
  if (mine === null) return { ...base, distanceM: null, verdict: 'unknown', concerns: [], shared: [] };
  const at = rec?.from.lat !== undefined && rec.from.lon !== undefined ? { lat: rec.from.lat, lon: rec.from.lon } : null;
  const me: ImportedPlace = { key: p.id, name: mine, tags: [], ids: {}, ...(at && at) };
  const osm: OsmCandidate = {
    ref: { type: p.osmType!, id: p.osmId! },
    name: osmName,
    lat: p.lat,
    lon: p.lon,
    category: p.category,
    ...(p.address && { address: p.address }),
    ...(p.osmTags && { tags: p.osmTags }),
  };
  const r = checkLink(me, osm, rec?.localities ?? []);
  return { ...base, distanceM: r.distanceM === null ? null : Math.round(r.distanceM), verdict: r.verdict, concerns: r.concerns, shared: r.shared };
}

/**
 * Every link checked, suspicious ones first (not kept), then those that cannot be checked, then the
 * right ones; `autoOnly`: only the links made automatically.
 */
export function auditLinks(places: readonly PlaceRecord[], s: Pick<ReviewState, 'links' | 'linksKept'>, o: { autoOnly?: boolean } = {}): AuditRow[] {
  const rows = places.map((p) => auditLink(p, s)).filter((r) => !o.autoOnly || r.auto === true);
  const rank = (r: AuditRow) => (r.verdict === 'suspicious' && r.kept ? VERDICT_RANK.ok : VERDICT_RANK[r.verdict]);
  return rows.sort((a, b) => rank(a) - rank(b) || b.concerns.length - a.concerns.length || (a.mine ?? a.osmName).localeCompare(b.mine ?? b.osmName));
}
