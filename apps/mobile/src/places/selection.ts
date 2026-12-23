/**
 * "The places the filters show are the selection" (the map is the only view; the Filters panel's
 * "Create a list with these N places…" and "Edit these N places…"). Pure: which places are shown,
 * and which of them are mine (only those can be edited; the edit itself is `DataStore.bulkEdit`,
 * one change for all of them).
 */
import type { Match } from './filters';

export interface SelectableRow {
  id: string;
  /** Do I save this place (false: only my friends do)? */
  mine: boolean;
  match: Match;
}

/** The places shown: closed places stay out (unless asked for), and with a filter on, only the matching ones. */
export function shownIds(rows: readonly SelectableRow[], filterActive: boolean): string[] {
  return rows.filter((r) => r.match !== 'hidden' && (!filterActive || r.match === 'match')).map((r) => r.id);
}

export interface SelectionSplit {
  /** My saves among the selection: what an action edits. */
  mine: string[];
  /** Friends' places among the selection: skipped by every action. */
  friends: number;
}

/** Splits the selection, in the order of the rows. Selected ids no longer in the rows are dropped. */
export function splitSelection(selected: ReadonlySet<string>, rows: readonly SelectableRow[]): SelectionSplit {
  const mine: string[] = [];
  let friends = 0;
  for (const r of rows) {
    if (!selected.has(r.id)) continue;
    if (r.mine) mine.push(r.id);
    else friends++;
  }
  return { mine, friends };
}
