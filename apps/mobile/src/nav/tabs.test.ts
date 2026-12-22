import { describe, expect, it } from 'vitest';

import { DOCK_GAP, DOCK_MARGIN, TABS, badgeText, bellBadge, dockBottom, dockLayout, dockReserve, tabForPath, tabMove } from './tabs';

describe('dock', () => {
  it('has three tabs in order', () => {
    expect(TABS.map((t) => t.key)).toEqual(['map', 'friends', 'settings']);
  });

  it('knows the tab of a route, and nothing else', () => {
    expect(tabForPath('/')).toBe('map');
    expect(tabForPath('')).toBe('map');
    // The list of places is the map screen in list mode.
    expect(tabForPath('/list')).toBe('map');
    expect(tabForPath('/list/')).toBe('map');
    expect(tabForPath('/lists')).toBe('friends');
    expect(tabForPath('/settings')).toBe('settings');
    // What's new is a plain screen now (the bell on the map), with a back button.
    expect(tabForPath('/whatsnew')).toBeNull();
    expect(tabForPath('/settings/storage')).toBeNull();
    expect(tabForPath('/lists/abc')).toBeNull();
    expect(tabForPath('/welcome')).toBeNull();
    expect(tabForPath('/place/x')).toBeNull();
  });

  it('keeps the map under the other tabs', () => {
    expect(tabMove('map', 'map')).toEqual({ kind: 'none' });
    expect(tabMove('map', 'friends')).toEqual({ kind: 'push', href: '/lists' });
    expect(tabMove(null, 'settings')).toEqual({ kind: 'push', href: '/settings' });
    expect(tabMove('friends', 'settings')).toEqual({ kind: 'replace', href: '/settings' });
    expect(tabMove('settings', 'map')).toEqual({ kind: 'toMap' });
  });

  it('shows a count from 1, capped', () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(-1)).toBeNull();
    expect(badgeText(Number.NaN)).toBeNull();
    expect(badgeText(3)).toBe('3');
    expect(badgeText(120)).toBe('99+');
  });

  it('floats above the home indicator, with a margin otherwise', () => {
    expect(dockBottom(0)).toBe(DOCK_MARGIN);
    expect(dockBottom(34)).toBeGreaterThan(34);
  });

  it('reserves its height, its offset and a gap, nothing while hidden', () => {
    expect(dockReserve({ insetBottom: 0, height: 58 })).toBe(DOCK_MARGIN + 58 + DOCK_GAP);
    expect(dockReserve({ insetBottom: 34, height: 58 })).toBe(dockBottom(34) + 58 + DOCK_GAP);
    expect(dockReserve({ insetBottom: 34, height: 58, hidden: true })).toBe(0);
  });

  it('stacks the label under the icon on a phone, beside it when wide', () => {
    expect(dockLayout(false)).toBe('stacked');
    expect(dockLayout(true)).toBe('inline');
  });
});

describe('the What’s new bell', () => {
  it('shows only with unread items, with their count', () => {
    expect(bellBadge(undefined)).toBeNull();
    expect(bellBadge(null)).toBeNull();
    expect(bellBadge(0)).toBeNull();
    expect(bellBadge(1)).toBe('1');
    expect(bellBadge(250)).toBe('99+');
  });
});
