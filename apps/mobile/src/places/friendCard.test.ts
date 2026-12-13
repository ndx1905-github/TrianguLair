import { describe, expect, it } from 'vitest';
import type { SaveRecord } from '@triangulair/data';

import { translate } from '../i18n/core';
import { en } from '../i18n/en';
import { fr } from '../i18n/fr';
import { PALETTE } from '../theme/tags';
import type { AppTag } from './model';
import { copyFriendPhotos, createPlannedTags, elidesDe, friendCommentLabel, friendTagColor, planAddFromFriends, type FriendSaveInput } from './friendCard';
import { UNTAGGED_COLOR } from '../theme/tags';

const tag = (id: string, name: string, parentId: string | null = null): AppTag => ({ id, name, color: PALETTE.red, icon: 'restaurant', parentId, osmCategories: [] });
const save = (ownerId: string, over: Partial<SaveRecord> = {}): SaveRecord => ({
  id: `s-${ownerId}`,
  ownerId,
  placeId: 'osm:node/1',
  comment: '',
  commentVisibility: 'friends',
  status: null,
  priceLevel: null,
  rating: null,
  sharing: 'friends',
  mainTagId: null,
  tagIds: [],
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  ...over,
});
const t = (locale: 'en' | 'fr') => (k: string, p?: Record<string, string | number>) => translate(locale, locale === 'en' ? en : fr, en, k, p);

describe('labels of a friend’s place', () => {
  it('"Commentaire d’Alex", "Commentaire de Sam", "Alex’s comment"', () => {
    expect(elidesDe('Alex')).toBe(true);
    expect(elidesDe('Hugo')).toBe(true);
    expect(elidesDe('Élodie')).toBe(true);
    expect(elidesDe('Sam')).toBe(false);
    expect(friendCommentLabel('Alex', t('fr'), 'fr')).toBe('Commentaire d’Alex');
    expect(friendCommentLabel('Sam', t('fr'), 'fr')).toBe('Commentaire de Sam');
    expect(friendCommentLabel('Alex', t('en'), 'en')).toBe('Alex’s comment');
    expect(t('fr')('card.atFriends', { names: 'Alex' })).toBe('Chez Alex');
  });

  it('a tag chip: its author’s colour, else my mapped tag’s, else grey', () => {
    const my = [{ ...tag('bar', 'Bar'), color: PALETTE.violet }];
    expect(friendTagColor({ name: 'Bars', color: PALETTE.cyan }, 'alex', my, [])).toBe(PALETTE.cyan);
    expect(friendTagColor({ name: 'Bars' }, 'alex', my, [])).toBe(PALETTE.violet);
    expect(friendTagColor({ name: 'Rooftop', color: 'red' }, 'alex', my, [])).toBe(UNTAGGED_COLOR);
  });
});

describe('"Add to my places" from friends', () => {
  const MY = [tag('r', 'Restaurant'), tag('bar', 'Bar')];

  it('copies one friend’s comment (quoted, signed, only me), tags with their path, rating and price', () => {
    const alex: FriendSaveInput = {
      save: save('alex', { comment: 'Ask for the green curry.', commentLang: 'en', rating: 4, priceLevel: 2, status: 'favorite' }),
      name: 'Alex',
      tags: [
        { name: 'Thaï', color: PALETTE.green, icon: 'restaurant', parent: 'Restaurant' },
        { name: 'bars', color: null, icon: null },
        { name: 'Date night', color: '#ZZZZZZ', icon: '<svg>' },
      ],
    };
    const plan = planAddFromFriends([alex], MY, [], ['r']);
    expect(plan).toMatchObject({ comment: '“Ask for the green curry.” — Alex', commentVisibility: 'private', commentLang: 'en', rating: 4, priceLevel: 2 });
    // Thaï is created under my Restaurant, in Alex's colour; "bars" is my Bar; a bad colour/icon is dropped.
    expect(plan.create).toEqual([
      { ref: 'new1', name: 'Thaï', parent: { tagId: 'r' }, color: PALETTE.green, icon: 'restaurant' },
      { ref: 'new2', name: 'Date night', parent: null, color: null, icon: null },
    ]);
    expect(plan.tags).toEqual([{ ref: 'new1' }, { tagId: 'bar' }, { ref: 'new2' }, { tagId: 'r' }]);
    const made: string[] = [];
    const ids = createPlannedTags(plan, (i) => (made.push(`${i.name}<${i.parentId ?? ''}`), `id-${i.name}`));
    expect(made).toEqual(['Thaï<r', 'Date night<']);
    expect(ids).toEqual(['id-Thaï', 'bar', 'id-Date night', 'r']);
  });

  it('several friends: each comment signed, the same new tag once, the missing parent created first', () => {
    const lea: FriendSaveInput = { save: save('lea', { comment: 'Rooftop!', updatedAt: 5, rating: 5 }), name: 'Léa', tags: [{ name: 'Concerts', color: PALETTE.pink, icon: 'music', parent: 'Sorties' }] };
    const sam: FriendSaveInput = { save: save('sam', { comment: 'Private note', commentVisibility: 'private', updatedAt: 9 }), name: 'Sam', tags: [{ name: 'concert', color: null, icon: null, parent: 'sorties' }] };
    const max: FriendSaveInput = { save: save('max', { comment: 'Loud.', updatedAt: 7, rating: 2 }), name: 'Max', tags: [] };
    const plan = planAddFromFriends([lea, sam, max], [], []);
    // Most recent first; a comment marked private is never copied; the latest rating wins.
    expect(plan.comment).toBe('“Loud.” — Max\n\n“Rooftop!” — Léa');
    expect(plan.commentLang).toBeNull();
    expect(plan.rating).toBe(2);
    // Sam's spelling (most recent), Léa's colour (Sam gave none).
    expect(plan.create.map((c) => [c.name, c.parent, c.color])).toEqual([
      ['sorties', null, PALETTE.pink],
      ['concert', { ref: 'new1' }, PALETTE.pink],
    ]);
    expect(plan.tags).toEqual([{ ref: 'new2' }]);
    const ids = createPlannedTags(plan, (i) => `id-${i.name}-${i.parentId ?? 'top'}`);
    expect(ids).toEqual(['id-concert-id-sorties-top']);
  });

  it('a friend’s place with nothing shared: no comment, no rating, the category’s tags', () => {
    const plan = planAddFromFriends([{ save: save('alex'), name: 'Alex', tags: [] }], MY, [], ['bar']);
    expect(plan).toMatchObject({ comment: '', rating: null, priceLevel: null, tags: [{ tagId: 'bar' }], create: [] });
  });

  it('copies shared photos as mine, only me; a photo that cannot be downloaded is counted', async () => {
    const added: { id: string; private?: boolean }[] = [];
    const svc = {
      full: async (id: string) => (id === 'gone' ? null : { bytes: new Uint8Array([1]) }),
      thumbnail: async () => ({ bytes: new Uint8Array([2]) }),
      add: (_place: string, _input: unknown, opts: { private?: boolean }) => {
        added.push({ id: `m${added.length}`, ...opts });
        return `m${added.length}`;
      },
    };
    const r = await copyFriendPhotos(svc, 'osm:node/1', [
      { id: 'a', width: 800, height: 600, createdAt: 1 },
      { id: 'gone', width: 800, height: 600, createdAt: 2 },
    ]);
    expect(r).toEqual({ copied: 1, failed: 1 });
    expect(added).toEqual([{ id: 'm0', private: true, createdAt: 1 }]);
  });
});
