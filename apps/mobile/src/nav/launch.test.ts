import { describe, expect, it } from 'vitest';

import { opensOnMap, type Launch } from './launch';

const at = (pathname: string, o: Partial<Launch> = {}): boolean => opensOnMap({ pathname, search: '', hash: '', base: '', navType: 'navigate', standalone: true, ...o });

describe('opening the app lands on the map', () => {
  it('a relaunched web app leaves an app screen for the map', () => {
    for (const p of ['/settings', '/settings/', '/settings/account', '/lists', '/whatsnew', '/sync', '/kit']) expect(at(p)).toBe(true);
    expect(at('/')).toBe(false);
  });

  it('keeps links that target something', () => {
    for (const p of ['/i', '/r', '/l', '/v', '/c', '/pair', '/join', '/place/abc', '/lists/follow', '/community/x', '/invite/received', '/welcome/guest-kit']) expect(at(p)).toBe(false);
    expect(at('/whatsnew', { search: '?open=notification' })).toBe(false);
    expect(at('/lists', { hash: '#abc' })).toBe(false);
  });

  it('in a browser tab: on a reload or a restored tab only, not on an address typed or followed', () => {
    expect(at('/settings', { standalone: false })).toBe(false);
    expect(at('/settings', { standalone: false, navType: 'reload' })).toBe(true);
    expect(at('/settings', { standalone: false, navType: 'back_forward' })).toBe(true);
    expect(at('/settings', { standalone: false, navType: null })).toBe(false);
  });

  it('under a base path', () => {
    expect(at('/triangulair/settings', { base: '/triangulair' })).toBe(true);
    expect(at('/triangulair/', { base: '/triangulair' })).toBe(false);
    expect(at('/other/settings', { base: '/triangulair' })).toBe(false);
  });
});
