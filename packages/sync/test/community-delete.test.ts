// SPDX-License-Identifier: MPL-2.0
/**
 * Deleting a community map (spec "Community maps", "Deleting a map"): the creator's tombstone (signed
 * through their index like the manifest), followers and contributors cleaning up on their next read,
 * a forged tombstone ignored, and a missing manifest never taken for a deletion.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPack, ready } from '@triangulair/crypto';
import { CommunityError } from '../src/community/service.ts';
import { communityLinkFragment, communityReady, mapKeyPair } from '../src/community/link.ts';
import { feedBody, parseFeed } from '../src/community/feed.ts';
import { newGuestInbox } from '../src/community/guest.ts';
import { inboxPrefix, newInboxFile } from '../src/personal-links.ts';
import { decodePayload } from '../src/payload.ts';
import { audienceOf } from '../src/audience.ts';
import { formatKey, packHash } from '@triangulair/crypto';
import { addDevice, indexOf, makeUser, World, type Device } from './helpers.ts';

beforeAll(async () => {
  await ready();
  await communityReady();
});

let clock = Date.UTC(2026, 11, 1, 9);
const now = () => new Date(clock);
const POINT = (lon: number, lat: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });

async function sync(...ds: Device[]) {
  for (const d of ds) await d.engine.sync();
}

/** The community feeds of a map in someone's published index (opened with the map key). */
async function feedsIn(world: World, d: Device, secret: Uint8Array) {
  const index = await indexOf(world, d.user);
  const out: ReturnType<typeof parseFeed>[] = [];
  for (const e of index.packs.filter((x) => x.file.startsWith('packs/'))) {
    const g = await d.user.storage.get(e.file);
    try {
      const o = openPack(g!.data, index, [mapKeyPair(secret)]);
      const { kind, body } = decodePayload(o.payload, { maxBytes: 1 << 24 });
      if (kind === 'community') out.push(parseFeed(body));
    } catch {
      // not for this key
    }
  }
  return out;
}

const mySaves = (d: Device) => d.store.repo.db.all<{ id: string }>(`SELECT id FROM saves WHERE owner_id = ?`, [d.user.owner]).length;

describe('tombstone format', () => {
  it('round-trips, carries nothing else, and older fields stay refused', () => {
    const uuid = 'A'.repeat(22);
    const creator = formatKey('ed25519', new Uint8Array(32).fill(7));
    const body = feedBody({ map: uuid, creator, member: { name: 'x' }, ops: [], deleted: '2026-12-01T09:00:00.000Z' });
    const text = new TextDecoder().decode(body);
    expect(text).toContain('"minor":2');
    expect(text).not.toContain('"x"');
    expect(body.length).toBeLessThan(300);
    expect(parseFeed(body)).toMatchObject({ map: uuid, creator, ops: [], deleted: '2026-12-01T09:00:00.000Z' });
    const bad = JSON.parse(text) as Record<string, unknown>;
    bad.ops = [{ id: 'abcdefgh', at: '2026-12-01T09:00:00.000Z', t: 'review', p: 'local:abcdefgh12345678' }];
    expect(() => parseFeed(new TextEncoder().encode(JSON.stringify(bad)))).toThrow(/tombstone/);
  });
});

describe('deleting a community map', () => {
  let world: World;
  let c: Device;
  let c2: Device;
  let a: Device;
  let b: Device;
  let s: Device;
  let mapId: string;
  let link: string;
  beforeEach(async () => {
    clock = Date.UTC(2026, 11, 1, 9);
    world = new World();
    const cu = makeUser(world, 'creator');
    c = addDevice(world, cu, { now });
    a = addDevice(world, makeUser(world, 'alice'), { now });
    b = addDevice(world, makeUser(world, 'bob'), { now });
    s = addDevice(world, makeUser(world, 'sub'), { now, storage: undefined as never });
    await sync(c, a, b);
    c2 = addDevice(world, cu, { now });
    await sync(c2);
    mapId = await c.engine.communities.create('Bouchons', 'Admin');
    c.engine.communities.addPlace(mapId, { name: 'Daniel et Denise', geometry: POINT(4.8326, 45.7578) });
    await sync(c);
    link = c.engine.communities.linkOf(mapId);
    await s.engine.communities.subscribe(link);
    await a.engine.communities.subscribe(link);
    const req = await a.engine.communities.join(mapId, 'Alice');
    await c.engine.communities.acceptJoin(req);
    await sync(c);
    c.engine.communities.setModerator(mapId, a.user.owner, true);
    await sync(c, a);
    a.engine.communities.addPlace(mapId, { name: 'Café Abel', geometry: POINT(4.83, 45.754) });
    // Alice copied a place of the map into her own places.
    a.store.putSave({ place: { id: 'local:copiedabel01', name: 'Café Abel', geometry: POINT(4.83, 45.754) } });
    await sync(a, c2);
    expect(c2.engine.communities.list().map((m) => m.id)).toEqual([mapId]);
  });

  it('the creator publishes a signed tombstone; followers, moderators and other devices clean up', async () => {
    // Alice moderates: her guest inbox holds a pending suggestion.
    const g = newGuestInbox();
    a.engine.communities.setGuestInbox(mapId, g);
    await a.user.storage.put(inboxPrefix(g.id) + newInboxFile(clock), new Uint8Array(64).fill(1));
    await sync(a);
    const secret = c.engine.communities.local(mapId)!.secret;
    expect(await feedsIn(world, a, secret)).toHaveLength(1);
    const before = mySaves(a);

    // Only the creator deletes.
    expect(() => a.engine.communities.deleteMap(mapId)).toThrow(/only the creator/);
    clock += 3600_000;
    c.engine.communities.deleteMap(mapId);
    expect(c.engine.communities.list()).toEqual([]);
    expect(() => c.engine.communities.view(mapId)).toThrow(CommunityError);
    await sync(c);
    const published = await feedsIn(world, c, secret);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ ops: [], deleted: new Date(clock).toISOString() });
    expect(published[0]!.admin).toBeUndefined();

    // A follower: the map leaves the app, with its name for What's new.
    const [rs] = await s.engine.communities.readAll();
    expect(rs).toMatchObject({ id: mapId, status: 'deleted', name: 'Bouchons' });
    expect(s.engine.communities.list()).toEqual([]);
    expect(s.store.repo.db.all(`SELECT id FROM saves WHERE owner_id = ? OR owner_id LIKE ?`, [mapId, `${mapId}~%`])).toEqual([]);
    expect((await s.engine.communities.readAll()).length).toBe(0); // never read again
    await expect(s.engine.communities.subscribe(link)).resolves.toMatchObject({ status: 'deleted' });

    // A moderator: through a normal pass; her feed and her guest inbox leave her storage, her own places stay.
    const r = await a.engine.sync();
    expect(r.communities?.find((x) => x.id === mapId)?.status).toBe('deleted');
    expect(a.engine.communities.deletedCleanups()).toHaveLength(1);
    const removed: unknown[] = [];
    expect(await a.engine.cleanDeletedMaps(async (d) => void removed.push(d))).toEqual([mapId]);
    expect(await a.user.storage.list(inboxPrefix(g.id)).catch(() => [])).toEqual([]);
    expect(a.engine.communities.deletedCleanups()).toEqual([]);
    await sync(a);
    expect(await feedsIn(world, a, secret)).toHaveLength(0);
    expect(mySaves(a)).toBe(before);
    expect(a.store.repo.getMySaveForPlace('local:copiedabel01')).toBeTruthy();

    // The creator's other device: the map goes there too, and the tombstone stays published.
    await sync(c2);
    expect(c2.engine.communities.list()).toEqual([]);
    expect(c2.store.repo.db.all(`SELECT id FROM saves WHERE owner_id = ?`, [mapId])).toEqual([]);
    await sync(c2, c);
    expect((await feedsIn(world, c, secret))[0]?.deleted).toBeTruthy();

    // The public page (no local state): "deleted".
    await expect(s.engine.communities.readByLink(link)).rejects.toMatchObject({ code: 'deleted' });
  });

  it('a forged tombstone is ignored: in a contributor feed, or under an index not signed by the creator', async () => {
    const l = c.engine.communities.local(mapId)!;
    const forged = feedBody({ map: l.uuid, creator: c.user.owner, member: {}, ops: [], deleted: new Date(clock).toISOString() });
    const aud = audienceOf([formatKey('x25519', mapKeyPair(l.secret).publicKey)]);
    // Alice (a moderator) publishes a "tombstone" as her feed.
    const real = a.engine.communities.packs.bind(a.engine.communities);
    a.engine.communities.packs = () => real().map((p) => (p.map === mapId ? { ...p, body: forged, h: packHash(forged), audience: aud } : p));
    await sync(a);
    const [rs] = await s.engine.communities.readAll();
    expect(rs!.status).not.toBe('deleted');
    expect(s.engine.communities.list().map((m) => m.id)).toEqual([mapId]);
    expect(s.engine.communities.view(mapId).places.size).toBe(1); // Alice's feed no longer opens as hers: only the creator's place

    // Bob publishes the same tombstone on his own storage; a link pointing there with the creator's key.
    const realB = b.engine.communities.packs.bind(b.engine.communities);
    b.engine.communities.packs = () => [...realB(), { map: mapId, audience: aud, body: forged, h: packHash(forged) }];
    await sync(b);
    const fake = communityLinkFragment({ kind: 'map', creator: c.user.owner, uuid: l.uuid, secret: l.secret, location: b.user.location });
    await expect(s.engine.communities.readByLink(fake)).rejects.not.toMatchObject({ code: 'deleted' });
  });

  it('a missing manifest, or a storage that does not answer, is not a deletion', async () => {
    // The creator's feed is missing from their index: "the link no longer works", the map stays.
    const real = c.engine.communities.packs.bind(c.engine.communities);
    c.engine.communities.packs = () => real().filter((p) => p.map !== mapId);
    await sync(c);
    const [r1] = await s.engine.communities.readAll();
    expect(r1!.status).toBe('gone');
    expect(s.engine.communities.list().map((m) => m.id)).toEqual([mapId]);
    // The creator's storage is empty (no index at all): an error, the map and its places stay.
    for (const e of await c.user.storage.list('')) await c.user.storage.delete(e.path);
    const [r2] = await s.engine.communities.readAll();
    expect(r2!.status).toBe('error');
    expect(s.engine.communities.list().map((m) => m.id)).toEqual([mapId]);
    expect(s.engine.communities.local(mapId)!.deleted).toBeNull();
  });
});
