import { beforeAll, describe, expect, it } from 'vitest';
import type { SaveRecord } from '@triangulair/data';
import { ready } from '@triangulair/crypto';
import { communityIdOf, communityMemberOwner, communityReady } from '@triangulair/sync';

import { cardComments, cardPeople, myCommunityOwners, reviewOwner } from './cardComments';

const ME = 'me-owner-key';
const FRIEND = 'friend-owner-key';
let MAP = '';
const save = (ownerId: string, over: Partial<SaveRecord> = {}): SaveRecord => ({
  id: `s-${ownerId}`,
  ownerId,
  placeId: 'osm:node/1',
  comment: '',
  commentVisibility: 'friends',
  status: null,
  priceLevel: null,
  sharing: 'friends',
  mainTagId: null,
  tagIds: [],
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  ...over,
});

beforeAll(async () => {
  await ready();
  await communityReady();
  MAP = communityIdOf('creator-key', '00000000-0000-4000-8000-000000000001');
});

describe('card comments: my own community contributions are mine', () => {
  it('my review in the map with the same text as my comment shows once, and the map is not a person', () => {
    const mine = myCommunityOwners(ME, [{ id: MAP, reviews: [] }]);
    const saves = [save(MAP, { updatedAt: 5 }), save(communityMemberOwner(MAP, ME), { comment: '  Great  noodles ', updatedAt: 3 })];
    const r = cardComments({ saves, meId: ME, mine, myComment: 'Great noodles' });
    expect(r.mineInMaps).toEqual([]);
    expect(r.others).toEqual([]);
    expect(cardPeople(saves, ME, mine)).toEqual([]);
  });

  it('a different review in the map shows under my comment, not as another person', () => {
    const mine = myCommunityOwners(ME, [{ id: MAP, reviews: [] }]);
    const saves = [save(communityMemberOwner(MAP, ME), { comment: 'Changed my mind: go at lunch', status: 'favorite' })];
    const r = cardComments({ saves, meId: ME, mine, myComment: 'Great noodles' });
    expect(r.mineInMaps).toEqual([{ map: MAP, save: saves[0], text: 'Changed my mind: go at lunch' }]);
    expect(r.others).toEqual([]);
  });

  it('a suggestion I sent without an account and claimed is mine (same owner as my key)', () => {
    const claimed = { member: 'moderator-key', name: 'Q', guest: true as const, claimedBy: ME };
    expect(reviewOwner(MAP, claimed)).toBe(communityMemberOwner(MAP, ME));
    const mine = myCommunityOwners(ME, [{ id: MAP, reviews: [claimed] }]);
    expect(mine.has(reviewOwner(MAP, claimed))).toBe(true);
  });

  it('an accepted suggestion this browser holds the token of is mine; another visitor with the same one-letter pseudonym is not', () => {
    const fromMe = { member: 'creator-key', name: 'Q', guest: true as const, gk: 'claim-key-of-my-browser' };
    const stranger = { member: 'moderator-key', name: 'Q', guest: true as const, gk: 'claim-key-of-someone-else' };
    const mine = myCommunityOwners(ME, [{ id: MAP, reviews: [fromMe, stranger] }], new Set(['claim-key-of-my-browser']));
    const saves = [
      save(reviewOwner(MAP, fromMe), { id: 'a', comment: 'Best terrace in town', status: 'favorite', updatedAt: 4 }),
      save(reviewOwner(MAP, stranger), { id: 'b', comment: 'Too noisy', updatedAt: 2 }),
    ];
    const r = cardComments({ saves, meId: ME, mine, myComment: 'Nice spot' });
    expect(r.mineInMaps.map((x) => x.text)).toEqual(['Best terrace in town']);
    expect(r.others.map((x) => x.text)).toEqual(['Too noisy']);
    expect(cardPeople(saves, ME, mine).map((s) => s.id)).toEqual(['b']);
  });
});

describe('card comments: friends and community contributors', () => {
  it('friends first, then contributors; one entry per owner; the map itself never', () => {
    const contributor = communityMemberOwner(MAP, 'contributor-key');
    const mine = myCommunityOwners(ME, [{ id: MAP, reviews: [] }]);
    const saves = [
      save(MAP, { updatedAt: 9 }),
      save(contributor, { comment: 'Try the dumplings', status: 'to_try', updatedAt: 8 }),
      save(FRIEND, { comment: 'Our favourite', updatedAt: 2 }),
      save(communityMemberOwner(MAP, ME), { comment: 'Nice spot', updatedAt: 7 }),
      save('private-friend', { comment: 'secret', sharing: 'private' }),
    ];
    const r = cardComments({ saves, meId: ME, mine, myComment: 'Nice spot' });
    expect(r.others.map((x) => [x.save.ownerId, x.text, x.community])).toEqual([
      [FRIEND, 'Our favourite', false],
      [contributor, 'Try the dumplings', true],
    ]);
    expect(cardPeople(saves, ME, mine).map((s) => s.ownerId)).toEqual([contributor, FRIEND]);
  });

  it('without a member key (no identity yet) nothing is taken as mine', () => {
    expect(myCommunityOwners(null, [{ id: MAP, reviews: [] }]).size).toBe(0);
  });
});
