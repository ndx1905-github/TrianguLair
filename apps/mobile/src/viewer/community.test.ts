/** The public page of a community map (`/v#c.…`): its link, the map as a public file (comments, no ratings). */
import { describe, expect, it } from 'vitest';
import type { CommunityState } from '@triangulair/sync';

import { viewerPins } from './pins';

import { communityAsFile, mapCategories, communityOfPageFragment, communityPageLink, guestPublished, isCommunityPageFragment, isMapLinkFragment, publicAuthor } from './community';

const b64 = (bytes: number[]) => Buffer.from(Uint8Array.from(bytes)).toString('base64url');

describe('community map public page', () => {
  it('its link keeps the map link after the # only', () => {
    const map = b64([1, 1, ...Array(90).fill(3)]);
    const link = communityPageLink(map, 'https://app.example.org/');
    expect(link).toBe(`https://app.example.org/v#c.${map}`);
    expect(new URL(link).pathname).toBe('/v');
    expect(isCommunityPageFragment(new URL(link).hash)).toBe(true);
    expect(communityOfPageFragment(new URL(link).hash)).toBe(map);
    expect(isMapLinkFragment(map)).toBe(true);
    expect(isMapLinkFragment(b64([1, 2, ...Array(90).fill(3)]))).toBe(false); // a join request
    expect(communityOfPageFragment('#c.<script>')).toBeNull();
  });

  it('shows the places with the contributors’ comments, newest first, and no rating', () => {
    const state = {
      creator: 'c', name: 'Bouchons', keys: [], members: [], history: new Map(),
      places: new Map([[
        'p1',
        {
          p: 'p1', name: 'Daniel et Denise', geom: { type: 'Point', coordinates: [4.83, 45.75] }, cat: 'amenity=restaurant', osm: 'osm:node/12', kind: 'place', tags: [{ name: 'Bouchon', color: '#B91C1C', icon: 'restaurant' }],
          url: 'https://dd.example/', status: 'temp', favs: { love: 1, try: 1 },
          created: { at: '2026-11-01T09:00:00.000Z', by: 'c' }, updated: { at: '2026-11-01T09:00:00.000Z', by: 'c' }, lat: 45.75, lon: 4.83,
          reviews: [
            { member: 'a', name: 'Alice', comment: 'Old one', rating: 5, at: '2026-11-01T10:00:00.000Z' },
            { member: 'b', name: 'Bob', comment: 'Newer', at: '2026-11-02T10:00:00.000Z' },
            { member: 'z', name: 'Zed', rating: 1, at: '2026-11-03T10:00:00.000Z' },
            { member: 'y', name: 'Yan', fav: 'love', at: '2026-10-03T10:00:00.000Z' },
            { member: 'x', name: 'Xia', comment: 'À voir', fav: 'try', at: '2026-10-02T10:00:00.000Z' },
          ],
        },
      ]]),
    } as unknown as CommunityState;
    const f = communityAsFile('community:x', state);
    expect(f.lists).toHaveLength(1);
    expect(f.lists[0]!.name).toBe('Bouchons');
    const p = f.lists[0]!.places[0]!;
    expect(p.osmUrl).toBe('https://www.openstreetmap.org/node/12');
    expect(p.reviews!.map((r) => [r.name, r.comment, r.fav])).toEqual([['Bob', 'Newer', undefined], ['Alice', 'Old one', undefined], ['Yan', '', 'love'], ['Xia', 'À voir', 'try']]);
    expect(JSON.stringify(f)).not.toContain('rating');
    // Coup de cœur / to test counts, temporarily closed, the link: on the card and the pin.
    expect(p).toMatchObject({ favs: { love: 1, try: 1 }, closure: 'temp', link: 'https://dd.example/' });
    const [pin] = viewerPins([p]);
    expect(pin).toMatchObject({ favorite: true, tempClosed: true });
    expect(pin!.notTested).toBeUndefined();
    expect(viewerPins([{ ...p, favs: { love: 0, try: 2 } }])[0]).toMatchObject({ notTested: true });
    // The map's categories, for the forms (most used first), and the tag per OSM category.
    expect(mapCategories(state)).toEqual({ tags: [{ name: 'Bouchon', color: '#B91C1C', icon: 'restaurant' }], catTags: { 'amenity=restaurant': { name: 'Bouchon', color: '#B91C1C', icon: 'restaurant' } } });
  });

  it('the author line: a visitor’s pseudonym marked “(no account)”, a contributor’s pseudonym, never an initial or a placeholder', () => {
    const t = (k: string, v?: Record<string, string | number>) => (k === 'viewer.guest.by' ? `${v!.name} (no account)` : k);
    expect(publicAuthor({ name: 'Zoé', guest: true }, t)).toBe('Zoé (no account)');
    expect(publicAuthor({ name: 'Anna' }, t)).toBe('Anna');
    for (const name of ['N', 'N.', ' ', '']) expect(publicAuthor({ name }, t)).toBeNull();
  });

  it('what the map holds from suggestions without an account: accepted places and comments, under the pseudonym', () => {
    const pl = { p: 'p1', name: 'X', lat: 45.75, lon: 4.83 };
    const state = {
      places: new Map([['p1', pl]]),
      history: new Map([
        ['p1', [
          { opId: '1', at: '', by: 'm', name: 'Zoé', action: 'add', guest: true },
          { opId: '2', at: '', by: 'm', name: 'Anna', action: 'review' },
          { opId: '3', at: '', by: 'm', name: 'Léa', action: 'review', guest: true, ignored: 'reverted' },
        ]],
        ['gone', [{ opId: '4', at: '', by: 'm', name: 'Zoé', action: 'add', guest: true }]],
      ]),
    } as unknown as CommunityState;
    expect(guestPublished(state)).toEqual([{ kind: 'add', p: 'p1', name: 'Zoé', lat: 45.75, lon: 4.83 }]);
  });
});
