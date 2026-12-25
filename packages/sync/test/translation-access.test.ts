// SPDX-License-Identifier: MPL-2.0
/**
 * Same access rule for translations (spec "Automatic translation of the stock of comments"): a
 * translation is readable by exactly those who can read its comment, never more, never fewer.
 *
 * - my comments: the versions go in the same feature as the comment, under its visibility;
 * - a friend's comment translated by me: an automatic proposal sealed to that friend (and me) only;
 *   their app attaches it to their comment, which then publishes it under its own visibility;
 * - a community review: a `tr` operation in the map's own feed (read by the map's readers), attached
 *   only to the review whose comment it translates.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { generateRecoveryPhrase, identityFromPhrase, ready } from '@triangulair/crypto';
import { featureFor, type OwnItem } from '../src/features.ts';
import { COMMUNITY_MINOR, feedBody, parseFeed, reviewSrc, type CommunityFeed, type CommunityOp } from '../src/community/feed.ts';
import { communityReady } from '../src/community/link.ts';
import { mergeCommunity } from '../src/community/merge.ts';
import { decodeTrSuggestion, encodeTrSuggestion, readSuggestionsMember, suggestionsBody } from '../src/tr-suggestions.ts';

const item = (commentVisibility: OwnItem['commentVisibility']): OwnItem => ({
  placeId: 'osm:node/1', saveId: 's1', sharing: 'friends', comment: 'Très bon accueil, pâtes excellentes.', commentVisibility, status: null,
  priceLevel: null, seenOpenAt: null, commentLang: 'fr', commentTr: { en: 'Warm welcome, excellent pasta.' }, commentTrAuto: ['en'], createdAt: 0, updatedAt: 0, name: 'A', category: null, kind: 'place', edge: 'sharp',
  geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35, placeStatus: 'open', address: null, tags: [],
});

describe('my comments: the translation goes exactly where the comment goes', () => {
  it('"Only me": neither the comment nor its translation leaves my devices', () => {
    for (const a of ['friends', 'public'] as const) {
      const p = featureFor(item('private'), a).properties;
      expect(p.comment).toBeUndefined();
      expect(p.comment_tr).toBeUndefined();
      expect(p.comment_tr_auto).toBeUndefined();
    }
  });

  it('"Friends": both in friends\' packs, neither on public pages', () => {
    const f = featureFor(item('friends'), 'friends').properties;
    expect(f).toMatchObject({ comment: 'Très bon accueil, pâtes excellentes.', comment_tr: { en: 'Warm welcome, excellent pasta.' }, comment_tr_auto: ['en'] });
    const p = featureFor(item('friends'), 'public').properties;
    expect(p.comment).toBeUndefined();
    expect(p.comment_tr).toBeUndefined();
  });

  it('"Public": both everywhere the comment is', () => {
    expect(featureFor(item('public'), 'public').properties).toMatchObject({ comment: 'Très bon accueil, pâtes excellentes.', comment_tr: { en: 'Warm welcome, excellent pasta.' } });
    expect(featureFor(item('public'), 'friends').properties.comment_tr).toEqual({ en: 'Warm welcome, excellent pasta.' });
  });
});

describe("a friend's comment: my automatic translation goes to its author only", () => {
  it('an automatic proposal round-trips its mark; older readers see an ordinary proposal', () => {
    const s = { place: 'osm:node/1', lang: 'en', src: 'abcdefgh12345678', text: 'Warm welcome', at: '2026-12-25', auto: true as const };
    expect(decodeTrSuggestion(JSON.parse(encodeTrSuggestion(s)))).toEqual(s);
    const body = JSON.parse(new TextDecoder().decode(suggestionsBody([s]))) as { triangulair: { translation_suggestions: unknown[] } };
    expect(readSuggestionsMember(body.triangulair.translation_suggestions)).toEqual([s]);
    const { auto: _auto, ...plain } = s;
    expect(decodeTrSuggestion({ ...plain, auto: 'yes' })).toEqual(plain);
  });
});

describe('a community review: the translation is part of the map, for that comment only', () => {
  let C = '';
  let A = '';
  let B = '';
  beforeAll(async () => {
    await ready();
    await communityReady();
    [C, A, B] = [0, 1, 2].map(() => identityFromPhrase(generateRecoveryPhrase()).owner) as [string, string, string];
  });
  const P = 'local:p1aaaaaaaa';
  const at = (d: number) => new Date(Date.UTC(2026, 10, d, 12)).toISOString();
  const pt = { type: 'Point' as const, coordinates: [4.83, 45.76] };
  const admin = (): NonNullable<CommunityFeed['admin']> => ({ name: 'M', keys: ['A'.repeat(43)], moderators: [], members: [{ key: A, loc: 'https://a.example/tl/', at: at(1) }, { key: B, loc: 'https://b.example/tl/', at: at(1) }], excluded: [], reverts: [] });
  const FR = 'Superbe bouchon, accueil chaleureux.';

  it("another contributor's `tr` is attached to that review while its comment is unchanged, never over the author's own", () => {
    const tr = (id: string, src: string, lang = 'en'): CommunityOp => ({ id, at: at(4), t: 'tr', p: P, of: A, src, lang, text: 'Superb bouchon, warm welcome.' });
    const feeds = (aOps: CommunityOp[], bOps: CommunityOp[]) =>
      new Map<string, CommunityFeed>([
        [C, { map: 'AAAAAAAAAAAAAAAAAAAAAA', creator: C, member: { name: 'C' }, ops: [{ id: 'op0000001', at: at(2), t: 'add', p: P, name: 'Daniel', geom: pt }], admin: admin() }],
        [A, { map: 'AAAAAAAAAAAAAAAAAAAAAA', creator: C, member: { name: 'Al' }, ops: aOps }],
        [B, { map: 'AAAAAAAAAAAAAAAAAAAAAA', creator: C, member: { name: 'Bo' }, ops: bOps }],
      ]);
    const review = (comment: string, extra: Partial<Extract<CommunityOp, { t: 'review' }>> = {}): CommunityOp => ({ id: 'op0000002', at: at(3), t: 'review', p: P, comment, ...extra });
    const r = (fs: Map<string, CommunityFeed>) => mergeCommunity({ creator: C, feeds: fs, now: Date.UTC(2026, 11, 1) }).places.get(P)!.reviews.find((x) => x.member === A)!;

    expect(r(feeds([review(FR)], [tr('op0000003', reviewSrc(FR))]))).toMatchObject({ comment: FR, tr: { en: 'Superb bouchon, warm welcome.' }, tra: ['en'] });
    // The comment changed since: not attached.
    expect(r(feeds([review('Bouchon correct.')], [tr('op0000003', reviewSrc(FR))])).tr).toBeUndefined();
    // The author's own version wins.
    expect(r(feeds([review(FR, { tr: { en: 'Mine' } })], [tr('op0000003', reviewSrc(FR))])).tr).toEqual({ en: 'Mine' });
    // It lives in the translator's feed for that map (sealed to the map key like every feed): same readers.
    const body = feedBody({ map: 'AAAAAAAAAAAAAAAAAAAAAA', creator: C, member: { name: 'Bo' }, ops: [tr('op0000003', reviewSrc(FR))] });
    expect(new TextDecoder().decode(body)).toContain(`"minor":${COMMUNITY_MINOR}`);
    expect(parseFeed(body).ops[0]).toMatchObject({ t: 'tr', of: A, lang: 'en' });
    // An older reader (minor 3) skips the unknown operation (a higher minor is read leniently).
    expect(() => parseFeed(new TextEncoder().encode(new TextDecoder().decode(body).replace('"src":"', '"src":"!')))).toThrow(/bad src/);
  });
});
