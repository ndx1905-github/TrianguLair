// SPDX-License-Identifier: MPL-2.0
/**
 * Safety check of a publication: a device whose document lost places without any tombstone (a bug,
 * a local database started again while its sync state survived) must not publish that loss. A full
 * rewrite of my document drops the older files: my storage, then a new device of mine, would lose
 * the places. Every removal of the app (trash purge, relink, "Delete all my content") leaves a
 * tombstone and still publishes.
 */
import { describe, expect, it } from 'vitest';
import { DataStore } from '@triangulair/data';
import { NodeSqliteDriver } from '@triangulair/data/node';
import { SyncEngine } from '../src/engine.ts';
import { addDevice, makeUser, point, World, type Device } from './helpers.ts';

/** The same device, its database started again from nothing, its sync state kept. */
function withEmptyDatabase(world: World, d: Device): SyncEngine {
  const store = DataStore.open({ driver: new NodeSqliteDriver(':memory:'), meId: d.user.owner, actor: 'actor-reset' });
  return new SyncEngine({ store, state: d.state, sharing: d.user.sharing, device: d.signer, storage: d.user.storage, readAdapter: world.readAdapter, fullCheckMs: 0 });
}

function names(d: Device): string[] {
  return d.store.repo.queryPlaces({ source: 'mine', limit: 1000 }).map((p) => p.name).sort();
}

describe('publication safety: no mass deletion without tombstones', () => {
  it('refuses to publish a document that lost my places; the storage and my other devices keep them', async () => {
    const world = new World();
    const me = makeUser(world, 'me');
    const mac = addDevice(world, me);
    for (let i = 1; i <= 10; i++) mac.store.putSave({ place: point(i, `P${i}`) });
    expect((await mac.engine.sync()).problems).toEqual([]);
    const before = await me.storage.list('');

    const reset = withEmptyDatabase(world, mac);
    const r = await reset.sync();
    const own = r.problems.find((p) => p.about === 'own');
    expect(own?.problem.detail).toContain('MassDeletionError');
    expect(own?.problem.detail).toContain('10 of my 10 places');
    // Nothing was written or deleted.
    expect(await me.storage.list('')).toEqual(before);

    // A new device of mine still gets every place.
    const phone = addDevice(world, me);
    expect((await phone.engine.sync()).problems).toEqual([]);
    expect(names(phone)).toHaveLength(10);
  });

  it('publishes the removals of the app (trash purge, delete forever) however many', async () => {
    const world = new World();
    const me = makeUser(world, 'me');
    const mac = addDevice(world, me);
    const ids: string[] = [];
    for (let i = 1; i <= 10; i++) ids.push(mac.store.putSave({ place: point(i, `P${i}`) }));
    expect((await mac.engine.sync()).problems).toEqual([]);
    for (const id of ids.slice(0, 8)) mac.store.deleteSave(id);
    for (const id of ids.slice(0, 8)) mac.store.purgeTrash({ kind: 'save', id });
    const r = await mac.engine.sync();
    expect(r.problems).toEqual([]);
    expect(r.own?.published).toBe(true);
    const phone = addDevice(world, me);
    expect((await phone.engine.sync()).problems).toEqual([]);
    expect(names(phone)).toEqual(['P10', 'P9']);
  });

  it('an explicit choice lets one publication through', async () => {
    const world = new World();
    const me = makeUser(world, 'me');
    const mac = addDevice(world, me);
    for (let i = 1; i <= 5; i++) mac.store.putSave({ place: point(i, `P${i}`) });
    expect((await mac.engine.sync()).problems).toEqual([]);
    const reset = withEmptyDatabase(world, mac);
    expect((await reset.sync()).ok).toBe(false);
    reset.own!.allowMassDeletion();
    expect((await reset.sync()).problems).toEqual([]);
  });
});
