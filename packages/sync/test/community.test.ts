// SPDX-License-Identifier: MPL-2.0
/**
 * Community maps end to end on simulated storages (spec "Community maps"): a creator, two
 * contributors (one of them excluded later), a subscriber without storage and a late joiner, each
 * with their own identity and storage, through real engines (feeds sealed, signed indexes,
 * publications, reads, projection into the cache).
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateRecoveryPhrase, generateX25519KeyPair, identityFromPhrase, issueDeviceCert, issueSharingCert, devicePublicKeys, generateDeviceKeys, ready, signIndex, type SignedIndex } from '@triangulair/crypto';
import { MemoryAdapter } from '@triangulair/storage';
import { CommunityError } from '../src/community/service.ts';
import { communityMemberOwner, communityReady, mapKeyPair, parseCommunityFragment } from '../src/community/link.ts';
import { openPack } from '@triangulair/crypto';
import { decodePayload } from '../src/payload.ts';
import { indexOf } from './helpers.ts';
import { addDevice, makeUser, World, type Device } from './helpers.ts';

beforeAll(async () => {
  await ready();
  await communityReady();
});

let clock = Date.UTC(2026, 10, 1, 9);
const now = () => new Date(clock);
const tick = (h = 1) => (clock += h * 3600_000);

const POINT = (lon: number, lat: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });

/** Saves of an owner in a device's cache: place id → { name, comment }. */
function cached(d: Device, owner: string): Map<string, { name: string; comment: string }> {
  const rows = d.store.repo.db.all<{ place_id: string; snap: string | null; comment: string }>(
    `SELECT place_id, place_snapshot AS snap, comment FROM saves WHERE owner_id = ? ORDER BY place_id`,
    [owner],
  );
  return new Map(rows.map((r) => [r.place_id, { name: r.snap ? (JSON.parse(r.snap) as { name: string }).name : '', comment: r.comment }]));
}

async function sync(...ds: Device[]) {
  for (const d of ds) {
    const r = await d.engine.sync();
    expect(r.problems.filter((p) => p.about === 'own')).toEqual([]);
  }
}

describe('community maps between several identities', () => {
  let world: World;
  let c: Device;
  let a: Device;
  let b: Device;
  let s: Device;
  beforeEach(async () => {
    clock = Date.UTC(2026, 10, 1, 9);
    world = new World();
    c = addDevice(world, makeUser(world, 'creator'), { now });
    a = addDevice(world, makeUser(world, 'alice'), { now });
    b = addDevice(world, makeUser(world, 'bob'), { now });
    // A subscriber without any storage: reads only.
    const su = makeUser(world, 'sub');
    s = addDevice(world, su, { now, storage: undefined as never });
    await sync(c, a, b);
  });

  it('create, subscribe, join, contribute, moderate, new link', async () => {
    const mapId = await c.engine.communities.create('Bouchons de Lyon', 'Admin');
    const p1 = c.engine.communities.addPlace(mapId, { name: 'Daniel et Denise', geometry: POINT(4.8326, 45.7578), category: 'amenity=restaurant', tags: [{ name: 'Bouchon', color: '#B91C1C' }] });
    await sync(c);
    const link = c.engine.communities.linkOf(mapId);

    // A subscriber sees the place as a place of the map (owner = the map).
    expect((await s.engine.communities.preview(link)).name).toBe('Bouchons de Lyon');
    const sr = await s.engine.communities.subscribe(link);
    expect(sr.status).toBe('updated');
    expect([...cached(s, mapId).values()].map((x) => x.name)).toEqual(['Daniel et Denise']);
    expect(s.store.repo.getPerson(mapId)?.displayName).toBe('Bouchons de Lyon');
    expect(() => s.engine.communities.joinRequestOf(mapId)).toThrow(CommunityError); // no storage, no feed

    // Alice and Bob join: subscribe, pseudonym, request; the creator's app admits them.
    await a.engine.communities.subscribe(link);
    const reqA = await a.engine.communities.join(mapId, 'Alice');
    await b.engine.communities.subscribe(link);
    const reqB = await b.engine.communities.join(mapId, 'Bob');
    expect(parseCommunityFragment(reqA).kind).toBe('join');
    await expect(a.engine.communities.acceptJoin(reqB)).rejects.toThrow(/only the creator/);
    expect(await c.engine.communities.acceptJoin(reqA)).toMatchObject({ id: mapId, already: false });
    expect(await c.engine.communities.acceptJoin(reqB)).toMatchObject({ id: mapId, already: false });
    await sync(c);

    // Contributions.
    tick();
    a.engine.communities.review(mapId, p1, { comment: 'Le meilleur tablier de sapeur' });
    const p2 = a.engine.communities.addPlace(mapId, { name: 'Café Comptoir Abel', geometry: POINT(4.8301, 45.7545), osm: 'osm:node/1001' });
    a.engine.communities.editPlace(mapId, p1, { name: 'Daniel & Denise' });
    tick();
    const p3 = b.engine.communities.addPlace(mapId, { name: 'SPAM', geometry: POINT(4.85, 45.76) });
    b.engine.communities.editPlace(mapId, p1, { name: 'Vandalized' });
    b.engine.communities.review(mapId, p1, { comment: 'bad' });
    await sync(a, b);
    // Pending contributions show for their author right away.
    expect(cached(b, mapId).get(p3)?.name).toBe('SPAM');
    await sync(c, s);
    const seen = cached(s, mapId);
    expect(seen.get(p1)?.name).toBe('Vandalized');
    expect(seen.get('osm:node/1001')?.name).toBe('Café Comptoir Abel'); // linked to OSM: shows on the OSM place
    expect(seen.get(p3)?.name).toBe('SPAM');
    const alice = communityMemberOwner(mapId, a.user.owner);
    expect(cached(s, alice).get(p1)).toMatchObject({ comment: 'Le meilleur tablier de sapeur' });
    expect(s.store.repo.getPerson(alice)?.displayName).toBe('Alice');
    const hist = s.engine.communities.history(mapId, p1).map((e) => `${e.name}:${e.action}`);
    expect(hist).toEqual(['Admin:add', 'Admin:tag-on', 'Alice:review', 'Alice:name', 'Bob:name', 'Bob:review']);
    expect(s.engine.communities.placesAt('osm:node/1001')).toEqual([{ id: mapId, p: p2 }]);

    // Duplicate proposal: the same OSM object, or a close place with a similar name.
    expect(a.engine.communities.duplicate(mapId, { name: 'Cafe Comptoir Abel', lat: 45.7546, lon: 4.8302 })?.p).toBe(p2);

    // Exclude Bob: his writes are ignored (his place hidden, the name back to Alice's).
    tick();
    c.engine.communities.exclude(mapId, b.user.owner);
    await sync(c, s);
    const after = cached(s, mapId);
    expect(after.get(p1)?.name).toBe('Daniel & Denise');
    expect(after.has(p3)).toBe(false);
    expect(cached(s, communityMemberOwner(mapId, b.user.owner)).size).toBe(0);
    expect(s.engine.communities.history(mapId, p1).filter((e) => e.ignored === 'excluded').map((e) => e.action)).toEqual(['name', 'review']);
    // Bob keeps writing: ignored.
    b.engine.communities.editPlace(mapId, p1, { name: 'Again' });
    await sync(b, s);
    expect(cached(s, mapId).get(p1)?.name).toBe('Daniel & Denise');

    // Revert Alice since a date: her later rename is undone, her earlier review stays; restore brings it back.
    tick(24);
    const cut = clock;
    tick();
    a.engine.communities.editPlace(mapId, p1, { name: 'Alice was here' });
    await sync(a, s);
    expect(cached(s, mapId).get(p1)?.name).toBe('Alice was here');
    const rule = c.engine.communities.revert(mapId, a.user.owner, cut);
    await sync(c, s);
    expect(cached(s, mapId).get(p1)?.name).toBe('Daniel & Denise');
    expect(cached(s, alice).get(p1)?.comment).toBe('Le meilleur tablier de sapeur');
    c.engine.communities.restore(mapId, rule);
    await sync(c, s);
    expect(cached(s, mapId).get(p1)?.name).toBe('Alice was here');

    // New invitation link: the old link no longer opens the map nor lets anyone join; Alice keeps
    // contributing (she gets the new key through the creator's feed); a newcomer with the new link
    // reads everything.
    const newLink = await c.engine.communities.newInviteLink(mapId);
    await sync(c);
    await sync(a); // reads the creator's feed through her own per-map key, republishes to the new key
    expect(a.engine.communities.linkOf(mapId)).toBe(newLink);
    const old = await s.engine.communities.read(mapId);
    expect(old.status).toBe('gone');
    expect(s.engine.communities.list().find((x) => x.id === mapId)?.gone).toBe(true);
    const late = addDevice(world, makeUser(world, 'late'), { now });
    await sync(late);
    await expect(late.engine.communities.preview(link)).rejects.toThrow(/no longer works/);
    await late.engine.communities.subscribe(newLink);
    expect(cached(late, mapId).get(p1)?.name).toBe('Alice was here');
    expect(cached(late, communityMemberOwner(mapId, a.user.owner)).get(p1)?.comment).toBe('Le meilleur tablier de sapeur');
    // A join request made with the old link is refused.
    const d = addDevice(world, makeUser(world, 'dave'), { now });
    await sync(d);
    await d.engine.communities.subscribe(link); // old link: gone, not kept
    expect(d.engine.communities.list().find((x) => x.id === mapId)?.hidden).toBe(true);
    d.store.editCommunity({ [mapId]: { hidden: false } });
    const oldReq = await d.engine.communities.join(mapId, 'Dave');
    await expect(c.engine.communities.acceptJoin(oldReq)).rejects.toThrow(/old link/);

    // Unsubscribing hides the map; places I copied stay mine.
    late.store.putSave({ place: { id: p1, name: 'Daniel & Denise', geometry: POINT(4.8326, 45.7578) } });
    late.engine.communities.unsubscribe(mapId);
    expect(cached(late, mapId).size).toBe(0);
    expect(late.store.repo.getMySaveForPlace(p1)).not.toBeNull();
    await sync(late);
    expect(cached(late, mapId).size).toBe(0);
  });

  it('links my places to their copies, and withdraws my contribution (place removed, or kept when others reviewed it)', async () => {
    const mapId = await c.engine.communities.create('Lyon', 'Admin');
    await sync(c);
    const link = c.engine.communities.linkOf(mapId);
    await a.engine.communities.subscribe(link);
    expect(await c.engine.communities.acceptJoin(await a.engine.communities.join(mapId, 'Alice'))).toMatchObject({ already: false });
    await sync(c, a);

    // Alice adds two of her places; the links stay in her document (every device of hers).
    const p1 = a.engine.communities.addPlace(mapId, { name: 'Alone', geometry: POINT(4.8, 45.7), tags: [{ name: 'Bar' }], review: { comment: 'mine' } });
    const p2 = a.engine.communities.addPlace(mapId, { name: 'Shared', geometry: POINT(4.81, 45.71), tags: [{ name: 'Bar' }], review: { comment: 'mine too' } });
    a.engine.communities.setLink(mapId, 'local:myplace01', { p: p1, via: 'added', at: new Date(clock).toISOString(), tags: ['Bar'], review: { comment: 'mine' } });
    a.engine.communities.setLink(mapId, 'local:myplace02', { p: p2, via: 'added', at: new Date(clock).toISOString(), tags: ['Bar'] });
    expect(a.engine.communities.linksOf('local:myplace01')).toEqual([{ map: mapId, p: p1, via: 'added', at: expect.any(String), tags: ['Bar'], review: { comment: 'mine' } }]);
    expect([...a.engine.communities.linksIn(mapId).keys()].sort()).toEqual(['local:myplace01', 'local:myplace02']);
    a.store.editCommunity({ [mapId]: { 'ln:local:broken01': '{not json' } });
    expect(a.engine.communities.linksOf('local:broken01')).toEqual([]);
    // Links are never published: the feed carries operations only.
    await sync(a, c);
    tick();
    c.engine.communities.review(mapId, p2, { comment: 'creator likes it' });
    await sync(c, a);

    // Nobody else touched p1: it disappears. p2 has the creator's review: it stays, without mine and my tag.
    expect(a.engine.communities.withdraw(mapId, p1)).toBe('removed');
    expect(a.engine.communities.withdraw(mapId, p2)).toBe('kept');
    a.engine.communities.setLink(mapId, 'local:myplace01', null);
    expect(a.engine.communities.linksOf('local:myplace01')).toEqual([]);
    await sync(a, c);
    const v = c.engine.communities.view(mapId);
    expect(v.places.has(p1)).toBe(false);
    const kept = v.places.get(p2)!;
    expect(kept.reviews.map((r) => r.comment)).toEqual(['creator likes it']);
    expect(kept.tags).toEqual([]);
    expect(cached(c, mapId).has(p1)).toBe(false);
  });

  it('my places added while nobody admitted me yet are pending: only my app shows them, marked, until I am admitted', async () => {
    const mapId = await c.engine.communities.create('Lyon', 'Admin');
    await sync(c);
    const link = c.engine.communities.linkOf(mapId);
    await a.engine.communities.subscribe(link);
    const req = await a.engine.communities.join(mapId, 'Alice');
    const p = a.engine.communities.addPlace(mapId, { name: 'Waiting', geometry: POINT(4.8, 45.7) });
    a.engine.communities.project(mapId);
    expect([...a.engine.communities.pendingPlaces(mapId)]).toEqual([p]);
    expect([...a.engine.communities.pendingPlaceIds()]).toEqual([a.engine.communities.placeIdOf(mapId, p)]);
    await sync(a, c);
    // The creator does not see it yet.
    expect(c.engine.communities.view(mapId).places.has(p)).toBe(false);
    expect(c.engine.communities.pendingPlaces(mapId).size).toBe(0);
    // Admitted: a normal place for everyone, the pending mark gone.
    await c.engine.communities.acceptJoin(req);
    await sync(c, a);
    expect(c.engine.communities.view(mapId).places.has(p)).toBe(true);
    expect(a.engine.communities.pendingPlaces(mapId).size).toBe(0);
    expect(a.engine.communities.pendingPlaceIds().size).toBe(0);
  });

  it('privacy: my community feed carries community operations only, never my personal places, and the map never shows them', async () => {
    // A personal map with private and shared places, comments, tags and a list, some at the very
    // place the community map has (same OSM object) and some next to it.
    const tag = c.store.createTag({ name: 'SECRET-TAG', color: '#123456' });
    c.store.putSave({ place: { osm: { type: 'node', id: 4242 }, name: 'Shared Bistro', geometry: POINT(4.8326, 45.7578) }, comment: 'SECRET-SHARED-COMMENT', commentVisibility: 'friends', tagIds: [tag] });
    c.store.putSave({ place: { id: 'local:secrethome01', name: 'SECRET-HOME', geometry: POINT(4.8327, 45.7579) }, comment: 'SECRET-PRIVATE-COMMENT', commentVisibility: 'private', sharing: 'private', customName: 'SECRET-NAME' });
    c.store.createList({ name: 'SECRET-LIST', kind: 'manual', items: ['local:secrethome01'] });
    const mapId = await c.engine.communities.create('Lyon', 'Admin');
    const p = c.engine.communities.addPlace(mapId, { name: 'Community spot', geometry: POINT(4.84, 45.76), tags: [{ name: 'Bouchon' }] });
    await sync(c);

    // Every pack of my storage the map key opens: exactly my feed, and nothing personal in it.
    const secret = c.engine.communities.local(mapId)!.secret;
    const index = await indexOf(world, c.user);
    const opened: string[] = [];
    for (const entry of index.packs.filter((x) => x.file.startsWith('packs/'))) {
      const g = await c.user.storage.get(entry.file);
      try {
        const o = openPack(g!.data, index, [mapKeyPair(secret)]);
        const { kind, body } = decodePayload(o.payload, { maxBytes: 1 << 24 });
        expect(kind).toBe('community');
        opened.push(new TextDecoder().decode(body));
      } catch (e) {
        expect((e as { code?: string }).code).toBe('NO_MATCHING_KEY');
      }
    }
    expect(opened).toHaveLength(1);
    const text = opened[0]!;
    expect(text).toContain('Community spot');
    for (const secretText of ['SECRET', 'Shared Bistro', 'osm:node/4242', 'local:secrethome01', '#123456']) expect(text).not.toContain(secretText);
    const feed = JSON.parse(text) as { ops: { p: string }[] };
    expect(new Set(feed.ops.map((o) => o.p))).toEqual(new Set([p]));

    // One way only: the map, its recent changes and what a follower sees hold the map's place only.
    expect([...c.engine.communities.view(mapId).places.keys()]).toEqual([p]);
    expect(new Set(c.engine.communities.recent(mapId).map((e) => e.p))).toEqual(new Set([p]));
    expect(c.engine.communities.recent(mapId).map((e) => e.action)).toEqual(['tag-on', 'add']);
    await s.engine.communities.subscribe(c.engine.communities.linkOf(mapId));
    expect([...cached(s, mapId).keys()]).toEqual([p]);
    expect([...s.engine.communities.view(mapId).places.values()].map((x) => x.name)).toEqual(['Community spot']);
  });

  it('a moderator admits and moderates; demoting them keeps their admissions', async () => {
    const mapId = await c.engine.communities.create('Map', 'Admin');
    c.engine.communities.addPlace(mapId, { name: 'Place', geometry: POINT(2.35, 48.85) });
    await sync(c);
    const link = c.engine.communities.linkOf(mapId);
    await a.engine.communities.subscribe(link);
    await c.engine.communities.acceptJoin(await a.engine.communities.join(mapId, 'Alice'));
    await sync(a, c);
    c.engine.communities.setModerator(mapId, a.user.owner, true);
    await sync(c, a);
    await b.engine.communities.subscribe(link);
    const reqB = await b.engine.communities.join(mapId, 'Bob');
    expect(await a.engine.communities.acceptJoin(reqB)).toMatchObject({ already: false });
    const pb = b.engine.communities.addPlace(mapId, { name: 'Bob place', geometry: POINT(2.36, 48.86) });
    await sync(b, a, c);
    expect(c.engine.communities.view(mapId).members.find((m) => m.key === b.user.owner)).toMatchObject({ role: 'member', admittedBy: a.user.owner });
    expect(() => a.engine.communities.exclude(mapId, c.user.owner)).toThrow(/not on this member/);
    c.engine.communities.setModerator(mapId, a.user.owner, false);
    await sync(c, s.engine ? c : c);
    await s.engine.communities.subscribe(link);
    expect(cached(s, mapId).has(pb)).toBe(true);
    expect(s.engine.communities.view(mapId).members.find((m) => m.key === b.user.owner)?.role).toBe('member');
  });

  it('my feed is published once, kept while unchanged, and every device of mine publishes it', async () => {
    const mapId = await c.engine.communities.create('Map', 'Admin');
    c.engine.communities.addPlace(mapId, { name: 'Place', geometry: POINT(2.35, 48.85) });
    await sync(c);
    const again = await c.engine.sync();
    expect(again.own?.published).toBe(false);
    // A second device of the creator: gets the map through my document, publishes the same feed.
    const c2 = addDevice(world, c.user, { now });
    await sync(c2);
    expect(c2.engine.communities.list().map((x) => [x.id, x.role])).toEqual([[mapId, 'creator']]);
    const p2 = c2.engine.communities.addPlace(mapId, { name: 'Second', geometry: POINT(2.36, 48.86) });
    await sync(c2);
    await s.engine.communities.subscribe(c.engine.communities.linkOf(mapId));
    expect([...cached(s, mapId).values()].map((x) => x.name).sort()).toEqual(['Place', 'Second']);
    await sync(c);
    expect(c.engine.communities.view(mapId).places.has(p2)).toBe(true);
    // Nothing changed since: nothing is published again.
    const r = await c.engine.sync();
    expect(r.own?.published).toBe(false);
  });

  it('refuses a manifest not signed by the creator, and a tampered feed', async () => {
    const mapId = await c.engine.communities.create('Map', 'Admin');
    c.engine.communities.addPlace(mapId, { name: 'Place', geometry: POINT(2.35, 48.85) });
    await sync(c);
    const link = c.engine.communities.linkOf(mapId);
    await s.engine.communities.subscribe(link);
    expect(cached(s, mapId).size).toBe(1);

    // The creator's storage host swaps the index for one signed by another identity: refused.
    const storage = world.storages.get(c.user.location) as MemoryAdapter;
    const real = (await storage.get('index.json'))!.data;
    const mallory = identityFromPhrase(generateRecoveryPhrase());
    const keys = generateDeviceKeys();
    const idx = JSON.parse(new TextDecoder().decode(real)) as SignedIndex;
    const forged = signIndex({ keys, cert: issueDeviceCert(mallory, devicePublicKeys(keys)) }, { seq: idx.seq + 1, sharingCert: issueSharingCert(mallory, generateX25519KeyPair().publicKey, { rotation: 0, location: c.user.location }), packs: idx.packs, vaultDataKey: new Uint8Array(32), invitations: [], now: now() });
    await storage.put('index.json', new TextEncoder().encode(JSON.stringify(forged)));
    tick();
    const r = await s.engine.communities.read(mapId);
    expect(r.status).toBe('error');
    expect(cached(s, mapId).size).toBe(1); // what was read before stays

    // A listed feed whose bytes changed: refused too (its hash is in the signed index).
    await storage.put('index.json', real);
    const packs = (JSON.parse(new TextDecoder().decode(real)) as SignedIndex).packs.filter((p) => p.file.startsWith('packs/'));
    for (const p of packs) {
      const g = (await storage.get(p.file))!.data.slice();
      g[g.length - 1] = g[g.length - 1]! ^ 1;
      await storage.put(p.file, g);
    }
    // A new subscriber (no cached copy) cannot read it.
    const t = addDevice(world, makeUser(world, 'tom'), { now, storage: undefined as never });
    await expect(t.engine.communities.preview(link)).rejects.toThrow();
  });
});

describe('the public page of a community map (no identity, no local state)', () => {
  it('reads the map, its places and reviews with the key of its link only', async () => {
    clock = Date.UTC(2026, 10, 1, 9);
    const world = new World();
    const c = addDevice(world, makeUser(world, 'creator'), { now });
    await sync(c);
    const mapId = await c.engine.communities.create('Bouchons de Lyon', 'Admin');
    const p1 = c.engine.communities.addPlace(mapId, { name: 'Daniel et Denise', geometry: POINT(4.8326, 45.7578) });
    c.engine.communities.review(mapId, p1, { comment: 'Tablier de sapeur' });
    await sync(c);
    const { readCommunityByLink } = await import('../src/index.ts');
    const r = await readCommunityByLink(c.engine.communities.linkOf(mapId), { readAdapter: (l) => world.readAdapter(l), now });
    expect(r.id).toBe(mapId);
    expect(r.state.name).toBe('Bouchons de Lyon');
    const place = r.state.places.get(p1)!;
    expect(place.name).toBe('Daniel et Denise');
    expect(place.reviews.map((x) => [x.name, x.comment])).toEqual([['Admin', 'Tablier de sapeur']]);
    expect(r.recent.map((e) => e.action)).toContain('add');
    // A join request is not a map link.
    await expect(readCommunityByLink('AQ', { readAdapter: (l) => world.readAdapter(l) })).rejects.toThrow();
  });
});

describe('a place of the map that is one of mine', () => {
  it('shows on my own place: one place, no second copy', async () => {
    clock = Date.UTC(2026, 10, 1, 9);
    const world = new World();
    const c = addDevice(world, makeUser(world, 'creator'), { now });
    await sync(c);
    const mapId = await c.engine.communities.create('Lyon', 'Admin');
    c.store.putSave({ place: { id: 'local:myplace01', name: 'My bistro', geometry: POINT(4.8, 45.7) }, comment: 'my comment' });
    const p = c.engine.communities.addPlace(mapId, { name: 'My bistro', geometry: POINT(4.8, 45.7), review: { comment: 'my comment' } });
    c.engine.communities.setLink(mapId, 'local:myplace01', { p, via: 'added', at: new Date(clock).toISOString(), tags: [] });
    c.engine.communities.project(mapId);
    expect(cached(c, mapId).has('local:myplace01')).toBe(true);
    expect(cached(c, mapId).has(p)).toBe(false);
    expect(c.store.repo.getPlace(p)).toBeNull();
    expect(c.engine.communities.placeIdOf(mapId, p)).toBe('local:myplace01');
  });
});
