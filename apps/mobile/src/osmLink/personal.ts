/**
 * Settings › My places › « Lieux personnels (N) » (app/personal-places.tsx): my saves treated as
 * personal places (personal.ts `isPersonalPlace`): those I marked "Personal place", and those
 * marked "Not on OpenStreetMap" in a review before 0.9.0-beta.64 that I did not decide on since
 * (`legacy`: that answer also made a place personal, so a real restaurant could lose its Google
 * Maps link). Each row: « C'est un lieu public » / « Garder personnel » (sets `personal`, never
 * done by itself). What's new offers « N lieux marqués personnels à vérifier » once while legacy
 * ones are left. Pure, unit-tested.
 */
import { isLegacyPersonal, isPersonalPlace, type PlaceRecord } from '@triangulair/data';

export const PERSONAL_REVIEW_DISMISSED = 'personal-review-dismissed';

export interface PersonalRow {
  id: string;
  name: string;
  tags: string[];
  /** Its town (OpenStreetMap `addr:city`, or the end of its address); null: unknown. */
  town: string | null;
  /** Not decided: marked "Not on OpenStreetMap" in a review before the distinction. */
  legacy: boolean;
}

export interface PersonalReader {
  queryPlaces(q: { source: 'mine' }): { id: string }[];
  getPlace(id: string): PlaceRecord | null;
  getMySaveForPlace(id: string): { deletedAt: number | null; tagIds: readonly string[] } | null;
}

/** The town of a place: `addr:city`, or the last part of its address without the postcode. */
export function townOf(p: Pick<PlaceRecord, 'address' | 'osmTags'>): string | null {
  const city = p.osmTags?.['addr:city']?.trim();
  if (city) return city;
  const last = p.address?.split(',').pop()?.replace(/\b\d{4,6}\b/g, '').trim();
  return last && last !== p.address?.trim() ? last : null;
}

/** My live saves treated as personal, the undecided (legacy) first, then by name. */
export function personalRows(repo: PersonalReader, tagName: (id: string) => string | null): PersonalRow[] {
  const rows: PersonalRow[] = [];
  for (const { id } of repo.queryPlaces({ source: 'mine' })) {
    const s = repo.getMySaveForPlace(id);
    const p = s && s.deletedAt === null ? repo.getPlace(id) : null;
    if (!s || !p || p.kind === 'zone' || p.osmType || !isPersonalPlace(p)) continue;
    rows.push({
      id,
      name: p.myName || p.name,
      tags: s.tagIds.map(tagName).filter((n): n is string => !!n),
      town: townOf(p),
      legacy: isLegacyPersonal(p),
    });
  }
  return rows.sort((a, b) => Number(b.legacy) - Number(a.legacy) || a.name.localeCompare(b.name));
}

/** What's new's « N lieux marqués personnels à vérifier »: the undecided ones, unless ignored. */
export function personalTodoCount(rows: readonly PersonalRow[], dismissed: boolean): number {
  return dismissed ? 0 : rows.filter((r) => r.legacy).length;
}
