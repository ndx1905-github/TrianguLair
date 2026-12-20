/**
 * "A filter hides every place": whether, among all the places I could see (mine and my friends'),
 * none is left by "Whose places" and the filter. Stops at the first place shown, so the usual case
 * (something shown) costs one lookup; it walks everything only when the banner is due.
 */
import { matchPlace, shownOnMap, type FilterContext, type FilterablePlace, type FilterState } from '../places/filters';

export interface AllHiddenInput<P extends FilterablePlace> {
  /** Every place of mine or of a friend (ids), whatever the filter. */
  ids: readonly string[];
  /** The place as the screens show it with "Whose places" applied; null when nobody shown has it. */
  lookup: (id: string) => P | null;
  filter: FilterState;
  ctx: FilterContext;
  /** "Whose places" hides someone (or my places), or the filter has a value, or a highlight is on. */
  filtering: boolean;
  /** What's new "See on the map": only these places. */
  highlight?: ReadonlySet<string> | null;
  filterActive: boolean;
}

export function hidesEverything<P extends FilterablePlace>(o: AllHiddenInput<P>): boolean {
  if (!o.filtering || o.ids.length === 0) return false;
  for (const id of o.ids) {
    if (o.highlight && !o.highlight.has(id)) continue;
    const f = o.lookup(id);
    if (!f) continue;
    if (shownOnMap(matchPlace(f, o.filter, o.ctx), o.filterActive, false)) return false;
  }
  return true;
}
