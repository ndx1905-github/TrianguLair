import { describe, expect, it, vi } from 'vitest';
import { packHash } from '@triangulair/crypto';
import { addDevice, makeUser, World } from './helpers.ts';

describe('own storage inventory', () => {
  it('checks signed references at the owner address without reading mixed-root bystanders', async () => {
    const world = new World();
    const user = makeUser(world, 'alice');
    const { engine } = addDevice(world, user);
    await engine.own!.publish();
    const index = engine.own!.index!;
    const pack = index.packs[0]!;
    const marker = new TextEncoder().encode(JSON.stringify({
      version: 1, owner: engine.own!.owner, nonce: '4d93e17c-31a2-4cfe-89e5-ffef0c46a376',
    }));
    await user.storage.put('owner.json', marker, { ifNoneMatch: '*' });
    await user.storage.put('notes.txt', new Uint8Array([1]));
    const get = vi.spyOn(user.storage, 'get');
    const inventory = await engine.own!.ownershipInventory({
      owner: engine.own!.owner, location: index.sharing_cert.location, markerHash: packHash(marker),
    });
    expect(inventory.status).toBe('ambiguous');
    expect(inventory.entries).toContainEqual(expect.objectContaining({ path: pack.file, observedHash: pack.hash, safeDelete: false }));
    expect(inventory.entries).toContainEqual({ path: 'notes.txt', disposition: 'protected', reason: 'history-incomplete' });
    expect(get.mock.calls.map(([path]) => path)).not.toContain('notes.txt');
    await user.storage.put(pack.file, new Uint8Array([2]));
    const changed = await engine.own!.ownershipInventory({
      owner: engine.own!.owner, location: index.sharing_cert.location, markerHash: packHash(marker),
    });
    expect(changed.entries).toContainEqual({ path: pack.file, disposition: 'protected', reason: 'content-mismatch' });
  });

  it('rejects an index signed by another owner before fetching its references', async () => {
    const world = new World();
    const alice = addDevice(world, makeUser(world, 'alice'));
    const bob = addDevice(world, makeUser(world, 'bob'));
    await alice.engine.own!.publish();
    await bob.engine.own!.publish();
    const other = await bob.user.storage.get('index.json');
    await alice.user.storage.put('index.json', other!.data);
    const get = vi.spyOn(alice.user.storage, 'get');
    await expect(alice.engine.own!.ownershipInventory()).rejects.toThrow();
    expect(get.mock.calls.map(([path]) => path)).toEqual(['index.json']);
  });

  it('accounts for a verified reservation after consecutive signed publications', async () => {
    const world = new World();
    const user = makeUser(world, 'alice');
    const { engine } = addDevice(world, user);
    const own = engine.own!;
    const owner = own.owner;
    const location = own.sharing.cert.location!;
    const nonce = '4d93e17c-31a2-4cfe-89e5-ffef0c46a376';
    const marker = new TextEncoder().encode(JSON.stringify({ version: 1, owner, nonce }));
    await user.storage.put('owner.json', marker, { ifNoneMatch: '*' });
    const receipt = { owner, location, markerHash: packHash(marker) };

    await own.publish({ force: true });
    await own.publish({ force: true });
    const withoutLocalReceipt = await own.ownershipInventory();
    expect(withoutLocalReceipt.historyComplete).toBe(false);
    expect(withoutLocalReceipt.entries).toContainEqual({ path: 'owner.json', disposition: 'protected', reason: 'history-incomplete' });
    const inventory = await own.ownershipInventory(receipt);
    expect(inventory.historyComplete).toBe(false);
    expect(inventory.status).not.toBe('complete');
    expect(inventory.entries).toContainEqual(expect.objectContaining({
      path: 'owner.json', disposition: 'owned', evidence: 'authenticated-record', expectedHash: receipt.markerHash,
    }));
  });

  it('rejects a receipt for a different read location even for the same owner', async () => {
    const world = new World();
    const user = makeUser(world, 'alice');
    const { engine } = addDevice(world, user);
    await engine.own!.publish();
    const receipt = { owner: engine.own!.owner, location: 'https://different.example/', markerHash: `b2b256:${'A'.repeat(43)}` };
    await expect(engine.own!.ownershipInventory(receipt)).resolves.toMatchObject({
      status: 'incomplete', reason: 'reservation-receipt-mismatch',
    });
  });
});
