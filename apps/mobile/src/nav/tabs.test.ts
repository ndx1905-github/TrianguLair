import { describe, expect, it } from 'vitest';

import { ATTRIBUTION_GAP, DOCK_GAP, DOCK_MARGIN, TABS, attributionBottom, badgeText, bellBadge, dockBottom, dockLayout, dockReserve, tabForPath, tabMove, whatsNewRow } from './tabs';

describe('dock', () => {
  it('has three tabs in order', () => {
    expect(TABS.map((t) => t.key)).toEqual(['map', 'friends', 'settings']);
  });

  it('knows the tab of a route, and nothing else', () => {
    expect(tabForPath('/')).toBe('map');
    expect(tabForPath('')).toBe('map');
    // The list of places is gone (the map is the only view): /list only redirects to the map.
    expect(tabForPath('/list')).toBeNull();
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

  it('keeps a What\'s new row in Friends & lists, with a badge only when something is unread', () => {
    expect(whatsNewRow(0)).toEqual({ href: '/whatsnew', badge: null });
    expect(whatsNewRow(undefined)).toEqual({ href: '/whatsnew', badge: null });
    expect(whatsNewRow(4)).toEqual({ href: '/whatsnew', badge: '4' });
    expect(whatsNewRow(250).badge).toBe('99+');
    // The bell, by contrast, goes away with nothing unread.
    expect(bellBadge(0)).toBeNull();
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

  it('on the map, sits above the attribution line, which stays at the very bottom (safe area respected)', () => {
    expect(attributionBottom(0)).toBe(4);
    expect(attributionBottom(34)).toBe(34);
    // The attribution (18 px high) under the dock: the dock's bottom is above its top.
    expect(dockBottom(0, 18)).toBe(4 + 18 + ATTRIBUTION_GAP);
    expect(dockBottom(34, 30)).toBe(34 + 30 + ATTRIBUTION_GAP);
    expect(dockBottom(34, 30)).toBeGreaterThan(attributionBottom(34) + 30);
    expect(dockReserve({ insetBottom: 0, height: 58, attribution: 18 })).toBe(dockBottom(0, 18) + 58 + DOCK_GAP);
    // Not measured yet, or another tab: as before.
    expect(dockBottom(0, null)).toBe(DOCK_MARGIN);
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
