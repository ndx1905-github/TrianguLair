import { describe, expect, it } from 'vitest';

import { pinSvg } from '../pins/pinSvg';
import { scopeIds } from '../sheet/scope';
import { officialStars } from './card';
import { hasHiddenFields, visibleOptionalFields, type OptionalValues } from './formMode';

const empty: OptionalValues = { rating: null, priceLevel: null, status: null, commentVisibility: 'friends' };
const simple = { detailed: false, expanded: false };

describe('simple form: which optional fields show', () => {
  it('hides the empty ones, shows the filled ones', () => {
    expect([...visibleOptionalFields(empty, simple)]).toEqual([]);
    const filled = visibleOptionalFields({ rating: 4, priceLevel: 2, status: 'tried', commentVisibility: 'private', inLists: true, inCommunity: true }, simple);
    expect([...filled].sort()).toEqual(['commentVisibility', 'community', 'lists', 'price', 'rating']);
    // The status beyond the two toggles is never "filled" in the simple form.
    expect(filled.has('status')).toBe(false);
  });

  it('shows everything in the detailed form and after "More details"', () => {
    expect(visibleOptionalFields(empty, { detailed: true, expanded: false }).size).toBe(6);
    expect(visibleOptionalFields(empty, { detailed: false, expanded: true }).size).toBe(6);
    expect(hasHiddenFields(empty, simple)).toBe(true);
    expect(hasHiddenFields(empty, { detailed: true, expanded: false })).toBe(false);
    expect(hasHiddenFields(empty, { detailed: false, expanded: true })).toBe(false);
  });

  it('a rating-less zone (rating undefined) counts as empty', () => {
    expect(visibleOptionalFields({ ...empty, rating: undefined }, simple).has('rating')).toBe(false);
  });
});

describe('official hotel stars', () => {
  it('reads stars=* of places to stay only', () => {
    expect(officialStars({ tourism: 'hotel', stars: '4' })).toBe(4);
    expect(officialStars({ tourism: 'hotel', stars: '3S' })).toBe(3);
    expect(officialStars({ tourism: 'hotel', stars: '3.5' })).toBe(3);
    expect(officialStars({ tourism: 'hotel', stars: 'yes' })).toBeNull();
    expect(officialStars({ amenity: 'restaurant', stars: '2' })).toBeNull();
    expect(officialStars(null)).toBeNull();
  });
});

describe('"Not tested yet" pin badge', () => {
  it('is drawn only when asked', () => {
    const spec = { colors: ['#E11D48'], iconPath: 'M0 0', faded: false };
    expect(pinSvg({ ...spec, notTested: true })).toContain('tl-not-tested');
    expect(pinSvg(spec)).not.toContain('tl-not-tested');
  });
});

describe('spreadsheet export scope', () => {
  const mine = [
    { placeId: 'a', comment: 'Nice' },
    { placeId: 'b', comment: '' },
    { placeId: 'c', comment: '  ' },
  ];
  it('all, the filter, the selection, and "without a comment"', () => {
    const input = { mine, filtered: new Set(['a', 'b']), selection: ['c'] };
    expect(scopeIds(input, 'all', false)).toEqual(['a', 'b', 'c']);
    expect(scopeIds(input, 'filter', false)).toEqual(['a', 'b']);
    expect(scopeIds(input, 'selection', false)).toEqual(['c']);
    expect(scopeIds(input, 'all', true)).toEqual(['b', 'c']);
    expect(scopeIds(input, 'filter', true)).toEqual(['b']);
    expect(scopeIds({ mine, filtered: null, selection: null }, 'filter', false)).toEqual([]);
  });
});
