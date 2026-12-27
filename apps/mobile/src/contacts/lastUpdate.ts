/**
 * "Last edit: Dec 24" under a friend in my friends list: the newest addition or change
 * (creation or modification of the save, which holds its comment and tags) among the places that
 * friend shares with me, from their pack as already received. Nothing when they share no place.
 * Pure but for `friendLastUpdate`, which reads the local cache; unit-tested in lastUpdate.test.ts.
 */
import type { SaveRecord, SqlDriver } from '@triangulair/data';

type Dated = Pick<SaveRecord, 'createdAt' | 'updatedAt' | 'deletedAt' | 'sharing'>;

/** The newest of creation or modification among a friend's live, shared saves (ms), or null. */
export function latestUpdate(saves: readonly Dated[]): number | null {
  let best: number | null = null;
  for (const s of saves) {
    if (s.deletedAt !== null || s.sharing === 'private') continue;
    const at = Math.max(s.createdAt || 0, s.updatedAt || 0);
    if (at > 0 && (best === null || at > best)) best = at;
  }
  return best;
}

/** "24 déc." / "Dec 24", with the year only when it is not the current year ("24 déc. 2025"). */
export function shortDay(ms: number, locale: string, now: Date = new Date()): string {
  const d = new Date(ms);
  const opts: Intl.DateTimeFormatOptions = d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' };
  try {
    return new Intl.DateTimeFormat(locale, opts).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/** The friend's saves as received (only what they share with me reaches this cache). */
export function friendLastUpdate(db: Pick<SqlDriver, 'all'>, owner: string): number | null {
  const rows = db.all<{ created_at: number; updated_at: number; deleted_at: number | null; sharing: SaveRecord['sharing'] }>(
    `SELECT created_at, updated_at, deleted_at, sharing FROM saves WHERE owner_id = ?`,
    [owner],
  );
  return latestUpdate(rows.map((r) => ({ createdAt: r.created_at, updatedAt: r.updated_at, deletedAt: r.deleted_at, sharing: r.sharing })));
}
