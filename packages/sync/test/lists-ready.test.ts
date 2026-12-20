// SPDX-License-Identifier: MPL-2.0
/**
 * 0.9.0-beta.34 on the web: after a reload, the first pass failed in "read my storage" with
 * "lists: call `await listsReady()` first". The page had readied libsodium through the crypto
 * package only, and the pull met one of my community feeds (a pack sealed to a map key): the
 * map key pairs came from the lists module before anything had called `listsReady()` in this page.
 */
import { describe, expect, it } from 'vitest';
import { __resetListsReady, listKeyPair } from '../src/lists.ts';
import { addDevice, makeUser, point, World } from './helpers.ts';

const POINT = (lon: number, lat: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });

describe('lists module readiness', () => {
  it('derives a key pair once libsodium is ready, whoever readied it', () => {
    __resetListsReady();
    const kp = listKeyPair(new Uint8Array(32).fill(7));
    expect(kp.publicKey).toHaveLength(32);
  });

  it('a reloaded page reads a community feed another device of mine published (no listsReady() first)', async () => {
    const world = new World();
    const me = makeUser(world, 'me');
    const phone = addDevice(world, me);
    const mac = addDevice(world, me);
    phone.store.putSave({ place: point(1, 'Mine') });
    const mapId = await phone.engine.communities.create('My map', 'Me');
    phone.engine.communities.addPlace(mapId, { name: 'In the map', geometry: POINT(4.84, 45.76) });
    expect((await phone.engine.sync()).problems).toEqual([]);
    expect((await mac.engine.sync()).problems).toEqual([]);
    // The pull alone (a caller other than the engine) recognises the feed too.
    phone.engine.communities.addPlace(mapId, { name: 'Third', geometry: POINT(4.86, 45.78) });
    expect((await phone.engine.sync()).problems).toEqual([]);
    __resetListsReady();
    await expect(mac.engine.own!.pull({ full: true })).resolves.toBeTruthy();

    // The phone adds to the map: a new feed pack of mine, sealed to the map key only.
    phone.engine.communities.addPlace(mapId, { name: 'Another', geometry: POINT(4.85, 45.77) });
    expect((await phone.engine.sync()).problems).toEqual([]);

    // The Mac reloads the page: a fresh lists module (libsodium itself is ready, through the crypto package).
    __resetListsReady();
    const r = await mac.engine.sync();
    expect(r.problems).toEqual([]);
    expect(mac.store.repo.getMySaveForPlace(phone.store.repo.queryPlaces({ source: 'mine' })[0]!.id)).not.toBeNull();
  });
});
