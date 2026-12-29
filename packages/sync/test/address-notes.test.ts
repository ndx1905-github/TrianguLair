// SPDX-License-Identifier: MPL-2.0
/**
 * A friend without storage gets one later (address-notes.ts): Hugo accepted Fred when Fred had no
 * storage (a contact with a certificate and no read address); Fred connects a storage; Hugo's
 * request, Fred's note, and Hugo's adoption of Fred's address (then Fred's places), and what is
 * refused: someone else's certificate, an older one, one without address, junk.
 */
import { issueSharingCert, type SharingCert, type VaultContact } from '@triangulair/crypto';
import { describe, expect, it } from 'vitest';
import {
  AddressNoteError,
  addressNoteMark,
  addressRequestPath,
  checkAddressNote,
  listsReady,
  newInboxFile,
  newLinkId,
  openAddressNote,
  openAddressRequest,
  parseAddressDrops,
  planAddressDrops,
  readAddressInbox,
  sealAddressNote,
  sealAddressRequest,
  type DropTarget,
} from '../src/index.ts';
import { addDevice, friendSaves, indexOf, makeUser, point, World } from './helpers.ts';

await listsReady();

const DROP: DropTarget = { kind: 'webdav', url: 'https://cloud.example/public.php/dav/files/AbCdEf0123456789/' };

/** Hugo, and Fred who answered without storage (Hugo holds Fred's rotation 0, no address) and now has one (rotation 1). */
async function world() {
  const w = new World();
  const hugo = addDevice(w, makeUser(w, 'hugo'));
  const fredUser = makeUser(w, 'fred');
  const before: SharingCert = issueSharingCert(fredUser.identity, fredUser.sharing.keyPair.publicKey, { rotation: 0 });
  fredUser.sharing = { ...fredUser.sharing, cert: issueSharingCert(fredUser.identity, fredUser.sharing.keyPair.publicKey, { rotation: 1, location: fredUser.location }) };
  const fred = addDevice(w, fredUser);
  fred.store.putSave({ place: point(1, 'Chez Lili'), comment: 'Great pizza' });
  await hugo.engine.sync();
  // Fred follows Hugo; Hugo shares with Fred; Hugo's contact of Fred has no address.
  fred.engine.addContact(await indexOf(w, hugo.user), { follow: true, share: true });
  await fred.engine.sync();
  const rec: VaultContact = { owner: fredUser.owner, sharing_cert: before, verified: false };
  hugo.engine.book.records = { ...hugo.engine.book.records, contacts: [...hugo.engine.book.records.contacts, rec] };
  hugo.engine.setPolicy(fredUser.owner, { share: true, follow: false });
  return { w, hugo, fred, before };
}

describe('address notes', () => {
  it('the request is for that friend only, at a name both sides derive', async () => {
    const { hugo, fred } = await world();
    const h = hugo.user.sharing.keyPair;
    const f = fred.user.sharing.keyPair;
    expect(addressRequestPath(h, f.publicKey)).toBe(addressRequestPath(f, h.publicKey));
    expect(addressRequestPath(h, f.publicKey)).toMatch(/^addr\/[0-9a-f]{32}\.bin$/);
    const sealed = sealAddressRequest({ ...DROP, share: '42' } as DropTarget, f.publicKey);
    expect(openAddressRequest(sealed, f)).toEqual(DROP); // the share id stays mine
    expect(() => openAddressRequest(sealed, h)).toThrow(AddressNoteError);
  });

  it('Fred connects a storage: his note reaches Hugo, who adopts his address and reads his places without any action', async () => {
    const { w, hugo, fred } = await world();
    const owner = fred.user.owner;
    expect(hugo.engine.book.contact(owner)!.sharingCert.location).toBeUndefined();
    const plan = planAddressDrops(hugo.engine.book.contacts().map((c) => ({ owner: c.owner, location: c.sharingCert.location })), {});
    expect(plan).toEqual({ create: [owner], remove: [] });
    const id = newLinkId();
    // Fred's note, dropped in Hugo's inbox (the drop's upload).
    const note = sealAddressNote(fred.user.sharing.cert, hugo.user.sharing.keyPair.publicKey);
    await hugo.user.storage.put(`inbox/${id}/${newInboxFile()}`, note);
    await hugo.user.storage.put(`inbox/${id}/${newInboxFile()}`, new Uint8Array([1, 2, 3])); // junk
    const notes = await readAddressInbox(hugo.user.storage, id, hugo.user.sharing.keyPair);
    expect(notes).toHaveLength(1);
    expect((await hugo.user.storage.list(`inbox/${id}/`)).length).toBe(1); // the junk is gone
    const c = hugo.engine.book.contact(owner)!;
    const cert = checkAddressNote(notes[0]!.cert, c);
    expect(cert.location).toBe(fred.user.location);
    const index = await indexOf(w, fred.user);
    expect(hugo.engine.adoptContactAddress(index)).toBe(true);
    const after = hugo.engine.book.contact(owner)!;
    expect(after.sharingCert.location).toBe(fred.user.location);
    expect(after.anchor).toBeDefined();
    expect(after.policy.follow).toBe(true);
    expect(after.policy.share).toBe(true);
    // Only once: an address already known is not replaced this way.
    expect(hugo.engine.adoptContactAddress(index)).toBe(false);
    const r = await hugo.engine.sync();
    expect(r.friends.find((f) => f.owner === owner)?.status).toBe('updated');
    expect([...friendSaves(hugo, owner).keys()]).toEqual(['osm:node/1']);
    // The drop is no longer wanted.
    expect(planAddressDrops(hugo.engine.book.contacts().map((k) => ({ owner: k.owner, location: k.sharingCert.location })), { [owner]: { id, drop: DROP } })).toEqual({ create: [], remove: [owner] });
  });

  it('refuses a note that is not that friend’s, an older certificate, or one without address', async () => {
    const { w, hugo, fred, before } = await world();
    const c = hugo.engine.book.contact(fred.user.owner)!;
    const mallory = makeUser(w, 'mallory');
    expect(() => checkAddressNote(mallory.sharing.cert, c)).toThrow(expect.objectContaining({ problem: 'notTheirs' }));
    expect(() => checkAddressNote(before, c)).toThrow(expect.objectContaining({ problem: 'noAddress' }));
    const known = { owner: fred.user.owner, sharingCert: fred.user.sharing.cert };
    const older = issueSharingCert(fred.user.identity, fred.user.sharing.keyPair.publicKey, { rotation: 0, location: 'https://old.example/tl/' });
    expect(() => checkAddressNote(older, known)).toThrow(expect.objectContaining({ problem: 'older' }));
    expect(() => checkAddressNote(fred.user.sharing.cert, c, [fred.user.owner])).toThrow(expect.objectContaining({ problem: 'notTheirs' }));
    expect(() => sealAddressNote(before, hugo.user.sharing.keyPair.publicKey)).toThrow(AddressNoteError);
    // Sealed to Hugo: Fred's own key does not open it.
    expect(() => openAddressNote(sealAddressNote(fred.user.sharing.cert, hugo.user.sharing.keyPair.publicKey), fred.user.sharing.keyPair)).toThrow(AddressNoteError);
    // An index that is not newer than what Hugo holds is not adopted.
    const removed = addDevice(w, makeUser(w, 'zoe'));
    await removed.engine.sync();
    expect(hugo.engine.adoptContactAddress(await indexOf(w, removed.user))).toBe(false); // not a contact
  });

  it('my drops: parsed leniently, one per contact without address; the friend’s marker follows the drop and the certificate', async () => {
    const { fred } = await world();
    const json = JSON.stringify({ a: { id: 'AbCdEf012345', drop: { ...DROP, share: '7' } }, b: { id: 'x', drop: DROP }, c: { id: 'AbCdEf012345', drop: { kind: 'ftp' } } });
    expect(parseAddressDrops(json)).toEqual({ a: { id: 'AbCdEf012345', drop: { ...DROP, share: '7' } } });
    expect(parseAddressDrops('nope')).toEqual({});
    expect(planAddressDrops([{ owner: 'x', removed: true }, { owner: 'y', location: 'https://y.example/' }, { owner: 'z' }], { x: { id: 'AbCdEf012345', drop: DROP } })).toEqual({ create: ['z'], remove: ['x'] });
    const m = addressNoteMark(DROP, fred.user.sharing.cert);
    expect(addressNoteMark({ ...DROP, url: 'https://cloud.example/public.php/dav/files/Other0123456789/' }, fred.user.sharing.cert)).not.toBe(m);
    expect(addressNoteMark(DROP, { ...fred.user.sharing.cert, rotation: 2 })).not.toBe(m);
  });
});
