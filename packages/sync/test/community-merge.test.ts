// SPDX-License-Identifier: MPL-2.0
/** Community maps: the pure parts (feed format, links, merge with attribution, moderation, duplicates). */
import { describe, expect, it, beforeAll } from 'vitest';
import { formatKey, generateRecoveryPhrase, identityFromPhrase, ready } from '@triangulair/crypto';
import { COMMUNITY_MINOR, feedBody, parseFeed, type CommunityFeed, type CommunityOp } from '../src/community/feed.ts';
import {
  checkJoinProof,
  communityIdOf,
  communityLinkFragment,
  communityMemberOwner,
  communityOfOwner,
  communityReady,
  joinProof,
  parseCommunityFragment,
} from '../src/community/link.ts';
import { communityTagForCategory, communityTagsByUse, findCommunityDuplicate, mergeCommunity } from '../src/community/merge.ts';

let C = '';
let A = '';
let B = '';
beforeAll(async () => {
  await ready();
  await communityReady();
  [C, A, B] = [0, 1, 2].map(() => identityFromPhrase(generateRecoveryPhrase()).owner) as [string, string, string];
});

const UUID = 'AAAAAAAAAAAAAAAAAAAAAA';
const LOC = (n: string) => `https://${n}.example/tl/`;
const pt = (lon: number, lat: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });
const at = (d: number) => new Date(Date.UTC(2026, 10, d, 12)).toISOString();
let n = 0;
const id = () => `op${String(++n).padStart(8, '0')}`;
const NOW = Date.UTC(2026, 11, 1);

function feed(member: string, name: string, ops: CommunityOp[], admin?: CommunityFeed['admin']): CommunityFeed {
  return { map: UUID, creator: C, member: { name }, ops, ...(admin && { admin }) };
}
const add = (p: string, name: string, d: number, extra: Partial<Extract<CommunityOp, { t: 'add' }>> = {}): CommunityOp => ({ id: id(), at: at(d), t: 'add', p, name, geom: pt(4.83, 45.76), ...extra });
const set = (p: string, f: 'name' | 'cat' | 'osm', v: string | null, d: number): CommunityOp => ({ id: id(), at: at(d), t: 'set', p, f, v } as CommunityOp);
const move = (p: string, lon: number, lat: number, d: number): CommunityOp => ({ id: id(), at: at(d), t: 'set', p, f: 'geom', v: pt(lon, lat) });
/** A review; `rating`: what an earlier version wrote (ignored since 0.9.0-beta.49). */
const review = (p: string, d: number, comment?: string, rating?: 1 | 2 | 3 | 4 | 5): CommunityOp => ({ id: id(), at: at(d), t: 'review', p, ...(comment && { comment }), ...(rating && { rating }) }) as CommunityOp;
const tag = (p: string, name: string, on: boolean, d: number): CommunityOp => ({ id: id(), at: at(d), t: 'tag', p, tag: { name }, on });

function admin(over: Partial<NonNullable<CommunityFeed['admin']>> = {}): NonNullable<CommunityFeed['admin']> {
  return { name: 'Bouchons de Lyon', keys: ['A'.repeat(43)], moderators: [], members: [{ key: A, loc: LOC('a'), at: at(1) }, { key: B, loc: LOC('b'), at: at(1) }], excluded: [], reverts: [], ...over };
}
const P1 = 'local:p1aaaaaaaa';
const P2 = 'local:p2bbbbbbbb';

describe('community feed format', () => {
  it('round-trips in its written form, strictly', () => {
    const f = feed(C, 'Admin', [add(P1, 'Daniel et Denise', 2, { cat: 'amenity=restaurant', osm: 'osm:node/42' }), tag(P1, 'Bouchon', true, 2), review(P1, 3, 'Superbe'), set(P1, 'osm', null, 4)], admin());
    const body = feedBody(f);
    expect(parseFeed(body)).toEqual(f);
    // A rating of an earlier version: read, ignored, never written back.
    const old = new TextDecoder().decode(body).replace('"comment":"Superbe"', '"comment":"Superbe","rating":5');
    expect(JSON.stringify(parseFeed(new TextEncoder().encode(old)))).not.toContain('rating');
    expect(new TextDecoder().decode(feedBody(feed(C, 'Admin', [review(P1, 3, 'Superbe', 5)])))).not.toContain('rating');
    const text = new TextDecoder().decode(body);
    expect(() => parseFeed(new TextEncoder().encode(text.replace('"Admin"', '"Ad\u202emin"')))).toThrow(/control/);
    expect(() => parseFeed(new TextEncoder().encode(text.replace('"ops":', '"extra":1,"ops":')))).toThrow(/unknown field/);
    expect(() => parseFeed(new TextEncoder().encode(text.replace('[4.83,45.76]', '[400,45.76]')))).toThrow(/geometry/);
    expect(() => parseFeed(new TextEncoder().encode(text.replace(P1, 'osm:node/1')))).toThrow(/local place id/);
    // A newer minor: unknown fields and operations are ignored.
    const newer = text.replace(`"version":1,"minor":${COMMUNITY_MINOR}}`, `"version":1,"minor":${COMMUNITY_MINOR + 1}}`).replace('"ops":[', '"future":true,"ops":[{"id":"zzzzzzzzzz","at":"2026-11-01T00:00:00.000Z","t":"photo","p":"local:p1aaaaaaaa"},');
    expect(parseFeed(new TextEncoder().encode(newer)).ops).toHaveLength(4);
  });

  it('minor 4: a review carries its versions in other languages (automatic ones marked); older readers ignore them', () => {
    const r = { id: id(), at: at(3), t: 'review', p: P1, comment: 'Superbe bouchon, accueil chaleureux.', lang: 'fr', tr: { en: 'Superb bouchon, warm welcome.' }, tra: ['en'] } as CommunityOp;
    const f = feed(C, 'Al', [add(P1, 'Daniel et Denise', 2), r]);
    const body = feedBody(f);
    const text = new TextDecoder().decode(body);
    expect(COMMUNITY_MINOR).toBe(4);
    expect(text).toContain('"tr":{"en":"Superb bouchon, warm welcome."},"tra":["en"]');
    expect(parseFeed(body)).toEqual(f);
    // A minor-3 feed (no versions) still reads, strictly.
    const minor3 = text.replace('"minor":4', '"minor":3').replace(',"tr":{"en":"Superb bouchon, warm welcome."},"tra":["en"]', '');
    expect((parseFeed(new TextEncoder().encode(minor3)).ops[1] as Extract<CommunityOp, { t: 'review' }>).tr).toBeUndefined();
    // An app of minor 3 reads a minor-4 feed leniently: the unknown keys are ignored, the comment is the original.
    expect(() => parseFeed(new TextEncoder().encode(text.replace('"tra":["en"]', '"tra":["de"]')))).toThrow(/bad tra/);
    expect(() => parseFeed(new TextEncoder().encode(text.replace('"tr":{"en"', '"tr":{"EN"')))).toThrow(/bad tr/);
    // Merged: the review shows its versions; a later review without them (an edit) drops them.
    const merged = mergeCommunity({ creator: C, feeds: new Map([[C, f]]), now: NOW });
    expect(merged.places.get(P1)!.reviews[0]).toMatchObject({ comment: 'Superbe bouchon, accueil chaleureux.', tr: { en: 'Superb bouchon, warm welcome.' }, tra: ['en'] });
    const edited = feed(C, 'Al', [add(P1, 'Daniel et Denise', 2), r, review(P1, 4, 'Superbe bouchon.')]);
    expect(mergeCommunity({ creator: C, feeds: new Map([[C, edited]]), now: NOW }).places.get(P1)!.reviews[0]!.tr).toBeUndefined();
    // Versions without a comment are not written.
    expect(new TextDecoder().decode(feedBody(feed(A, 'Al', [{ id: id(), at: at(3), t: 'review', p: P1, fav: 'love', tr: { en: 'x' } } as CommunityOp])))).not.toContain('"tr"');
  });

  it('refuses duplicate operation ids and over-long pseudonyms', () => {
    const op = add(P1, 'X', 2);
    const text = new TextDecoder().decode(feedBody(feed(A, 'Al', [op, { ...op, name: 'Y' } as CommunityOp])));
    expect(() => parseFeed(new TextEncoder().encode(text))).toThrow(/duplicate/);
    const long = new TextDecoder().decode(feedBody(feed(A, 'Al', []))).replace('"Al"', `"${'x'.repeat(61)}"`);
    expect(() => parseFeed(new TextEncoder().encode(long))).toThrow(/pseudonym/);
  });
});

describe('community links', () => {
  it('map link and join request round-trip; the proof binds the current key', () => {
    const secret = new Uint8Array(32).fill(7);
    const map = { kind: 'map' as const, creator: C, uuid: UUID, secret, location: LOC('c') };
    expect(parseCommunityFragment(communityLinkFragment(map))).toEqual(map);
    const mapId = communityIdOf(C, UUID);
    const proof = joinProof(secret, mapId, A, LOC('a'));
    const req = { kind: 'join' as const, uuid: UUID, creator: C, member: A, proof, location: LOC('a') };
    const back = parseCommunityFragment(communityLinkFragment(req));
    expect(back).toEqual(req);
    expect(checkJoinProof(req, secret)).toBe(true);
    expect(checkJoinProof(req, new Uint8Array(32).fill(8))).toBe(false); // a newer link: refused
    expect(checkJoinProof({ ...req, location: LOC('evil') }, secret)).toBe(false);
    expect(communityLinkFragment(map).length).toBeLessThan(200);
  });

  it('owner ids of the map and its contributors', () => {
    const mapId = communityIdOf(C, UUID);
    expect(mapId).toMatch(/^community:[A-Za-z0-9_-]{22}$/);
    const m = communityMemberOwner(mapId, A);
    expect(communityOfOwner(m)).toBe(mapId);
    expect(communityOfOwner(mapId)).toBe(mapId);
    expect(communityOfOwner('list:AAAAAAAAAAAAAAAAAAAAAA')).toBeNull();
    expect(communityMemberOwner(mapId, B)).not.toBe(m);
  });
});

describe('merge with attribution', () => {
  it('merges everyone, last writer wins per field, reviews per author, history attributed', () => {
    const feeds = new Map([
      [C, feed(C, 'Admin', [add(P1, 'Chez Lili', 2), tag(P1, 'Bouchon', true, 2)], admin())],
      [A, feed(A, 'Alice', [set(P1, 'name', 'Chez Lily', 3), review(P1, 3, 'Très bon', 4), move(P1, 4.84, 45.77, 5)])],
      [B, feed(B, 'Bob', [set(P1, 'name', 'Chez Lili & Co', 4), review(P1, 4, undefined, 2), tag(P1, 'bouchon', false, 6), tag(P1, 'Terrasse', true, 6)])],
    ]);
    const s = mergeCommunity({ creator: C, feeds, now: NOW });
    expect(s.name).toBe('Bouchons de Lyon');
    const p = s.places.get(P1)!;
    expect(p.name).toBe('Chez Lili & Co');
    expect(p.geom).toEqual(pt(4.84, 45.77));
    expect(p.tags.map((t) => t.name)).toEqual(['Terrasse']);
    expect(p.created).toEqual({ at: at(2), by: C });
    expect(p.updated).toEqual({ at: at(6), by: B });
    // Bob's rating alone (an earlier version) is no review; ratings are ignored.
    expect(p.reviews.map((r) => [r.name, r.comment])).toEqual([['Alice', 'Très bon']]);
    expect(p.reviews[0]).not.toHaveProperty('rating');
    const h = s.history.get(P1)!;
    expect(h.map((e) => [e.name, e.action, e.detail])).toEqual([
      ['Admin', 'add', 'Chez Lili'],
      ['Admin', 'tag-on', 'Bouchon'],
      ['Alice', 'name', 'Chez Lily'],
      ['Alice', 'review', undefined],
      ['Bob', 'name', 'Chez Lili & Co'],
      ['Bob', 'review', undefined],
      ['Alice', 'geom', undefined],
      ['Bob', 'tag-off', 'bouchon'],
      ['Bob', 'tag-on', 'Terrasse'],
    ]);
    expect(s.members.map((m) => [m.name, m.role])).toEqual([['Admin', 'creator'], ['Alice', 'member'], ['Bob', 'member']]);
  });

  it('is deterministic whatever the order of the feeds', () => {
    const fs: [string, CommunityFeed][] = [
      [C, feed(C, 'Admin', [add(P1, 'A', 2)], admin())],
      [A, feed(A, 'Alice', [set(P1, 'name', 'From Alice', 3)])],
      [B, feed(B, 'Bob', [set(P1, 'name', 'From Bob', 3)])], // same date: ties broken by author key
    ];
    const one = mergeCommunity({ creator: C, feeds: new Map(fs), now: NOW });
    const two = mergeCommunity({ creator: C, feeds: new Map([...fs].reverse()), now: NOW });
    expect(one.places.get(P1)!.name).toBe(two.places.get(P1)!.name);
    expect(one.places.get(P1)!.name).toBe(A > B ? 'From Alice' : 'From Bob');
  });

  it('ignores contributors nobody admitted (except in their own view) and operations far in the future', () => {
    const D = formatKey('ed25519', new Uint8Array(32).fill(9));
    const feeds = new Map([
      [C, feed(C, 'Admin', [add(P1, 'Lili', 2)], admin())],
      [D, feed(D, 'Dan', [add(P2, 'Spam', 3), set(P1, 'name', 'Spam', 3)])],
      [A, feed(A, 'Alice', [{ ...set(P1, 'name', 'Future', 3), at: new Date(NOW + 2 * 86400_000).toISOString() }])],
    ]);
    const s = mergeCommunity({ creator: C, feeds, now: NOW });
    expect([...s.places.keys()]).toEqual([P1]);
    expect(s.places.get(P1)!.name).toBe('Lili');
    expect(s.members.find((m) => m.key === D)!.role).toBe('pending');
    expect(s.history.get(P1)!.find((e) => e.by === A)!.ignored).toBe('future');
    const mine = mergeCommunity({ creator: C, feeds, now: NOW, me: D });
    expect([...mine.places.keys()].sort()).toEqual([P1, P2]);
  });
});

describe('moderation', () => {
  const base = () => [
    [C, feed(C, 'Admin', [add(P1, 'Lili', 2)])],
    [A, feed(A, 'Alice', [add(P2, 'Alice place', 3), set(P1, 'name', 'Alice name', 4), review(P1, 4, 'ok', 3), set(P1, 'name', 'Alice later', 10), review(P2, 10, 'mine', 5)])],
    [B, feed(B, 'Bob', [review(P2, 5, 'good', 4), set(P1, 'name', 'Bob name', 6)])],
  ] as [string, CommunityFeed][];
  const withAdmin = (a: NonNullable<CommunityFeed['admin']>) => new Map(base().map(([k, f]) => [k, k === C ? { ...f, admin: a } : f]));

  it('revert since a date: later operations ignored, places back to their earlier state, history kept', () => {
    const s = mergeCommunity({ creator: C, feeds: withAdmin(admin({ reverts: [{ id: 'rule0001', key: A, since: at(8), at: at(11) }] })), now: NOW });
    expect(s.places.get(P1)!.name).toBe('Bob name');
    expect(s.places.get(P2)!.reviews.find((r) => r.member === A)).toBeUndefined();
    expect(s.history.get(P1)!.find((e) => e.detail === 'Alice later')!.ignored).toBe('reverted');
    expect(s.history.get(P1)!.find((e) => e.detail === 'Alice name')!.ignored).toBeUndefined();
  });

  it('revert of everything: their additions are hidden with what others wrote on them; lifting restores', () => {
    const rule = { id: 'rule0002', key: A, at: at(11) };
    const s = mergeCommunity({ creator: C, feeds: withAdmin(admin({ reverts: [rule] })), now: NOW });
    expect([...s.places.keys()]).toEqual([P1]);
    expect(s.places.get(P1)!.name).toBe('Bob name');
    const back = mergeCommunity({ creator: C, feeds: withAdmin(admin({ reverts: [{ ...rule, lifted: at(12) }] })), now: NOW });
    expect([...back.places.keys()].sort()).toEqual([P1, P2]);
    expect(back.places.get(P1)!.name).toBe('Alice later');
    expect(back.members.find((m) => m.key === A)!.reverts).toHaveLength(1);
  });

  it('exclusion: every write of the excluded contributor is ignored; a moderator cannot exclude the creator or a moderator', () => {
    const s = mergeCommunity({ creator: C, feeds: withAdmin(admin({ excluded: [{ key: B, at: at(7) }] })), now: NOW });
    expect(s.places.get(P1)!.name).toBe('Alice later');
    expect(s.places.get(P2)!.reviews.map((r) => r.member)).toEqual([A]);
    expect(s.members.find((m) => m.key === B)!.role).toBe('excluded');
    // Alice moderator: she can exclude Bob, not the creator; Bob (excluded) cannot act.
    const feeds = withAdmin(admin({ moderators: [{ key: A, loc: LOC('a'), at: at(1) }] }));
    feeds.set(A, { ...feeds.get(A)!, admin: { members: [], excluded: [{ key: C, at: at(7) }, { key: B, at: at(7) }], reverts: [] } });
    const m = mergeCommunity({ creator: C, feeds, now: NOW });
    expect(m.members.find((x) => x.key === C)!.role).toBe('creator');
    expect(m.members.find((x) => x.key === A)!.role).toBe('moderator');
    expect(m.members.find((x) => x.key === B)!.role).toBe('excluded');
    // Once Alice is no longer a moderator, her exclusion no longer counts.
    const after = withAdmin(admin());
    after.set(A, feeds.get(A)!);
    expect(mergeCommunity({ creator: C, feeds: after, now: NOW }).members.find((x) => x.key === B)!.role).toBe('member');
  });

  it('a moderator admits contributors; the creator excluding a moderator removes them', () => {
    const D = formatKey('ed25519', new Uint8Array(32).fill(5));
    const feeds = new Map<string, CommunityFeed>([
      [C, feed(C, 'Admin', [add(P1, 'Lili', 2)], admin({ members: [], moderators: [{ key: A, loc: LOC('a'), at: at(1) }] }))],
      [A, feed(A, 'Alice', [], { members: [{ key: D, loc: LOC('d'), at: at(2) }], excluded: [], reverts: [] })],
      [D, feed(D, 'Dan', [set(P1, 'name', 'Dan', 3)])],
    ]);
    const s = mergeCommunity({ creator: C, feeds, now: NOW });
    expect(s.members.find((m) => m.key === D)).toMatchObject({ role: 'member', admittedBy: A, loc: LOC('d') });
    expect(s.places.get(P1)!.name).toBe('Dan');
    feeds.set(C, { ...feeds.get(C)!, admin: { ...feeds.get(C)!.admin!, excluded: [{ key: A, at: at(4) }] } });
    const x = mergeCommunity({ creator: C, feeds, now: NOW });
    expect(x.members.find((m) => m.key === A)!.role).toBe('excluded');
    expect(x.members.find((m) => m.key === D)!.role).toBe('pending');
  });
});

describe('duplicates', () => {
  const feeds = () => new Map([[C, feed(C, 'Admin', [add(P1, 'Le Bouchon des Filles', 2, { osm: 'osm:node/7' }), add(P2, 'Café Comptoir', 2, { geom: pt(4.8301, 45.7601) })], admin())]]);
  it('same OSM object, or within 50 m with a similar name (the import rule)', () => {
    const places = [...mergeCommunity({ creator: C, feeds: feeds(), now: NOW }).places.values()];
    expect(findCommunityDuplicate(places, { name: 'Anything', lat: 48, lon: 2, osm: 'osm:node/7' })?.place.p).toBe(P1);
    expect(findCommunityDuplicate(places, { name: 'Cafe Comptoir', lat: 45.7602, lon: 4.8302 })?.place.p).toBe(P2);
    expect(findCommunityDuplicate(places, { name: 'Boulangerie Paul', lat: 45.7602, lon: 4.8302 })).toBeNull();
    expect(findCommunityDuplicate(places, { name: 'Café Comptoir', lat: 45.77, lon: 4.84 })).toBeNull(); // 1.3 km away
    expect(findCommunityDuplicate(places, { name: 'Le Bouchon des Filles', lat: 45.76, lon: 4.83, osm: 'osm:node/8' })).toBeNull(); // another OSM object
  });
});

describe('category, coup de cœur / to test, link and status (minor 2)', () => {
  const fav = (p: string, d: number, f: 'love' | 'try', comment?: string, g?: string): CommunityOp => ({ id: id(), at: at(d), t: 'review', p, fav: f, ...(comment && { comment }), ...(g && { g }) });
  const info = (p: string, f: 'url' | 'status', v: string | null, d: number): CommunityOp => ({ id: id(), at: at(d), t: 'info', p, f, v } as CommunityOp);
  const ctag = (p: string, name: string, d: number, color?: string, icon?: string): CommunityOp => ({ id: id(), at: at(d), t: 'tag', p, tag: { name, ...(color && { color }), ...(icon && { icon }) }, on: true });

  it('round-trips the new fields; an earlier reader would skip them (lenient on a higher minor)', () => {
    const f = feed(C, 'Admin', [add(P1, 'Lili', 2, { url: 'https://lili.example/', status: 'temp' }), fav(P1, 3, 'love'), info(P1, 'status', null, 4), info(P1, 'url', 'https://maps.google.com/?cid=1', 5)], admin());
    const body = feedBody(f);
    expect(new TextDecoder().decode(body)).toContain(`"minor":${COMMUNITY_MINOR}`);
    expect(parseFeed(body)).toEqual(f);
    const text = new TextDecoder().decode(body);
    expect(() => parseFeed(new TextEncoder().encode(text.replace('"fav":"love"', '"fav":"meh"')))).toThrow(/fav/);
    expect(() => parseFeed(new TextEncoder().encode(text.replace('https://lili.example/', 'javascript:alert(1)')))).toThrow(/url/);
    expect(() => parseFeed(new TextEncoder().encode(text.replace('"status":"temp"', '"status":"gone"')))).toThrow(/status/);
    // A later minor: an unknown `info` field is skipped, not refused.
    const newer = text.replace(`"minor":${COMMUNITY_MINOR}`, `"minor":${COMMUNITY_MINOR + 1}`).replace('"f":"url"', '"f":"phone"');
    expect(parseFeed(new TextEncoder().encode(newer)).ops).toHaveLength(3);
  });

  it('merges opinions per contributor (counts), a review with only an opinion, link and status last writer wins', () => {
    const feeds = new Map<string, CommunityFeed>([
      [C, feed(C, 'Admin', [add(P1, 'Lili', 2, { url: 'https://a.example/' }), fav(P1, 3, 'love', 'Top'), fav(P1, 4, 'love', undefined, 'Zoé')], admin())],
      [A, feed(A, 'Alice', [fav(P1, 3, 'try'), info(P1, 'status', 'closed', 5)])],
      [B, feed(B, 'Bob', [fav(P1, 3, 'love'), review(P1, 6, 'Plus d’avis')])],
    ]);
    const pl = mergeCommunity({ creator: C, feeds, now: NOW }).places.get(P1)!;
    expect(pl.favs).toEqual({ love: 2, try: 1 });
    expect(pl.reviews.find((r) => r.name === 'Alice')).toMatchObject({ fav: 'try' });
    expect(pl.reviews.find((r) => r.name === 'Bob')!.fav).toBeUndefined(); // his latest review has no opinion
    expect(pl.reviews.find((r) => r.name === 'Zoé')).toMatchObject({ guest: true, fav: 'love' });
    expect(pl.url).toBe('https://a.example/');
    expect(pl.status).toBe('closed');
  });

  it("the map's categories, most used first, and the tag for an OSM category", () => {
    const P3 = 'local:p3cccccccc';
    const feeds = new Map<string, CommunityFeed>([
      [C, feed(C, 'Admin', [
        add(P1, 'A', 2, { cat: 'amenity=cafe' }), ctag(P1, 'Café', 2, '#AA0000', 'coffee'),
        add(P2, 'B', 2, { cat: 'amenity=cafe' }), ctag(P2, 'café', 2), ctag(P2, 'Brunch', 2, '#00AA00'),
        add(P3, 'C', 2, { cat: 'amenity=bar' }), ctag(P3, 'Bar', 2),
      ], admin())],
    ]);
    const places = [...mergeCommunity({ creator: C, feeds, now: NOW }).places.values()];
    const tags = communityTagsByUse(places);
    expect(tags.map((t) => [t.name, t.count])).toEqual([['Café', 2], ['Bar', 1], ['Brunch', 1]]);
    expect(tags[0]).toMatchObject({ color: '#AA0000', icon: 'coffee' });
    expect(communityTagForCategory(places, 'amenity=cafe')).toEqual({ name: 'Café', color: '#AA0000', icon: 'coffee' });
    expect(communityTagForCategory(places, 'shop=bakery')).toBeNull();
  });
});
