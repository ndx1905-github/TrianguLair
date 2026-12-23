/** Community maps in the app (spec "Community maps"): links, "Whose places", names, pins, the add form. */
import { describe, expect, it } from 'vitest';

import { osmIdFrom } from './osmId';
import { classifyLink } from '../links/classify';
import { planOpen } from '../links/plan';
import { manualCandidate, type Candidate, type SaveForm } from '../places/add';
import type { AppTag } from '../places/model';
import { pinDots, dotsKey, dotLayout } from '../pins/dots';
import { pinSvg } from '../pins/pinSvg';
import { friendColor } from '../sync/friendColors';
import { ALL_FRIENDS, isShown, mineShown, onlyFriend } from '../sync/friendsSelection';
import { ownerName, selectionOwner } from '../sync/ownerName';
import { candidateOsmId, communityPlaceInput } from './add';
import { communityFragmentOf } from './links';

const MAP = 'community:AAAAAAAAAAAAAAAAAAAAAA';
const MEMBER = `${MAP}~BBBBBBBBBBBB`;
const FRAG = 'AQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

describe('community links', () => {
  it('are recognized in any text and open the community screen', () => {
    expect(classifyLink(`Join my map: https://example.org/c#${FRAG} !`)).toEqual({ kind: 'community', fragment: FRAG });
    expect(communityFragmentOf(`triangulair://c#${FRAG}`)).toBe(FRAG);
    expect(communityFragmentOf(`https://example.org/l#${FRAG}`)).toBeNull();
    expect(planOpen(`https://example.org/c#${FRAG}`, { kind: 'ready' })).toEqual({ do: 'go', href: '/community/open', pending: `https://example.org/c#${FRAG}` });
    expect(planOpen(`https://example.org/c#${FRAG}`, { kind: 'none' })).toEqual({ do: 'notice', notice: { kind: 'setup-first', link: 'community' } });
  });
});

describe('a community map among friends', () => {
  it('one way only: showing a community map alone never shows my own save of its places', () => {
    const mine = { comment: 'personal', customName: 'My name' };
    expect(mineShown(onlyFriend(MAP), mine)).toBeNull();
    expect(mineShown(ALL_FRIENDS, mine)).toBe(mine);
  });
  it('its contributors count as the map in "Whose places", in colour and in names', () => {
    expect(isShown(onlyFriend(MAP), MEMBER)).toBe(true);
    expect(isShown(onlyFriend(MAP), 'community:CCCCCCCCCCCCCCCCCCCCCC~BBBBBBBBBBBB')).toBe(false);
    expect(isShown(onlyFriend('ed25519:x'), MEMBER)).toBe(false);
    expect(selectionOwner(MEMBER)).toBe(MAP);
    expect(selectionOwner('ed25519:abc')).toBe('ed25519:abc');
    expect(friendColor(MEMBER, {})).toBe(friendColor(MAP, {}));
    expect(friendColor(MEMBER, { [MAP]: '#112233' })).toBe('#112233');
    const people: Record<string, string> = { [MAP]: 'Bouchons', [MEMBER]: 'Alice' };
    const repo = { getPerson: (id: string) => (people[id] !== undefined ? ({ displayName: people[id] } as never) : null) };
    const t = (k: string, p?: Record<string, string | number>) => `${k}:${JSON.stringify(p ?? {})}`;
    expect(ownerName(repo, MAP, t)).toBe('community.asSource:{"name":"Bouchons"}');
    expect(ownerName(repo, MEMBER, t)).toBe('community.memberOf:{"name":"Alice","map":"Bouchons"}');
  });

  it('its pins carry the map colour as a ring (the community mark)', () => {
    const d = pinDots([MAP, 'ed25519:lea'], (id) => (id === MAP ? '#FF0000' : '#00FF00'))!;
    expect(d.community).toEqual([true, false]);
    expect(dotsKey(d)).toBe('#FF0000,#00FF00|10+0');
    expect(dotsKey(pinDots(['ed25519:lea'], () => '#00FF00'))).toBe('#00FF00+0');
    const layout = dotLayout(d);
    expect(layout.circles[0]!.ring).toBe(true);
    expect(layout.circles[1]!.ring).toBeUndefined();
    const svg = pinSvg({ colors: ['#123456'], iconPath: '', faded: false, greyed: false, maybeClosed: false, dots: d }, { width: 40, height: 52 });
    expect(svg.match(/fill="#FFFFFF"\/>/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
  });
});

describe('adding a place in a community map', () => {
  const tags: AppTag[] = [
    { id: 't1', name: 'Restaurant', color: '#EF4444', icon: 'restaurant' as never, parentId: null, osmCategories: [] },
    { id: 't2', name: 'Bouchon', color: '#B91C1C', icon: 'fallback' as never, parentId: 't1', osmCategories: [] },
  ];
  const form: SaveForm = { name: '', tagIds: ['t2'], status: 'favorite', priceLevel: 2, comment: '  Très bon tablier de sapeur  ', commentVisibility: 'private', sharing: 'private', warning: false };

  it('takes the place, my tags by name and my review with my ♥ as coup de cœur; not my price or sharing', () => {
    const c: Candidate = { ...manualCandidate({ lat: 45.76, lon: 4.83 }, ''), ref: { type: 'node', id: 42 }, name: 'Daniel et Denise', osmCategory: 'amenity=restaurant' };
    expect(candidateOsmId(c)).toBe('osm:node/42');
    const input = communityPlaceInput(c, form, tags);
    expect(input).toMatchObject({
      name: 'Daniel et Denise',
      geometry: { type: 'Point', coordinates: [4.83, 45.76] },
      category: 'amenity=restaurant',
      osm: 'osm:node/42',
      tags: [{ name: 'Bouchon', color: '#B91C1C', parent: 'Restaurant' }],
      review: { comment: 'Très bon tablier de sapeur', fav: 'love' },
    });
    expect(JSON.stringify(input)).not.toMatch(/favorite|private|priceLevel/);
    // The map's categories picked (with the map's looks, once per name), a link and the status.
    const more = communityPlaceInput(c, { ...form, status: 'to_try', comment: '' }, tags, { tags: [{ name: 'bouchon', color: '#000000' }, { name: 'Lyonnais', icon: 'restaurant' }], url: 'https://dd.example/', status: 'temp' });
    expect(more.tags).toEqual([{ name: 'bouchon', color: '#000000' }, { name: 'Lyonnais', icon: 'restaurant' }]);
    expect(more).toMatchObject({ url: 'https://dd.example/', status: 'temp', review: { fav: 'try' } });
    expect(more.review!.comment).toBeUndefined();
    const manual = communityPlaceInput(manualCandidate({ lat: 1, lon: 2 }), { ...form, name: 'Chez moi', tagIds: [], comment: '', status: null }, tags);
    expect(manual).toEqual({ name: 'Chez moi', geometry: { type: 'Point', coordinates: [2, 1] }, tags: [] });
  });

  it('reads an OSM link typed by hand', () => {
    expect(osmIdFrom('node/123')).toBe('osm:node/123');
    expect(osmIdFrom('https://www.openstreetmap.org/way/45')).toBe('osm:way/45');
    expect(osmIdFrom('osm:relation/7')).toBe('osm:relation/7');
    expect(osmIdFrom('')).toBeNull();
    expect(osmIdFrom('a cat')).toBeUndefined();
  });
});
