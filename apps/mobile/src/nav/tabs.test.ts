import { describe, expect, it } from 'vitest';

import { TABS, badgeText, tabForPath, tabMove } from './tabs';

describe('tab bar', () => {
  it('has the five tabs in order', () => {
    expect(TABS.map((t) => t.key)).toEqual(['map', 'places', 'friends', 'whatsnew', 'settings']);
  });

  it('knows the tab of a route, and nothing else', () => {
    expect(tabForPath('/')).toBe('map');
    expect(tabForPath('')).toBe('map');
    expect(tabForPath('/list')).toBe('places');
    expect(tabForPath('/list/')).toBe('places');
    expect(tabForPath('/lists')).toBe('friends');
    expect(tabForPath('/whatsnew')).toBe('whatsnew');
    expect(tabForPath('/settings')).toBe('settings');
    expect(tabForPath('/settings/storage')).toBeNull();
    expect(tabForPath('/lists/abc')).toBeNull();
    expect(tabForPath('/welcome')).toBeNull();
    expect(tabForPath('/place/x')).toBeNull();
  });

  it('keeps the map under the other tabs', () => {
    expect(tabMove('map', 'map')).toEqual({ kind: 'none' });
    expect(tabMove('map', 'places')).toEqual({ kind: 'push', href: '/list' });
    expect(tabMove(null, 'settings')).toEqual({ kind: 'push', href: '/settings' });
    expect(tabMove('places', 'friends')).toEqual({ kind: 'replace', href: '/lists' });
    expect(tabMove('settings', 'map')).toEqual({ kind: 'toMap' });
  });

  it('shows the badge from 1, capped', () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(-1)).toBeNull();
    expect(badgeText(3)).toBe('3');
    expect(badgeText(120)).toBe('99+');
  });
});
