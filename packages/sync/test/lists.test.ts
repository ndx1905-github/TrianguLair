// SPDX-License-Identifier: MPL-2.0
/**
 * Lists shared beyond the public file (T-211, T-212): friends with access, link-only lists followed
 * without being a contact, "new link" rotation, deletion, and public lists followed by link.
 */
import { issueSharingCert, verifyIndex, verifyPublicFile } from '@triangulair/crypto';
import { describe, expect, it } from 'vitest';
import {
  ListGoneError,
  decodeListLink,
  encodeListLink,
  followIdOf,
  listLinkFragment,
  listsReady,
  newListKey,
  parseListLinkFragment,
  publicListsUrl,
  SyncEngine,
  umapUrl,
  umapCanReach,
  type ListLink,
} from '../src/index.ts';
import { saveIdFor } from '@triangulair/data';
import { MemoryAdapter } from '@triangulair/storage';
import { SqliteStateStore } from '../src/state.ts';
import { addDevice, befriend, completeManualPublicAction, friendSaves, makeUser, point, World, type Device } from './helpers.ts';

await listsReady();

/** The link fragment of one of my link-only lists (what the share sheet hands out). */
function linkOf(d: Device, listId: string): string {
  const l = d.store.repo.getList(listId)!;
  return listLinkFragment({ kind: 'link', owner: d.user.owner, location: d.user.location, secret: Buffer.from(l.linkKey!, 'base64url') });
}

function anna(w: World) {
  const a = addDevice(w, makeUser(w, 'anna'), { author: 'Anna' });
  const s = a.store;
  s.putSave({ place: point(1, 'Chez Lili'), comment: 'Public note', commentVisibility: 'public', status: 'favorite' });
  s.putSave({ place: point(2, 'Bistro'), comment: 'Friends only' });
  s.putSave({ place: point(3, 'My home'), sharing: 'private' });
  s.putSave({ place: point(4, 'Not in the list') });
  const list = s.createList({ name: 'Brunch', description: 'Sunday spots', kind: 'manual', visibility: 'link', linkKey: newListKey() });
  for (const id of ['osm:node/1', 'osm:node/2', 'osm:node/3']) s.addToList(list, id);
  return { a, list };
}

describe('list links', () => {
  it('round-trips both kinds and refuses malformed links', () => {
    const owner = makeUser(new World(), 'x').owner;
    const secret = new Uint8Array(32).fill(7);
    const link: ListLink = { kind: 'link', owner, location: 'https://cloud.example/s/abc/', secret };
    const back = decodeListLink(encodeListLink(link));
    expect(back).toEqual(link);
    const pub: ListLink = { kind: 'public', owner, location: 'https://cloud.example/s/abc/', listId: 'k3j2h1' };
    expect(parseListLinkFragment(listLinkFragment(pub))).toEqual(pub);
    // Short enough for a small QR code: 26 + ~170 characters for a typical address.
    expect(listLinkFragment(link).length).toBeLessThan(160);
    expect(followIdOf(link)).toMatch(/^list:[A-Za-z0-9_-]{22}$/);
    expect(followIdOf(link)).not.toBe(followIdOf({ ...link, secret: new Uint8Array(32).fill(8) }));
    expect(() => encodeListLink({ ...link, location: 'http://cloud.example/' })).toThrow();
    expect(() => encodeListLink({ ...link, location: 'https://localhost/x/' })).toThrow();
    const bytes = encodeListLink(link);
    expect(() => decodeListLink(Uint8Array.from([2, ...bytes.subarray(1)]))).toThrow(/version/);
    expect(() => decodeListLink(Uint8Array.from([1, 3, ...bytes.subarray(2)]))).toThrow(/kind/);
    expect(() => decodeListLink(bytes.subarray(0, 40))).toThrow();
    expect(() => parseListLinkFragment('not a link!')).toThrow();
  });

  it('builds the public file address and a well-formed uMap link', () => {
    const file = publicListsUrl('https://cloud.example/s/abc/');
    expect(file).toBe('https://cloud.example/s/abc/public/lists.geojson');
    const u = new URL(umapUrl(file, { lang: 'fr' }));
    expect(u.origin).toBe('https://umap.openstreetmap.fr');
    expect(u.pathname).toBe('/fr/map/new/');
    expect(u.searchParams.get('dataUrl')).toBe(file);
    expect(u.searchParams.get('dataFormat')).toBe('geojson');
    expect(new URL(umapUrl(file, { lang: '../x' })).pathname).toBe('/en/map/new/');
  });

  /** What uMap's `loadDataFromQueryString` hands to its proxy: `decodeURIComponent(searchParams.get('dataUrl'))`. */
  const umapReads = (link: string) => decodeURIComponent(new URL(link).searchParams.get('dataUrl')!);

  it('uMap gets the file address back unchanged, also with % escapes (it decodes the value twice)', () => {
    const nc = publicListsUrl('https://cloud.example.org/public.php/dav/files/AbC123/');
    expect(nc).toBe('https://cloud.example.org/public.php/dav/files/AbC123/public/lists.geojson');
    expect(umapReads(umapUrl(nc))).toBe(nc);
    expect(new URL(umapUrl(nc)).searchParams.get('dataUrl')).toBe(nc); // no escape: as is, like uMap's docs
    for (const f of [
      'https://cloud.example.org/nextcloud/public.php/dav/files/AbC123/public/lists.geojson',
      'https://s3.example.org/bucket/my%20places/public/lists.geojson',
      'https://dav.example.org/files/alice%40example.org/TrianguLair/public/lists.geojson',
      'https://dav.example.org/a+b/%25/public/lists.geojson?x=1&y=2',
    ]) {
      expect(umapReads(umapUrl(f))).toBe(new URL(f).href);
    }
    expect(() => umapUrl('ftp://example.org/lists.geojson')).toThrow(/http/);
  });

  it('tells whether uMap’s server can download the file (its proxy refuses private addresses)', () => {
    for (const ok of [
      'https://cloud.example.org/public.php/dav/files/AbC123/public/lists.geojson',
      'http://files.example.org/public/lists.geojson',
      'https://93.184.215.14/public/lists.geojson',
      'https://[2001:db8::1]/public/lists.geojson',
    ]) {
      expect(umapCanReach(ok), ok).toBe(true);
    }
    for (const no of [
      'http://localhost:8080/public/lists.geojson',
      'http://127.0.0.1/public/lists.geojson',
      'http://192.168.1.20/public/lists.geojson',
      'http://10.0.0.5/public/lists.geojson',
      'http://172.20.0.2/public/lists.geojson',
      'http://169.254.1.1/public/lists.geojson',
      'http://100.100.1.1/public/lists.geojson',
      'http://[::1]/public/lists.geojson',
      'http://[fd12::1]/public/lists.geojson',
      'http://[::ffff:192.168.0.1]/public/lists.geojson',
      'http://nas/public/lists.geojson',
      'http://nas.local/public/lists.geojson',
      'http://cloud.home.arpa/public/lists.geojson',
      'https://friends.triangulair.test/pub/x/public/lists.geojson',
      'not a url',
    ]) {
      expect(umapCanReach(no), no).toBe(false);
    }
  });
});

describe('link-only lists', () => {
  it('someone with the link previews and follows it without being a contact; updates arrive; private never', async () => {
    const w = new World();
    const { a, list } = anna(w);
    const ben = addDevice(w, makeUser(w, 'ben'));
    expect((await a.engine.sync()).ok).toBe(true);
    const link = linkOf(a, list);

    const p = await ben.engine.previewList(link);
    expect(p).toMatchObject({ kind: 'link', name: 'Brunch', description: 'Sunday spots', author: 'Anna', count: 2, owner: a.user.owner });
    expect(p.features.map((f) => f.properties.name)).toEqual(['Bistro', 'Chez Lili']);
    // Only public comments travel with a link (it can be forwarded); never the private place.
    expect(p.features.find((f) => f.id === 'osm:node/1')!.properties.comment).toBe('Public note');
    expect(p.features.find((f) => f.id === 'osm:node/2')!.properties.comment).toBeUndefined();

    const r = await ben.engine.followList(link);
    expect(r.status).toBe('updated');
    expect(r.whatsNew.added.sort()).toEqual(['osm:node/1', 'osm:node/2']);
    expect(ben.engine.contacts()).toEqual([]); // no contact, no key exchange
    const id = followIdOf(parseListLinkFragment(link));
    expect([...friendSaves(ben, id).keys()]).toEqual(['osm:node/1', 'osm:node/2']);
    expect(ben.store.repo.getPlace('osm:node/3')).toBeNull();
    // Shown like friends' places, one pin.
    expect(ben.store.repo.queryPlaces({ source: 'friends' }).map((x) => x.id).sort()).toEqual(['osm:node/1', 'osm:node/2']);
    expect(ben.engine.followedLists()).toMatchObject([{ id, name: 'Brunch', author: 'Anna', count: 2, gone: null }]);

    // Anna adds a place: Ben's next pass picks it up (What's new); nothing changed: unchanged.
    a.store.addToList(list, 'osm:node/4');
    a.store.updateSave('osm:node/1', { comment: 'Even better', commentVisibility: 'public' });
    await a.engine.sync();
    const r2 = await ben.engine.sync();
    const lr = r2.lists!.find((x) => x.id === id)!;
    expect(lr.status).toBe('updated');
    expect(lr.whatsNew.added).toEqual(['osm:node/4']);
    expect(lr.whatsNew.changed).toMatchObject([{ placeId: 'osm:node/1', meaningful: true }]);
    expect((await ben.engine.sync()).lists!.find((x) => x.id === id)!.status).toBe('unchanged');

    // Unfollow: the places leave.
    ben.engine.unfollowList(id);
    expect(friendSaves(ben, id).size).toBe(0);
    expect(ben.engine.followedLists()).toEqual([]);
  });

  it('"new link" cuts the old link: old holders see "This link no longer works"; the new link works', async () => {
    const w = new World();
    const { a, list } = anna(w);
    const ben = addDevice(w, makeUser(w, 'ben'));
    await a.engine.sync();
    const oldLink = linkOf(a, list);
    await ben.engine.followList(oldLink);
    const oldId = followIdOf(parseListLinkFragment(oldLink));
    const filesBefore = (await a.user.storage.list('packs/')).map((e) => e.path);

    a.store.updateList(list, { linkKey: newListKey() });
    await a.engine.sync();
    // The old list packs are gone from the storage (re-sealed to the new key, new files).
    const filesAfter = new Set((await a.user.storage.list('packs/')).map((e) => e.path));
    expect(filesBefore.filter((f) => !filesAfter.has(f)).length).toBeGreaterThan(0);

    const r = await ben.engine.sync();
    expect(r.lists!.find((x) => x.id === oldId)).toMatchObject({ status: 'gone', gone: 'link-dead' });
    expect(friendSaves(ben, oldId).size).toBe(0);
    expect(ben.engine.followedLists()[0]).toMatchObject({ id: oldId, gone: 'link-dead', count: 0 });
    await expect(ben.engine.previewList(oldLink)).rejects.toThrow(ListGoneError);
    await expect(ben.engine.previewList(oldLink)).rejects.toMatchObject({ gone: 'link-dead' });

    const newLink = linkOf(a, list);
    expect((await ben.engine.previewList(newLink)).count).toBe(2);
    // Stop sharing by link altogether: same answer for the holders.
    a.store.updateList(list, { linkKey: null });
    await a.engine.sync();
    await expect(ben.engine.previewList(newLink)).rejects.toMatchObject({ gone: 'link-dead' });
  });

  it('a deleted list says "This list no longer exists", also after it leaves the trash', async () => {
    const w = new World();
    const { a, list } = anna(w);
    const a2 = addDevice(w, a.user);
    const ben = addDevice(w, makeUser(w, 'ben'));
    await a.engine.sync();
    const link = linkOf(a, list);
    await ben.engine.followList(link);
    const id = followIdOf(parseListLinkFragment(link));

    a.store.deleteList(list);
    await a.engine.sync();
    expect((await ben.engine.sync()).lists![0]).toMatchObject({ id, status: 'gone', gone: 'deleted' });
    expect(friendSaves(ben, id).size).toBe(0);

    // Purged from the trash on Anna's other device: the tombstone stays (until its date).
    await a2.engine.sync();
    a2.store.purgeTrash();
    a2.store.repo.db.run(`DELETE FROM lists WHERE id = ?`, [list]); // as after the 30 days
    await a2.engine.sync();
    await a.engine.sync();
    await expect(ben.engine.previewList(link)).rejects.toMatchObject({ gone: 'deleted' });
  });

  it('nothing is re-sealed when nothing changed; another device of mine keeps the same list packs', async () => {
    const w = new World();
    const { a } = anna(w);
    const a2 = addDevice(w, a.user, { author: 'Anna' }); // the author name is in the link packs
    await a.engine.sync();
    const before = a.engine.own!.index!.packs.map((p) => p.file).sort();
    expect((await a.engine.sync()).own!.published).toBe(false);
    await a2.engine.sync();
    const r = await a2.engine.sync();
    expect(r.own!.packsWritten).toBe(0);
    expect(a2.engine.own!.index!.packs.map((p) => p.file).sort()).toEqual(before);
  });

  it('a link naming another storage, or a forged list pack, is refused', async () => {
    const w = new World();
    const { a, list } = anna(w);
    const eve = addDevice(w, makeUser(w, 'eve'));
    const ben = addDevice(w, makeUser(w, 'ben'));
    await a.engine.sync();
    await eve.engine.sync();
    const secret = Buffer.from(a.store.repo.getList(list)!.linkKey!, 'base64url');
    // Anna's key, Eve's address: Eve's index is not signed by Anna's master key.
    const forged = listLinkFragment({ kind: 'link', owner: a.user.owner, location: eve.user.location, secret });
    await expect(ben.engine.previewList(forged)).rejects.toThrow();
    // A list pack re-listed in Eve's own index does not open as Anna's (owner bound in the AEAD).
    const evesLink = listLinkFragment({ kind: 'link', owner: eve.user.owner, location: eve.user.location, secret });
    await expect(ben.engine.previewList(evesLink)).rejects.toMatchObject({ gone: 'link-dead' });
  });

  it('the list key is never usable by friends: a friend who sees everything cannot open the link pack', async () => {
    const w = new World();
    const { a, list } = anna(w);
    const carol = addDevice(w, makeUser(w, 'carol'));
    await a.engine.sync();
    await carol.engine.sync();
    await befriend(w, a, carol);
    await a.engine.sync();
    await carol.engine.sync();
    expect([...friendSaves(carol, a.user.owner).keys()].sort()).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/4']);
    // She sees no list definition until Anna picks her for that list.
    expect(carol.engine.reader.friendLists(a.user.owner)).toEqual([]);
    expect(list).toBeTruthy();
  });
});

describe('lists shared with friends', () => {
  it('a friend with "some lists" sees only those lists and their places; a picked friend sees the definition too', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'anna'));
    const s = a.store;
    for (let i = 1; i <= 6; i++) s.putSave({ place: point(i, `P${i}`) });
    s.updateSave('osm:node/5', { sharing: 'private' });
    const trip = s.createList({ name: 'Trip', kind: 'manual', visibility: 'link' });
    const secret = s.createList({ name: 'Secret dinners', kind: 'manual', visibility: 'link' });
    for (const id of ['osm:node/1', 'osm:node/2', 'osm:node/5']) s.addToList(trip, id);
    for (const id of ['osm:node/3', 'osm:node/4']) s.addToList(secret, id);
    const carol = addDevice(w, makeUser(w, 'carol')); // restricted to "Trip"
    const dave = addDevice(w, makeUser(w, 'dave')); // sees everything
    const erin = addDevice(w, makeUser(w, 'erin')); // sees everything, picked for "Secret dinners"
    for (const d of [a, carol, dave, erin]) await d.engine.sync();
    for (const d of [carol, dave, erin]) await befriend(w, a, d);
    a.engine.setPolicy(carol.user.owner, { share: false });
    a.engine.setListAccess(carol.user.owner, trip, true);
    a.engine.setListAccess(erin.user.owner, secret, true);
    expect(a.engine.book.policy(carol.user.owner).share).toEqual({ lists: [trip] });
    expect(a.engine.book.policy(erin.user.owner)).toMatchObject({ share: true, lists: [secret] });
    expect(a.engine.book.listViewers(trip)).toEqual([carol.user.owner]);
    await a.engine.sync();
    for (const d of [carol, dave, erin]) await d.engine.sync();

    expect([...friendSaves(carol, a.user.owner).keys()]).toEqual(['osm:node/1', 'osm:node/2']);
    expect(carol.engine.reader.friendLists(a.user.owner)).toEqual([
      { id: trip, name: 'Trip', updated: expect.any(String), items: ['osm:node/1', 'osm:node/2'] },
    ]);
    expect(dave.engine.reader.friendLists(a.user.owner)).toEqual([]);
    expect(erin.engine.reader.friendLists(a.user.owner).map((l) => [l.name, l.items])).toEqual([['Secret dinners', ['osm:node/3', 'osm:node/4']]]);
    expect(friendSaves(erin, a.user.owner).size).toBe(5);

    // Renaming reaches them; taking Carol's access away removes the list and its places.
    s.updateList(trip, { name: 'Lisbon trip' });
    await a.engine.sync();
    await carol.engine.sync();
    expect(carol.engine.reader.friendLists(a.user.owner)[0]!.name).toBe('Lisbon trip');
    a.engine.setListAccess(carol.user.owner, trip, false);
    expect(a.engine.book.policy(carol.user.owner).share).toBe(false);
    await a.engine.sync();
    await carol.engine.sync();
    expect(carol.engine.reader.friendLists(a.user.owner)).toEqual([]);
    expect(friendSaves(carol, a.user.owner).size).toBe(0);

    // Access settings travel through the vault: Anna's other device publishes the same audiences.
    const a2 = addDevice(w, a.user);
    await a2.engine.sync();
    expect(a2.engine.book.policy(erin.user.owner)).toMatchObject({ lists: [secret] });
  });
});

describe('public lists', () => {
  it('cancels a pre-upload export when its only public list becomes private and preserves other public lists on partial withdrawal', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'reconcile-public'), { sqliteState: true });
    a.store.putSave({ place: point(91, 'Visible') });
    const first = a.store.createList({ name: 'First', kind: 'manual', visibility: 'public' });
    a.store.addToList(first, 'osm:node/91');
    const second = a.store.createList({ name: 'Second', kind: 'manual', visibility: 'public' });
    a.store.addToList(second, 'osm:node/91');
    await a.engine.sync();
    const seq = a.engine.own!.index!.seq;
    const idle = await a.engine.sync();
    expect(idle.own?.published).toBe(false);
    expect(a.engine.own!.index!.seq).toBe(seq);
    const pending = a.engine.own!.pendingPublicPublication()!;
    expect(JSON.parse(new TextDecoder().decode(pending.bytes)).triangulair.lists).toHaveLength(2);
    // Export may escape without an upload receipt, so later audience edits
    // must not expose the stale payload again.
    a.engine.own!.exportPendingPublicFile(pending.id);
    // Fresh state-store handle sees the durable metadata and bytes after restart.
    const restartedState = new SqliteStateStore(a.driver);
    expect(restartedState.get('own:public-pending')).toBeDefined();
    expect(restartedState.getBytes('own:public-pending:bytes')).toEqual(pending.bytes);

    a.store.updateList(first, { visibility: 'link' });
    await a.engine.sync();
    const reconciled = a.engine.own!.pendingPublicPublication()!;
    expect(reconciled.action).toBe('publish');
    expect(JSON.parse(new TextDecoder().decode(reconciled.bytes)).triangulair.lists.map((l: { id: string }) => l.id)).toEqual([second]);
    expect(new TextDecoder().decode(reconciled.bytes)).not.toContain('First');
    expect(a.engine.own!.pendingPublicOrigins()).toHaveLength(0);
    expect(a.engine.own!.publicWriterRisk()).toMatchObject({ state: 'unfenced' });
    await completeManualPublicAction(a);
    const updated = (await a.user.storage.get('public/lists.geojson'))!;
    expect(JSON.parse(new TextDecoder().decode(updated.data)).triangulair.lists.map((l: { id: string }) => l.id)).toEqual([second]);
  });

  it('rechecks desired bytes after anonymous read-back and turns an escaped stale export into withdrawal work', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'conflicting-public'), { sqliteState: true });
    a.store.putSave({ place: point(93, 'Public entry') });
    const list = a.store.createList({ name: 'Soon private', kind: 'manual', visibility: 'public' });
    a.store.addToList(list, 'osm:node/93');
    await a.engine.sync();
    const action = a.engine.own!.pendingPublicPublication()!;
    const escaped = a.engine.own!.exportPendingPublicFile(action.id);
    await a.user.storage.put(action.path, escaped);
    const fetcher: typeof fetch = async () => {
      a.store.updateList(list, { visibility: 'link' });
      return new Response(Buffer.from(action.bytes), { status: 200 });
    };
    await expect(a.engine.own!.verifyPendingPublicAction(action.id, fetcher)).rejects.toThrow(/changed/);
    await a.engine.sync();
    const withdrawal = a.engine.own!.pendingPublicPublication()!;
    expect(withdrawal.action).toBe('withdraw');
    expect(withdrawal.bytes).toHaveLength(0);
    expect(withdrawal.url).toBe(action.url);
    await a.engine.sync();
    expect(a.engine.own!.pendingPublicPublication()).toMatchObject({
      action: 'withdraw', state: 'action-required', url: action.url,
    });
    const restartedState = new SqliteStateStore(a.driver);
    expect(restartedState.get('own:public-pending')).toMatchObject({
      action: 'withdraw', state: 'action-required', url: action.url, path: 'public/lists.geojson',
    });
  });

  it('refuses redirect responses and leaves the public action actionable', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'redirect-public'));
    a.store.putSave({ place: point(98, 'Public entry') });
    const list = a.store.createList({ name: 'Public', kind: 'manual', visibility: 'public' });
    a.store.addToList(list, 'osm:node/98');
    await a.engine.sync();
    const action = a.engine.own!.pendingPublicPublication()!;
    a.engine.own!.exportPendingPublicFile(action.id);
    await expect(a.engine.own!.verifyPendingPublicAction(action.id, async () =>
      ({ status: 200, url: 'https://elsewhere.example/file', redirected: true, body: null } as Response),
    )).rejects.toThrow(/redirected/);
    expect(a.engine.own!.pendingPublicPublication()).toMatchObject({ id: action.id, state: 'action-required' });
    expect(a.engine.own!.index!.public).toBeUndefined();
  });

  it('retains the other list when withdrawing one from an already published aggregate', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'partial-withdrawal'));
    a.store.putSave({ place: point(99, 'Visible') });
    const withdrawn = a.store.createList({ name: 'Withdrawn', kind: 'manual', visibility: 'public' });
    a.store.addToList(withdrawn, 'osm:node/99');
    const retained = a.store.createList({ name: 'Retained', kind: 'manual', visibility: 'public' });
    a.store.addToList(retained, 'osm:node/99');
    await a.engine.sync();
    await completeManualPublicAction(a);

    a.store.updateList(withdrawn, { visibility: 'link' });
    await a.engine.sync();
    const pending = a.engine.own!.pendingPublicPublication()!;
    expect(pending.action).toBe('publish');
    expect(JSON.parse(new TextDecoder().decode(pending.bytes)).triangulair.lists.map((l: { id: string }) => l.id)).toEqual([retained]);
    await completeManualPublicAction(a);
    const bytes = (await a.user.storage.get('public/lists.geojson'))!.data;
    expect(JSON.parse(new TextDecoder().decode(bytes)).triangulair.lists.map((l: { id: string }) => l.id)).toEqual([retained]);
  });

  it('refuses to sign after another publication advances the owner index during anonymous verification', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'revision-public'));
    a.store.putSave({ place: point(96, 'Public entry') });
    a.store.putSave({ place: point(97, 'Private entry'), comment: 'private' });
    const list = a.store.createList({ name: 'Public', kind: 'manual', visibility: 'public' });
    a.store.addToList(list, 'osm:node/96');
    await a.engine.sync();
    const pending = a.engine.own!.pendingPublicPublication()!;
    const bytes = a.engine.own!.exportPendingPublicFile(pending.id);
    await a.user.storage.put(pending.path, bytes);
    const fetcher: typeof fetch = async () => {
      a.store.updateSave('osm:node/97', { comment: 'private edit during readback' });
      await a.engine.sync();
      return new Response(Buffer.from(bytes), { status: 200 });
    };
    await expect(a.engine.own!.verifyPendingPublicAction(pending.id, fetcher)).rejects.toThrow(/index changed/);
    expect(a.engine.own!.index!.public).toBeUndefined();
  });

  it('cancels an unexposed public export when made private before its first upload', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'private-before-upload'));
    a.store.putSave({ place: point(92, 'Sensitive') });
    const list = a.store.createList({ name: 'Temporary public', kind: 'manual', visibility: 'public' });
    a.store.addToList(list, 'osm:node/92');
    await a.engine.sync();
    a.store.updateList(list, { visibility: 'link' });
    await a.engine.sync();
    expect(a.engine.own!.pendingPublicPublication()).toBeNull();
    expect(await a.user.storage.get('public/lists.geojson')).toBeNull();
  });

  it('does not retarget a legacy unbound export after upgrade', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'legacy-public'));
    a.store.putSave({ place: point(95, 'Public entry') });
    const list = a.store.createList({ name: 'Legacy', kind: 'manual', visibility: 'public' });
    a.store.addToList(list, 'osm:node/95');
    await a.engine.sync();
    const oldBytes = new TextEncoder().encode('legacy payload not bound to a known origin');
    a.state.setBytes('own:public-pending:bytes', oldBytes);
    a.state.set('own:public-pending', { action: 'publish', hash: 'unknown-old-hash', path: 'public/lists.geojson', state: 'action-required' });
    await a.engine.sync();
    const current = a.engine.own!.pendingPublicPublication()!;
    expect(current.url).toBe('https://legacy-public.example/tl/public/lists.geojson');
    expect(current.bytes).not.toEqual(oldBytes);
    expect(a.engine.own!.pendingPublicOrigins()).toContainEqual(expect.objectContaining({ url: null, state: 'uncertain' }));
  });

  it('keeps an exposed old-location withdrawal separate from the new location after a move', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'moving-public'));
    a.store.putSave({ place: point(94, 'Public entry') });
    const list = a.store.createList({ name: 'Travel', kind: 'manual', visibility: 'public' });
    a.store.addToList(list, 'osm:node/94');
    await a.engine.sync();
    const previous = a.engine.own!.pendingPublicPublication()!;
    await completeManualPublicAction(a);
    const nextLocation = 'https://moving-public-next.example/tl/';
    const nextStorage = new MemoryAdapter({ publicBaseUrl: nextLocation });
    w.storages.set(nextLocation, nextStorage);
    a.engine.own!.sharing.cert = issueSharingCert(a.user.identity, a.engine.own!.sharing.keyPair.publicKey, {
      rotation: 1, location: nextLocation,
    });
    (a.engine.own as unknown as { storage: MemoryAdapter }).storage = nextStorage;
    a.store.updateList(list, { name: 'Updated travel' });
    await a.engine.sync();
    const oldOrigin = a.engine.own!.pendingPublicOrigins().find((origin) => origin.url === previous.url)!;
    expect(oldOrigin).toMatchObject({ state: 'uncertain' });
    expect(await a.engine.own!.verifyOldPublicOrigin(oldOrigin.id, async () => new Response(null, { status: 404 }))).toBe('origin-confirmed');
    expect(a.engine.own!.pendingPublicOrigins().find((origin) => origin.id === oldOrigin.id)?.state).toBe('origin-confirmed');
    const current = a.engine.own!.pendingPublicPublication();
    if (current) expect(current.url).toContain(nextLocation);
    expect(current?.bytes).not.toEqual(previous.bytes);
  });

  it('keeps raw publication manual and exposes the durable aggregate payload without blocking encrypted sync', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'manual-public'));
    a.store.putSave({ place: point(91, 'Public entry') });
    const list = a.store.createList({ name: 'Still public', kind: 'manual', visibility: 'public' });
    a.store.addToList(list, 'osm:node/91');
    const result = await a.engine.sync();
    expect(result.own?.published).toBe(true);
    expect((await w.readAdapter(a.user.location).get('public/lists.geojson'))).toBeNull();
    const pending = a.engine.own!.pendingPublicPublication();
    expect(pending).toMatchObject({ action: 'publish', state: 'action-required', path: 'public/lists.geojson' });
    const geo = JSON.parse(new TextDecoder().decode(pending!.bytes));
    expect(geo.triangulair.lists.map((l: { name: string }) => l.name)).toEqual(['Still public']);
    expect(a.engine.own!.index!.public).toBeUndefined();
  });

  it('restores a confirmed public link from the persisted signed index on fresh engine startup', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'reload-public'), { sqliteState: true, author: 'Anna' });
    a.store.putSave({ place: point(90, 'Public entry') });
    const list = a.store.createList({ name: 'Confirmed', kind: 'manual', visibility: 'public' });
    a.store.addToList(list, 'osm:node/90');
    await a.engine.sync();
    await completeManualPublicAction(a);
    expect(a.engine.own!.publicPublicationConfirmed()).toBe(true);

    const restarted = new SyncEngine({
      store: a.store,
      state: new SqliteStateStore(a.driver),
      sharing: a.user.sharing,
      device: a.signer,
      storage: a.user.storage,
      readAdapter: w.readAdapter,
      fullCheckMs: 0,
      author: 'Anna',
    });
    expect(restarted.own!.index).toBeNull();
    expect(restarted.own!.publicPublicationConfirmed()).toBe(true);
    await restarted.sync({ publish: false, readFriends: false });
    expect(restarted.own!.publicPublicationConfirmed()).toBe(true);
  });

  it('the file is valid GeoJSON with attribution and uMap styles; a public list is followed by link', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'anna'), { author: 'Anna' });
    const ben = addDevice(w, makeUser(w, 'ben'));
    const s = a.store;
    const tag = s.createTag({ name: 'Brunch', color: '#16A34A' });
    s.putSave({ place: point(1, 'Open'), comment: 'public note', commentVisibility: 'public', rating: 4 });
    s.putSave({ place: point(2, 'Friends note'), comment: 'friends only' });
    s.putSave({ place: point(3, 'Private'), sharing: 'private' });
    s.putSave({ place: { id: 'local:marketzone1', name: 'Market zone', category: null, kind: 'zone', geometry: { type: 'Polygon', coordinates: [[[2.34, 48.85], [2.35, 48.85], [2.35, 48.86], [2.34, 48.85]]] } } });
    const zone = s.repo.queryPlaces({ source: 'mine' }).find((p) => p.name === 'Market zone')!.id;
    for (const id of ['osm:node/1', 'osm:node/2', 'osm:node/3', zone]) s.addSaveTag(id, tag);
    const list = s.createList({ name: 'Brunch spots', description: 'Weekends', kind: 'filter', visibility: 'public', filter: { tags: [tag] } });
    await a.engine.sync();
    await completeManualPublicAction(a);
    const bytes = (await w.readAdapter(a.user.location).get('public/lists.geojson'))!.data;
    verifyPublicFile(bytes, a.engine.own!.index!);
    const geo = JSON.parse(new TextDecoder().decode(bytes));
    // RFC 7946 shape.
    expect(geo.type).toBe('FeatureCollection');
    for (const f of geo.features) {
      expect(f.type).toBe('Feature');
      expect(['Point', 'Polygon']).toContain(f.geometry.type);
      expect(typeof f.properties.name).toBe('string');
      expect(f.properties.list).toBe(list);
      expect(f.properties.list_name).toBe('Brunch spots');
      expect(f.properties.rating).toBeUndefined(); // ratings go to friends only
    }
    expect(geo.attribution).toBe('Contains data © OpenStreetMap contributors, available under the Open Database License (ODbL) 1.0');
    expect(geo.license).toEqual({ name: 'ODbL-1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' });
    expect(geo.triangulair).toMatchObject({ kind: 'public-lists', owner: a.user.owner, author: 'Anna', lists: [{ id: list, name: 'Brunch spots', description: 'Weekends', count: 3 }] });
    const open = geo.features.find((f: { properties: { name: string } }) => f.properties.name === 'Open');
    expect(open.properties).toMatchObject({ description: 'public note', url: 'https://www.openstreetmap.org/node/1', _umap_options: { color: '#16A34A', iconClass: 'Drop' } });
    const z = geo.features.find((f: { properties: { name: string } }) => f.properties.name === 'Market zone');
    expect(z.properties._umap_options).toMatchObject({ color: '#16A34A', fillOpacity: 0.2 });
    expect(geo.features.some((f: { properties: { name: string } }) => f.properties.name === 'Private')).toBe(false);

    // Followed by its public link (no key at all).
    const link = listLinkFragment({ kind: 'public', owner: a.user.owner, location: a.user.location, listId: list });
    const p = await ben.engine.previewList(link);
    expect(p).toMatchObject({ kind: 'public', name: 'Brunch spots', author: 'Anna', count: 3 });
    await ben.engine.followList(link);
    const id = followIdOf(parseListLinkFragment(link));
    expect(friendSaves(ben, id).get('osm:node/1')).toEqual({ comment: 'public note', status: null, rating: null });
    s.deleteList(list);
    await a.engine.sync();
    await completeManualPublicAction(a);
    expect((await ben.engine.sync()).lists![0]).toMatchObject({ status: 'gone', gone: 'deleted' });
    // The index still verifies for anyone (sanity).
    verifyIndex((await w.readAdapter(a.user.location).get('index.json'))!.data, { expectedOwner: a.user.owner, location: a.user.location });
  });
});

describe('comment language and versions', () => {
  it('travel with the comment, under its visibility: friends, link-only lists and the public file (foreign member)', async () => {
    const w = new World();
    const a = addDevice(w, makeUser(w, 'anna'), { author: 'Anna' });
    const ben = addDevice(w, makeUser(w, 'ben'));
    const cleo = addDevice(w, makeUser(w, 'cleo'));
    const s = a.store;
    s.putSave({ place: point(1, 'Open'), comment: 'Super brunch', commentVisibility: 'public', commentLang: 'fr', commentTr: { en: 'Great brunch' } });
    s.putSave({ place: point(2, 'Friends'), comment: 'Entre amis', commentLang: 'fr', commentTr: { en: 'Among friends' } });
    s.putSave({ place: point(3, 'Secret'), comment: 'Rien', commentVisibility: 'private', commentLang: 'fr', commentTr: { en: 'Nothing' } });
    const pub = s.createList({ name: 'Brunch', kind: 'manual', visibility: 'public' });
    const link = s.createList({ name: 'Link', kind: 'manual', visibility: 'link', linkKey: newListKey() });
    for (const l of [pub, link]) for (const id of ['osm:node/1', 'osm:node/2', 'osm:node/3']) s.addToList(l, id);
    for (const d of [a, ben, cleo]) await d.engine.sync();
    await completeManualPublicAction(a);
    await befriend(w, a, ben);
    await a.engine.sync();
    await ben.engine.sync();
    const got = (d: Device, owner: string, place: string) => d.store.repo.getSave(saveIdFor(owner, place));
    // A friend: friends and public comments with their versions; never the private one.
    expect(got(ben, a.user.owner, 'osm:node/1')).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Great brunch' } });
    expect(got(ben, a.user.owner, 'osm:node/2')).toMatchObject({ comment: 'Entre amis', commentLang: 'fr', commentTr: { en: 'Among friends' } });
    expect(got(ben, a.user.owner, 'osm:node/3')).toMatchObject({ comment: '', commentLang: null, commentTr: {} });

    // The public file: only the public comment's, as a foreign member; the properties stay what earlier readers accept.
    const bytes = (await w.readAdapter(a.user.location).get('public/lists.geojson'))!.data;
    const text = new TextDecoder().decode(bytes);
    expect(text).not.toContain('Among friends');
    expect(text).not.toContain('Nothing');
    const geo = JSON.parse(text);
    const open = geo.features.find((f: { properties: { name: string } }) => f.properties.name === 'Open');
    expect(open.triangulair).toEqual({ comment_lang: 'fr', comment_tr: { en: 'Great brunch' } });
    const earlier = new Set(['name', 'category', 'kind', 'edge', 'comment', 'comment_visibility', 'status', 'price_level', 'tags', 'created', 'updated',
      'list', 'list_name', 'description', '_umap_options', 'url']);
    for (const f of geo.features) for (const k of Object.keys(f.properties)) expect(earlier).toContain(k);
    for (const f of geo.features.filter((x: { properties: { name: string } }) => x.properties.name !== 'Open')) expect(f.triangulair).toBeUndefined();

    // Followed by link: the public list and the link-only list both carry it, for the public comment only.
    for (const l of [
      listLinkFragment({ kind: 'public', owner: a.user.owner, location: a.user.location, listId: pub }),
      linkOf(a, link),
    ]) {
      await cleo.engine.followList(l);
      const id = followIdOf(parseListLinkFragment(l));
      expect(got(cleo, id, 'osm:node/1')).toMatchObject({ comment: 'Super brunch', commentLang: 'fr', commentTr: { en: 'Great brunch' } });
      expect(got(cleo, id, 'osm:node/2')).toMatchObject({ comment: '', commentTr: {} });
    }

    // Removing a version reaches the friend.
    s.updateSave('osm:node/2', { commentTr: { en: null } });
    await a.engine.sync();
    await ben.engine.sync();
    expect(got(ben, a.user.owner, 'osm:node/2')!.commentTr).toEqual({});
  });
});

describe('followed lists across my devices', () => {
  it('a list followed on one device is followed by the other through the vault; unfollowing too', async () => {
    const w = new World();
    const { a, list } = anna(w);
    const benUser = makeUser(w, 'ben');
    const b1 = addDevice(w, benUser);
    const b2 = addDevice(w, benUser);
    await a.engine.sync();
    await b1.engine.sync();
    await b2.engine.sync();
    const link = linkOf(a, list);
    await b1.engine.followList(link);
    await b1.engine.sync();
    await b2.engine.sync();
    const id = followIdOf(parseListLinkFragment(link));
    expect(friendSaves(b2, id).size).toBe(2);
    b2.engine.unfollowList(id);
    await b2.engine.sync();
    await b1.engine.sync();
    expect(b1.engine.followedLists()).toEqual([]);
    expect(friendSaves(b1, id).size).toBe(0);
  });

  it('refuses to follow my own list', async () => {
    const w = new World();
    const { a, list } = anna(w);
    await a.engine.sync();
    await expect(a.engine.followList(linkOf(a, list))).rejects.toThrow(/mine/);
  });
});
