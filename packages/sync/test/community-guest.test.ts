// SPDX-License-Identifier: MPL-2.0
/**
 * Suggestions without an account on a community map (community/guest.ts): a visitor of the public
 * page seals a suggestion to the creator's and moderators' guest inboxes, edits or withdraws it with
 * the token their browser keeps, and the creator or a moderator accepts (operations of their own feed,
 * marked with the visitor's pseudonym), edits then accepts, or refuses. Uploads to a drop are
 * simulated by writing the sealed file into the owner's inbox folder (what the drop does).
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ready } from '@triangulair/crypto';
import { communityReady, parseCommunityFragment } from '../src/community/link.ts';
import { checkGuestDetails, guestHasCategory, guestTags, mapGuestOther, newGuestInbox, newGuestTicket, openGuestMessage, guestKeyPair, sealGuestMessage, type GuestMessage } from '../src/community/guest.ts';
import { inboxPrefix, newInboxFile, SuggestionError, type Suggestion } from '../src/personal-links.ts';
import { readCommunityByLink } from '../src/community/service.ts';
import { parseFeed } from '../src/community/feed.ts';
import { addDevice, makeUser, World, type Device } from './helpers.ts';

beforeAll(async () => {
  await ready();
  await communityReady();
});

let clock = Date.UTC(2026, 11, 1, 9);
const now = () => new Date(clock);
const tick = (m = 1) => (clock += m * 60_000);

async function sync(...ds: Device[]) {
  for (const d of ds) {
    const r = await d.engine.sync();
    expect(r.problems.filter((p) => p.about === 'own')).toEqual([]);
  }
}

describe('suggestions without an account', () => {
  let world: World;
  let c: Device;
  let a: Device;
  let mapId: string;
  let link: string;
  let uuid: string;
  const place = (name: string, from = 'Zoé', extra: Partial<Suggestion> = {}): Suggestion => ({ v: 1, kind: 'place', name, lat: 45.76, lon: 4.83, from, at: '2026-12-01', ...extra }) as Suggestion;

  /** What the visitor's page does: one sealed file per inbox, dropped there. */
  async function drop(owner: Device, inbox: string, m: GuestMessage) {
    tick();
    const g = owner.engine.communities.local(mapId)!.guest!;
    await owner.user.storage.put(inboxPrefix(g.id) + newInboxFile(clock), sealGuestMessage(m, inbox));
  }
  const inboxesOf = async () => (await readCommunityByLink(link, { readAdapter: (l) => world.readAdapter(l), now })).state.guests;

  beforeEach(async () => {
    clock = Date.UTC(2026, 11, 1, 9);
    world = new World();
    c = addDevice(world, makeUser(world, 'creator'), { now });
    a = addDevice(world, makeUser(world, 'alice'), { now });
    await sync(c, a);
    mapId = await c.engine.communities.create('Bouchons', 'Admin');
    link = c.engine.communities.linkOf(mapId);
    uuid = (parseCommunityFragment(link) as { uuid: string }).uuid;
    expect(c.engine.communities.needsGuestInbox(mapId)).toBe(true);
    c.engine.communities.setGuestInbox(mapId, newGuestInbox());
    expect(c.engine.communities.needsGuestInbox(mapId)).toBe(false);
    await sync(c);
  });

  it('seals, edits with the token, withdraws, and the creator accepts under the pseudonym', async () => {
    const g = await inboxesOf();
    expect(g.on).toBe(true);
    expect(g.inboxes.map((x) => x.member)).toEqual([c.user.owner]);
    const inbox = g.inboxes[0]!.inbox;

    // Sealed: only the inbox key opens it, and only for this map.
    const t1 = newGuestTicket();
    const m1: GuestMessage = { v: 1, map: uuid, ...t1, op: 'new', s: place('Chez Léon') };
    const sealed = sealGuestMessage(m1, inbox);
    const mine = guestKeyPair(c.engine.communities.local(mapId)!.guest!.secret);
    expect(openGuestMessage(sealed, mine, uuid).s).toMatchObject({ name: 'Chez Léon', from: 'Zoé' });
    expect(() => openGuestMessage(sealed, guestKeyPair(newGuestInbox().secret), uuid)).toThrow(SuggestionError);
    expect(() => openGuestMessage(sealed, mine, 'A'.repeat(22))).toThrow(/notForMe/);
    // A pseudonym is required, and a place needs its position.
    expect(() => sealGuestMessage({ ...m1, s: place('X', '') }, inbox)).toThrow(/invalid/);
    expect(() => sealGuestMessage({ ...m1, s: { v: 1, kind: 'place', name: 'X', from: 'Zoé', at: '2026-12-01' } }, inbox)).toThrow(/invalid/);

    await drop(c, inbox, m1);
    // An edit with the right token replaces it; one with another token is ignored (and deleted).
    await drop(c, inbox, { v: 1, map: uuid, ...t1, op: 'edit', s: place('Chez Léon (Croix-Rousse)', 'Zoé', { text: 'Le meilleur gratin' }) });
    await drop(c, inbox, { v: 1, map: uuid, sid: t1.sid, tok: newGuestTicket().tok, op: 'edit', s: place('SPAM') });
    // A second suggestion, withdrawn by its visitor.
    const t2 = newGuestTicket();
    await drop(c, inbox, { v: 1, map: uuid, ...t2, op: 'new', s: place('Oups') });
    await drop(c, inbox, { v: 1, map: uuid, ...t2, op: 'withdraw' });
    // A forged withdrawal of the first one does nothing.
    await drop(c, inbox, { v: 1, map: uuid, sid: t1.sid, tok: t2.tok, op: 'withdraw' });

    const [r] = await c.engine.readGuestSuggestions(mapId);
    expect(r!.pending).toHaveLength(1);
    const p = r!.pending[0]!;
    expect(p).toMatchObject({ sid: t1.sid, edited: true, suggestion: { name: 'Chez Léon (Croix-Rousse)', text: 'Le meilleur gratin', from: 'Zoé' } });
    expect(p.files).toHaveLength(2);
    // Withdrawn and forged files are gone from the inbox.
    expect(await c.user.storage.list(inboxPrefix(c.engine.communities.local(mapId)!.guest!.id))).toHaveLength(2);

    // Edit then accept: the place and the comment go into my feed, marked with the pseudonym.
    const res = c.engine.communities.acceptGuest(mapId, p.sid, { ...p.suggestion, text: 'Le meilleur gratin dauphinois' } as Suggestion);
    expect(res.merged).toBe(false);
    await c.engine.dropGuestSuggestion(mapId, p.files);
    await sync(c);
    expect((await c.engine.readGuestSuggestions(mapId))[0]!.pending).toEqual([]);

    const pub = await readCommunityByLink(link, { readAdapter: (l) => world.readAdapter(l), now });
    const pl = pub.state.places.get(res.p)!;
    expect(pl.name).toBe('Chez Léon (Croix-Rousse)');
    expect(pl.created.by).toBe(c.user.owner);
    expect(pl.reviews).toEqual([expect.objectContaining({ member: c.user.owner, name: 'Zoé', guest: true, comment: 'Le meilleur gratin dauphinois' })]);
    expect(pub.recent.map((e) => `${e.name}:${e.action}${e.guest ? ':guest' : ''}`)).toEqual(['Zoé:review:guest', 'Zoé:add:guest']);
    // The visitor's page sees it as processed.
    expect(pub.state.guests.done).toContain(t1.sid);

    // A comment on that place: the creator's own review and the visitor's coexist.
    c.engine.communities.review(mapId, res.p, { comment: 'Validé' });
    const t3 = newGuestTicket();
    c.engine.communities.acceptGuest(mapId, t3.sid, { v: 1, kind: 'comment', place: res.p, text: 'Fermé le lundi', from: 'Marc', at: '2026-12-01' });
    const reviews = c.engine.communities.view(mapId).places.get(res.p)!.reviews.map((x) => `${x.name}${x.guest ? '*' : ''}:${x.comment}`);
    expect(reviews.sort()).toEqual(['Admin:Validé', 'Marc*:Fermé le lundi', 'Zoé*:Le meilleur gratin dauphinois']);
    // The same place suggested again: the note becomes a review of the existing place.
    expect(c.engine.communities.acceptGuest(mapId, newGuestTicket().sid, place('Chez Leon (Croix-Rousse)', 'Ana', { text: 'Top' }))).toEqual({ p: res.p, merged: true });
  });

  it('category, coup de cœur / to test, link and status: sealed, read, edited then accepted, « Autre » mapped', async () => {
    // The map already has a tag (as the map shows it: colour and icon).
    const first = c.engine.communities.addPlace(mapId, { name: 'Le Comptoir', geometry: { type: 'Point', coordinates: [4.84, 45.77] }, category: 'amenity=cafe', tags: [{ name: 'Café', color: '#AA5500', icon: 'coffee' }] });
    expect(first).toMatch(/^local:/);
    await sync(c);
    const inbox = (await inboxesOf()).inboxes[0]!.inbox;
    const t1 = newGuestTicket();
    const x = { tags: [{ name: 'café' }], other: 'Salon de thé', fav: 'love' as const, status: 'temp' as const, osm: 'osm:node/99', cat: 'amenity=cafe' };
    const m1: GuestMessage = { v: 1, map: uuid, ...t1, op: 'new', s: place('Chez Rose', 'Zoé', { url: 'https://rose.example/', text: 'Délicieux' }), x };
    // Sealed with its details, read back cleaned (junk dropped).
    const mine = guestKeyPair(c.engine.communities.local(mapId)!.guest!.secret);
    expect(openGuestMessage(sealGuestMessage(m1, inbox), mine, uuid).x).toEqual(x);
    expect(checkGuestDetails({ fav: 'meh', status: 'gone', osm: 'nope', cat: 'x', other: '  ', tags: [{ name: '' }] })).toBeNull();
    expect(guestHasCategory(x)).toBe(true);
    expect(guestHasCategory({ fav: 'love' })).toBe(false);
    await drop(c, inbox, m1);
    const [r] = await c.engine.readGuestSuggestions(mapId);
    const p = r!.pending[0]!;
    expect(p.details).toEqual(x);

    // « Autre » mapped by the moderator to a tag of the map, or kept as a new tag.
    const mapTags = [{ name: 'Café', color: '#AA5500', icon: 'coffee' }, { name: 'Thé', parent: 'Boissons' }];
    expect(guestTags(mapGuestOther(x, { name: 'Thé', parent: 'Boissons' }), mapTags)).toEqual([{ name: 'Café', color: '#AA5500', icon: 'coffee' }, { name: 'Thé', parent: 'Boissons' }]);
    expect(guestTags(x, mapTags)).toEqual([{ name: 'Café', color: '#AA5500', icon: 'coffee' }, { name: 'Salon de thé' }]);
    expect(mapGuestOther({ other: 'Café' }, null).tags).toEqual([{ name: 'Café' }]);

    // Edit then accept: « Autre » kept as a new tag, opinion changed to "to test".
    const edited = { ...mapGuestOther(p.details!, null), fav: 'try' as const };
    const res = c.engine.communities.acceptGuest(mapId, p.sid, p.suggestion, edited);
    expect(res.merged).toBe(false);
    await sync(c);
    const pub = await readCommunityByLink(link, { readAdapter: (l) => world.readAdapter(l), now });
    const pl = pub.state.places.get(res.p)!;
    expect(pl).toMatchObject({ name: 'Chez Rose', cat: 'amenity=cafe', osm: 'osm:node/99', url: 'https://rose.example/', status: 'temp', favs: { love: 0, try: 1 } });
    expect(pl.tags).toEqual([{ name: 'Café', color: '#AA5500', icon: 'coffee' }, { name: 'Salon de thé' }]);
    expect(pl.reviews).toEqual([expect.objectContaining({ name: 'Zoé', guest: true, comment: 'Délicieux', fav: 'try' })]);

    // A comment with only a coup de cœur and a closure report: a review with the opinion, the status set.
    c.engine.communities.acceptGuest(mapId, newGuestTicket().sid, { v: 1, kind: 'comment', place: res.p, text: '', from: 'Marc', at: '2026-12-01' } as unknown as Suggestion, { fav: 'love', status: 'closed' });
    const after = c.engine.communities.view(mapId).places.get(res.p)!;
    expect(after.favs).toEqual({ love: 1, try: 1 });
    expect(after.status).toBe('closed');
  });

  it('moderators get a copy; a suggestion processed by one is dropped by the others; refusing; turning it off', async () => {
    await a.engine.communities.subscribe(link);
    const req = await a.engine.communities.join(mapId, 'Alice');
    await c.engine.communities.acceptJoin(req);
    await sync(c, a);
    await a.engine.communities.read(mapId);
    c.engine.communities.setModerator(mapId, a.user.owner, true);
    await sync(c);
    await a.engine.communities.read(mapId);
    expect(a.engine.communities.needsGuestInbox(mapId)).toBe(true);
    a.engine.communities.setGuestInbox(mapId, newGuestInbox());
    await sync(a);

    const g = await inboxesOf();
    expect(g.inboxes.map((x) => x.member).sort()).toEqual([c.user.owner, a.user.owner].sort());
    const ibC = g.inboxes.find((x) => x.member === c.user.owner)!.inbox;
    const ibA = g.inboxes.find((x) => x.member === a.user.owner)!.inbox;
    const t = newGuestTicket();
    const m: GuestMessage = { v: 1, map: uuid, ...t, op: 'new', s: place('Le Bouchon des Filles') };
    await drop(c, ibC, m);
    await drop(a, ibA, m);
    const t2 = newGuestTicket();
    await drop(c, ibC, { v: 1, map: uuid, ...t2, op: 'new', s: place('Pub') });
    await drop(a, ibA, { v: 1, map: uuid, ...t2, op: 'new', s: place('Pub') });

    // Alice (moderator) refuses one and accepts the other; the creator's copies go at the next read.
    const [ra] = await a.engine.readGuestSuggestions(mapId);
    expect(ra!.pending.map((x) => x.suggestion.kind === 'place' && x.suggestion.name).sort()).toEqual(['Le Bouchon des Filles', 'Pub']);
    const pub = ra!.pending.find((x) => x.sid === t2.sid)!;
    a.engine.communities.guestDone(mapId, pub.sid);
    await a.engine.dropGuestSuggestion(mapId, pub.files);
    const ok = ra!.pending.find((x) => x.sid === t.sid)!;
    const { p } = a.engine.communities.acceptGuest(mapId, ok.sid, ok.suggestion);
    await a.engine.dropGuestSuggestion(mapId, ok.files);
    await sync(a);
    await c.engine.communities.read(mapId);
    expect((await c.engine.readGuestSuggestions(mapId))[0]!.pending).toEqual([]);
    expect(c.engine.communities.view(mapId).places.get(p)?.reviews).toEqual([]);
    expect(c.engine.communities.history(mapId, p)[0]).toMatchObject({ name: 'Zoé', guest: true, by: a.user.owner });

    // The feed carries the inbox, the drop-less key and the done list; nothing else of the visitor.
    const own = parseFeed(c.engine.communities.packs().find((x) => x.map === mapId)!.body);
    expect(own.member.guest?.inbox).toMatch(/^x25519:/);

    // The creator turns them off: the public page offers nothing, moderators make no inbox.
    c.engine.communities.setGuestsOn(mapId, false);
    expect(() => a.engine.communities.setGuestsOn(mapId, true)).toThrow(/only the creator/);
    await sync(c);
    expect((await inboxesOf()).on).toBe(false);
    await a.engine.communities.read(mapId);
    expect(a.engine.communities.view(mapId).guests.on).toBe(false);
    c.engine.communities.setGuestsOn(mapId, true);
    await sync(c);
    expect((await inboxesOf()).on).toBe(true);
  });

  it('only the creator and moderators accept', async () => {
    await a.engine.communities.subscribe(link);
    expect(() => a.engine.communities.acceptGuest(mapId, newGuestTicket().sid, place('X'))).toThrow(/only the creator or a moderator/);
    expect(a.engine.communities.needsGuestInbox(mapId)).toBe(false);
  });
});
