/** Closure on the map: "×" bubbles on pins, and places closed for good off the map by default. */
import { describe, expect, it } from 'vitest';

import { EMPTY_FILTER, matchPlace, shownOnMap, summarize } from '../places/filters';
import { buildPin } from './build';
import { ICON_HALO, STATUS_BADGE, WARNING_BUBBLE, WARNING_BUBBLE_R, closureBadgeOf, pinBubbles, pinLayout, pinSvg } from './pinSvg';

const base = { colors: ['#E11D48'], iconPath: 'M0 0', faded: false };
const translate = (at: { cx: number; cy: number }) => `translate(${at.cx - 7.5} ${at.cy - 7.5})`;

describe('closure bubbles on pins', () => {
  it('temporarily closed: a "×" bubble at the top right, in the status bubbles’ style; no grey cross any more', () => {
    const svg = pinSvg({ ...base, tempClosed: true });
    expect(svg).toContain('tl-closure-temporary');
    expect(svg.slice(svg.indexOf('tl-closure'))).toContain(`fill="#FFFFFF" stroke="${ICON_HALO}"`);
    expect(svg).toContain(translate(STATUS_BADGE.right));
    expect(svg).not.toContain('#6B7280');
    expect(pinSvg({ ...base, tempClosed: true, dark: true })).toContain(`fill="${ICON_HALO}" stroke="#FFFFFF"`);
  });
  it('maybe closed: a lighter "×" (dashed ring); temporarily closed wins', () => {
    const maybe = pinSvg({ ...base, maybeClosed: true });
    expect(maybe).toContain('tl-closure-maybe');
    expect(maybe).toContain('stroke-dasharray');
    expect(closureBadgeOf({ maybeClosed: true, tempClosed: true })).toBe('temporary');
    expect(closureBadgeOf({})).toBeNull();
    expect(pinSvg({ ...base })).not.toContain('tl-closure');
  });
  it('with a favourite or "not tested" bubble, that one moves to the top left', () => {
    for (const status of [{ favorite: true }, { notTested: true }]) {
      const svg = pinSvg({ ...base, ...status, tempClosed: true });
      expect(svg).toContain('tl-closure-temporary');
      expect(svg).toContain(translate(STATUS_BADGE.left));
      expect(svg.match(/tl-(favorite|not-tested)/)).not.toBeNull();
    }
    expect(pinSvg({ ...base, favorite: true })).toContain(translate(STATUS_BADGE.right));
    // Friends' dots start below the closure bubble.
    const dots = { colors: ['#000000'], more: 0 };
    expect(pinLayout({ dots, tempClosed: true }).dots).toEqual(pinLayout({ dots, favorite: true }).dots);
  });
  it('built from the place: temporarily closed and maybe closed', () => {
    const pin = (over: object) =>
      buildPin({ facts: { id: 'p', lat: 0, lon: 0, name: 'P', mine: true, saveStatus: 'tried', tagIds: [], status: 'open', ...over } as never, match: 'match' } as never, {} as never, [], new Map(), false);
    expect(pin({ tempClosed: true, status: 'maybe_closed' })).toMatchObject({ tempClosed: true, maybeClosed: true });
    expect(pin({ status: 'maybe_closed' }).tempClosed).toBeUndefined();
    expect(pin({}).maybeClosed).toBeUndefined();
  });
});

describe('places closed for good are off the map by default', () => {
  const ctx = { tagSet: new Set<string>(), now: new Date('2026-12-22T12:00:00Z') };
  const place = (status: 'open' | 'maybe_closed' | 'closed') => ({ id: status, status, mine: true, tagIds: [], info: null, category: null, saveStatus: null, sharing: 'friends' }) as never;
  it('hidden unless "Show closed places" is chosen; maybe closed stays', () => {
    expect(matchPlace(place('closed'), EMPTY_FILTER, ctx)).toBe('hidden');
    expect(shownOnMap(matchPlace(place('closed'), EMPTY_FILTER, ctx), false, false)).toBe(false);
    expect(shownOnMap(matchPlace(place('maybe_closed'), EMPTY_FILTER, ctx), false, false)).toBe(true);
    expect(shownOnMap(matchPlace(place('open'), EMPTY_FILTER, ctx), false, false)).toBe(true);
    const asked = { ...EMPTY_FILTER, placeStatuses: ['closed' as const] };
    expect(matchPlace(place('closed'), asked, ctx)).toBe('match');
  });
  it('still counted for the filter that brings them back', () => {
    const s = summarize([place('closed'), place('open')], EMPTY_FILTER, [], ctx.now);
    expect(s.placeStatuses.find((x) => x.value === 'closed')?.count).toBe(1);
  });
});

describe('"⚠ Read before going" and the two bubble slots', () => {
  it('a yellow bubble (white ring), a dark filled triangle with a yellow "!" cut out, slightly larger, the same in both themes, inside the canvas', () => {
    const light = pinSvg({ ...base, warning: true });
    expect(light).toContain('tl-warning');
    const cut = (svg: string) => svg.slice(svg.indexOf('tl-warning'), svg.indexOf('</g>', svg.indexOf('tl-warning')));
    const w = cut(light);
    expect(WARNING_BUBBLE.fill).toBe('#FAC775');
    expect(w).toContain(`r="${WARNING_BUBBLE_R}" fill="${WARNING_BUBBLE.fill}" stroke="#FFFFFF"`);
    expect(w).toContain(`fill="${ICON_HALO}" stroke="${ICON_HALO}" stroke-width="1.3" stroke-linejoin="round"`);
    expect(w).toContain(`stroke="${WARNING_BUBBLE.fill}" stroke-width="1.4"`);
    expect(w).toContain(`r="0.75" fill="${WARNING_BUBBLE.fill}"`);
    expect(WARNING_BUBBLE_R).toBeGreaterThan(STATUS_BADGE.r);
    // Not inverted in the dark theme ("?" and "×" are).
    expect(cut(pinSvg({ ...base, warning: true, dark: true }))).toBe(w);
    // Top right, moved inward so it stays inside the 40-wide canvas.
    const m = /translate\(([-\d.e]+) ([-\d.e]+)\)"><g class="tl-warning"/.exec(light)!;
    expect(Number(m[1]) + 7.5 + WARNING_BUBBLE_R).toBeLessThanOrEqual(40);
    expect(Number(m[2]) + 7.5 - WARNING_BUBBLE_R).toBeGreaterThanOrEqual(0);
  });
  it('at most two bubbles: "×" and "⚠" first, then the lighter "×", then heart or "?"', () => {
    expect(pinBubbles({ favorite: true })).toEqual(['favorite']);
    expect(pinBubbles({ warning: true, favorite: true })).toEqual(['warning', 'favorite']);
    expect(pinBubbles({ tempClosed: true, warning: true, favorite: true })).toEqual(['temporary', 'warning']);
    expect(pinBubbles({ maybeClosed: true, warning: true, notTested: true })).toEqual(['warning', 'maybe']);
    expect(pinBubbles({ maybeClosed: true, notTested: true })).toEqual(['maybe', 'notTested']);
    expect(pinBubbles({ tempClosed: true, maybeClosed: true, notTested: true })).toEqual(['temporary', 'notTested']);
    expect(pinBubbles({})).toEqual([]);
    const svg = pinSvg({ ...base, tempClosed: true, warning: true, favorite: true });
    expect(svg).toContain('tl-closure-temporary');
    expect(svg).toContain('tl-warning');
    expect(svg).not.toContain('tl-favorite');
  });
  it('built from the place: mine or a friend’s warning', () => {
    const pin = buildPin({ facts: { id: 'p', lat: 0, lon: 0, name: 'P', mine: false, tagIds: [], status: 'open', warning: true } as never, match: 'match' } as never, {} as never, [], new Map(), false);
    expect(pin.warning).toBe(true);
  });
});
