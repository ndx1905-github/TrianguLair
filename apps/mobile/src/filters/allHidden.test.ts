import { describe, expect, it } from 'vitest';

import { EMPTY_FILTER, type FilterablePlace, type FilterState } from '../places/filters';
import { hidesEverything } from './allHidden';

const ctx = { tagSet: new Set<string>(), now: new Date(Date.UTC(2026, 11, 20, 12)) };
const place = (o: Partial<FilterablePlace> = {}): FilterablePlace => ({ tagIds: [], info: null, mine: true, sharing: 'private', status: 'open', ...o }) as FilterablePlace;

describe('hidesEverything ("A filter hides every place")', () => {
  const ids = ['p1', 'p2'];
  const places: Record<string, FilterablePlace> = { p1: place({ tagIds: ['t1'] }), p2: place({ mine: false, sharing: 'friends' }) };

  it('never without a filter or without places', () => {
    expect(hidesEverything({ ids, lookup: () => null, filter: EMPTY_FILTER, ctx, filtering: false, filterActive: false })).toBe(false);
    expect(hidesEverything({ ids: [], lookup: () => null, filter: EMPTY_FILTER, ctx, filtering: true, filterActive: false })).toBe(false);
  });

  it('"Whose places" hiding everyone (every lookup null): due', () => {
    expect(hidesEverything({ ids, lookup: () => null, filter: EMPTY_FILTER, ctx, filtering: true, filterActive: false })).toBe(true);
  });

  it('a filter nothing matches: due; one place left: not due', () => {
    const none: FilterState = { ...EMPTY_FILTER, tagIds: ['nope'] };
    expect(hidesEverything({ ids, lookup: (id) => places[id] ?? null, filter: none, ctx, filtering: true, filterActive: true })).toBe(true);
    const some: FilterState = { ...EMPTY_FILTER, tagIds: ['t1'] };
    expect(hidesEverything({ ids, lookup: (id) => places[id] ?? null, filter: some, ctx: { ...ctx, tagSet: new Set(['t1']) }, filtering: true, filterActive: true })).toBe(false);
  });

  it('a highlight of places nobody shown has: due', () => {
    expect(hidesEverything({ ids, lookup: (id) => places[id] ?? null, filter: EMPTY_FILTER, ctx, filtering: true, filterActive: true, highlight: new Set(['other']) })).toBe(true);
  });

  it('stops at the first place shown', () => {
    let n = 0;
    const lookup = (id: string) => {
      n++;
      return places[id] ?? null;
    };
    expect(hidesEverything({ ids, lookup, filter: EMPTY_FILTER, ctx, filtering: true, filterActive: false })).toBe(false);
    expect(n).toBe(1);
  });
});
