/** The public page of a community map (`/v#c.…`): its link, the map as a public file (comments, no ratings). */
import { describe, expect, it } from 'vitest';
import type { CommunityState } from '@triangulair/sync';

import { communityAsFile, communityOfPageFragment, communityPageLink, isCommunityPageFragment, isMapLinkFragment } from './community';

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
          p: 'p1', name: 'Daniel et Denise', geom: { type: 'Point', coordinates: [4.83, 45.75] }, cat: 'amenity=restaurant', osm: 'osm:node/12', kind: 'place', tags: [],
          created: { at: '2026-11-01T09:00:00.000Z', by: 'c' }, updated: { at: '2026-11-01T09:00:00.000Z', by: 'c' }, lat: 45.75, lon: 4.83,
          reviews: [
            { member: 'a', name: 'Alice', comment: 'Old one', rating: 5, at: '2026-11-01T10:00:00.000Z' },
            { member: 'b', name: 'Bob', comment: 'Newer', at: '2026-11-02T10:00:00.000Z' },
            { member: 'z', name: 'Zed', rating: 1, at: '2026-11-03T10:00:00.000Z' },
          ],
        },
      ]]),
    } as unknown as CommunityState;
    const f = communityAsFile('community:x', state);
    expect(f.lists).toHaveLength(1);
    expect(f.lists[0]!.name).toBe('Bouchons');
    const p = f.lists[0]!.places[0]!;
    expect(p.osmUrl).toBe('https://www.openstreetmap.org/node/12');
    expect(p.reviews!.map((r) => [r.name, r.comment])).toEqual([['Bob', 'Newer'], ['Alice', 'Old one']]);
    expect(JSON.stringify(f)).not.toContain('rating');
  });
});
