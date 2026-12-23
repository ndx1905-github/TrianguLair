import { describe, expect, it } from 'vitest';

import { buildPin } from '../pins/build';
import { FAVORITE_BUBBLE, ICON_HALO, STATUS_BADGE, pinLayout, pinSvg, statusBadgeColors, statusBadgeOf } from '../pins/pinSvg';
import { scopeIds } from '../sheet/scope';
import { officialStars } from './card';
import { hasHiddenFields, quickToggles, visibleOptionalFields, type OptionalValues } from './formMode';
import { defaultForm, manualCandidate, toSaveInput } from './add';

const empty: OptionalValues = { rating: null, priceLevel: null, status: null, commentVisibility: 'friends' };
const simple = { detailed: false, expanded: false };

describe('simple form: the "⚠ Read first" switch', () => {
  it('sits between ♥ "Favourite" and "Not tested yet", in the same group; not offered on zones', () => {
    expect(quickToggles({ warning: true })).toEqual(['notTested', 'warning', 'favorite']);
    expect(quickToggles({ warning: false })).toEqual(['notTested', 'favorite']);
  });

  it('the add form starts without it and saves it when switched on', () => {
    const c = manualCandidate({ lat: 48.85, lon: 2.35 }, 'Chez Léa');
    const form = defaultForm(c, []);
    expect(form.warning).toBe(false);
    expect(toSaveInput(c, form, () => 'abcdefgh').warning).toBeUndefined();
    expect(toSaveInput(c, { ...form, warning: true }, () => 'abcdefgh').warning).toBe(true);
  });
});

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
  it('is a clearly visible bubble at the top right, about 40 % of the head, contrasting in both themes', () => {
    const base = { colors: ['#E11D48'], iconPath: 'M0 0', faded: false };
    expect((STATUS_BADGE.r * 2) / 32).toBeGreaterThanOrEqual(0.4);
    const at = STATUS_BADGE.right;
    // Inside the viewBox (40 x 52), not cut off.
    expect(at.cx + STATUS_BADGE.r).toBeLessThanOrEqual(40);
    expect(at.cy - STATUS_BADGE.r).toBeGreaterThanOrEqual(0);
    const light = pinSvg({ ...base, notTested: true });
    expect(light).toContain(`translate(${at.cx - 7.5} ${at.cy - 7.5})`);
    expect(light).toContain(`fill="#FFFFFF" stroke="${ICON_HALO}"`);
    expect(light).not.toContain('dasharray');
    const dark = pinSvg({ ...base, notTested: true, dark: true });
    expect(dark).toContain(`fill="${ICON_HALO}" stroke="#FFFFFF"`);
    expect(statusBadgeColors(false)).toEqual({ fill: '#FFFFFF', ring: ICON_HALO, mark: ICON_HALO });
    expect(statusBadgeColors(true)).toEqual({ fill: ICON_HALO, ring: '#FFFFFF', mark: '#FFFFFF' });
    // With a closure bubble at the top right: the status bubble at the top left.
    expect(pinSvg({ ...base, notTested: true, maybeClosed: true })).toContain(`translate(${STATUS_BADGE.left.cx - 7.5} ${STATUS_BADGE.left.cy - 7.5})`);
  });
  it('favourite: a red heart in a white bubble with a thin dark ring, the same in both themes; the heart wins over "?"', () => {
    const base = { colors: ['#E11D48'], iconPath: 'M0 0', faded: false };
    const fav = pinSvg({ ...base, favorite: true });
    expect(fav).toContain('tl-favorite');
    expect(fav).not.toContain('tl-not-tested');
    const bubble = (svg: string) => svg.slice(svg.indexOf('tl-favorite'), svg.indexOf('</g>', svg.indexOf('tl-favorite')));
    expect(bubble(fav)).toContain(`fill="#FFFFFF" stroke="${ICON_HALO}" stroke-width="1"`);
    expect(bubble(fav)).toContain(`fill="${FAVORITE_BUBBLE.mark}"`);
    expect(FAVORITE_BUBBLE.mark).toBe('#E24B4A');
    // Not inverted in the dark theme.
    expect(bubble(pinSvg({ ...base, favorite: true, dark: true }))).toBe(bubble(fav));
    expect(statusBadgeOf({ favorite: true, notTested: true })).toBe('favorite');
    expect(statusBadgeOf({ notTested: true })).toBe('notTested');
    expect(statusBadgeOf({})).toBeNull();
    expect(pinSvg({ ...base, favorite: true, notTested: true })).not.toContain('tl-not-tested');
    // Friends' dots start below the bubble, as below the cross.
    const dots = { colors: ['#000000'], more: 0 };
    expect(pinLayout({ dots, favorite: true }).dots).toEqual(pinLayout({ dots, maybeClosed: true }).dots);
  });
  it('is set from my save status only', () => {
    const pin = (saveStatus: 'to_try' | 'favorite' | 'tried', mine = true) =>
      buildPin({ facts: { id: 'p', lat: 0, lon: 0, name: 'P', mine, saveStatus, tagIds: [], status: 'open' } as never, match: 'match' } as never, {} as never, [], new Map(), false);
    expect(pin('favorite').favorite).toBe(true);
    expect(pin('favorite').notTested).toBeUndefined();
    expect(pin('to_try').notTested).toBe(true);
    expect(pin('to_try').favorite).toBeUndefined();
    expect(pin('favorite', false).favorite).toBeUndefined();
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
