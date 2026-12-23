// SPDX-License-Identifier: MPL-2.0
/**
 * One public file per list (0.9.0-beta.48): a list's file carries that list only, never my name
 * unless I switched it on for that list, and the index-listed `public/lists.geojson` is a manifest
 * that names no list once there are several. Followed links read the list's own file, verified
 * against the manifest's hashes; uMap gets the list's own file.
 */
import { packHash, verifyPublicFile } from '@triangulair/crypto';
import { describe, expect, it } from 'vitest';
import { followIdOf, listLinkFragment, parseListLinkFragment, publicListPath, publicListUrl, umapUrl } from '../src/index.ts';
import { addDevice, friendSaves, makeUser, point, World } from './helpers.ts';

const dec = (b: Uint8Array) => new TextDecoder().decode(b);

async function twoPublicLists() {
  const w = new World();
  const a = addDevice(w, makeUser(w, 'anna'), { author: 'Anna Example' });
  const ben = addDevice(w, makeUser(w, 'ben'));
  const s = a.store;
  s.putSave({ place: point(1, 'Brunch place'), comment: 'Great pancakes', commentVisibility: 'public' });
  s.putSave({ place: point(2, 'Friends place'), comment: 'friends only comment' });
  s.putSave({ place: point(3, 'Secret place'), comment: 'only me comment', commentVisibility: 'private' });
  s.putSave({ place: point(4, 'Bookshop') });
  const brunch = s.createList({ name: 'Brunch', kind: 'manual', visibility: 'public' });
  const books = s.createList({ name: 'Bookshops', kind: 'manual', visibility: 'public' });
  for (const id of ['osm:node/1', 'osm:node/2', 'osm:node/3']) s.addToList(brunch, id);
  s.addToList(books, 'osm:node/4');
  await a.engine.sync();
  return { w, a, ben, brunch, books };
}

describe('public files, one per list', () => {
  it('each list has its own file: that list only, no name, no other list; the manifest names none', async () => {
    const { w, a, brunch, books } = await twoPublicLists();
    const read = async (path: string) => (await w.readAdapter(a.user.location).get(path))?.data ?? null;
    const brunchPath = publicListPath(a.user.owner, brunch);
    const booksPath = publicListPath(a.user.owner, books);
    expect(brunchPath).toMatch(/^public\/[A-Za-z0-9_-]{43}\.geojson$/);
    expect(brunchPath).not.toContain(brunch);
    expect(brunchPath).not.toBe(booksPath);

    const one = dec((await read(brunchPath))!);
    const geo = JSON.parse(one);
    expect(geo.triangulair).toEqual({ kind: 'public-lists', version: 1, owner: a.user.owner, lists: [expect.objectContaining({ id: brunch, name: 'Brunch', count: 3 })] });
    expect(geo.features.map((f: { properties: { list: string } }) => f.properties.list)).toEqual([brunch, brunch, brunch]);
    for (const leak of ['Anna', 'Bookshop', books, 'friends only comment', 'only me comment']) expect(one).not.toContain(leak);
    expect(one).toContain('Great pancakes');

    // The manifest: hashes only (padded), no list, no feature, no name.
    const manifestBytes = (await read('public/lists.geojson'))!;
    verifyPublicFile(manifestBytes, a.engine.own!.index!);
    const manifest = JSON.parse(dec(manifestBytes));
    expect(manifest.triangulair).toMatchObject({ kind: 'public-lists', version: 2, owner: a.user.owner, lists: [] });
    expect(manifest.features).toEqual([]);
    expect(manifest.triangulair.files).toHaveLength(4);
    expect(manifest.triangulair.files).toContain(packHash((await read(brunchPath))!));
    expect(manifest.triangulair.files).toContain(packHash((await read(booksPath))!));
    for (const leak of ['Anna', 'Brunch', 'Bookshops', brunch, books]) expect(dec(manifestBytes)).not.toContain(leak);

    // uMap gets the list's own file.
    const file = publicListUrl(a.user.location, a.user.owner, brunch);
    expect(file).toBe(new URL(brunchPath, a.user.location).href);
    expect(decodeURIComponent(umapUrl(file))).toContain(brunchPath);
    expect(umapUrl(file)).not.toContain('lists.geojson');
  });

  it('"Show my first name" is per list and off by default', async () => {
    const { w, a, brunch, books } = await twoPublicLists();
    a.engine.setPublicAuthorShown(brunch, true);
    a.store.putSave({ place: point(5, 'Another'), commentVisibility: 'public' }); // something to publish
    a.store.addToList(books, 'osm:node/5');
    await a.engine.sync();
    const read = async (id: string) => JSON.parse(dec((await w.readAdapter(a.user.location).get(publicListPath(a.user.owner, id)))!.data));
    expect((await read(brunch)).triangulair.author).toBe('Anna Example');
    expect((await read(books)).triangulair.author).toBeUndefined();
  });

  it('a followed public list reads its own file, verified against the index; leaving public deletes the file', async () => {
    const { w, a, ben, brunch, books } = await twoPublicLists();
    const link = listLinkFragment({ kind: 'public', owner: a.user.owner, location: a.user.location, listId: brunch });
    // A file the manifest does not list is refused (a storage serving something else).
    const path = publicListPath(a.user.owner, brunch);
    const store = w.readAdapter(a.user.location);
    const good = (await store.get(path))!.data;
    await a.user.storage.put(path, new TextEncoder().encode(dec(good).replace('Great pancakes', 'Tampered')));
    await expect(ben.engine.previewList(link)).rejects.toThrow(/not listed/);
    await a.user.storage.put(path, good);

    const p = await ben.engine.previewList(link);
    expect(p).toMatchObject({ kind: 'public', name: 'Brunch', count: 3 });
    expect(p.author).toBeUndefined();
    await ben.engine.followList(link);
    const id = followIdOf(parseListLinkFragment(link));
    expect([...friendSaves(ben, id).keys()].sort()).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/3']);
    expect(friendSaves(ben, id).get('osm:node/1')).toMatchObject({ comment: 'Great pancakes' });
    expect(friendSaves(ben, id).get('osm:node/2')).toMatchObject({ comment: '' });

    // Books stops being public: its file goes; Brunch is now the only one, and the manifest carries it.
    a.store.deleteList(books);
    await a.engine.sync();
    expect(await store.get(publicListPath(a.user.owner, books))).toBeNull();
    const manifest = JSON.parse(dec((await store.get('public/lists.geojson'))!.data));
    expect(manifest.triangulair.lists.map((l: { id: string }) => l.id)).toEqual([brunch]);
    expect(dec((await store.get('public/lists.geojson'))!.data)).not.toContain('Anna');
  });
});
