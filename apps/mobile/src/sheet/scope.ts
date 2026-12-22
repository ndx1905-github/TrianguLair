/**
 * Which of my places the spreadsheet export takes (docs/SPEC.md "Spreadsheet export and
 * re-import"): all, those the current filter shows, or the selection ("Spreadsheet" in "Edit
 * these N places…", handed over here); optionally only those without a comment. Pure, but for the
 * hand-over.
 */
export type SheetScope = 'all' | 'filter' | 'selection';

let handedOver: string[] | null = null;

/** The selection ("Edit these N places…"), for the spreadsheet screen that opens next. */
export function handSelectionToSheet(placeIds: readonly string[]): void {
  handedOver = [...placeIds];
}

/** Takes the selection handed over (once). */
export function takeSheetSelection(): string[] | null {
  const s = handedOver;
  handedOver = null;
  return s;
}

export interface ScopeInput {
  /** My places: id and comment. */
  mine: readonly { placeId: string; comment: string }[];
  /** Those the current filter shows (null: no filter active). */
  filtered: ReadonlySet<string> | null;
  selection: readonly string[] | null;
}

export function scopeIds(input: ScopeInput, scope: SheetScope, noComment: boolean): string[] {
  const sel = input.selection ? new Set(input.selection) : null;
  return input.mine
    .filter((m) => (scope === 'filter' ? !!input.filtered?.has(m.placeId) : scope === 'selection' ? !!sel?.has(m.placeId) : true))
    .filter((m) => !noComment || m.comment.trim() === '')
    .map((m) => m.placeId);
}
