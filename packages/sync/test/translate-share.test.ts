// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { openPack } from '@triangulair/crypto';

import { checkTranslateShare } from '../src/translate-share.ts';
import { parsePlaces, parsePlacesPack, placesCollection, PLACES_MINOR } from '../src/features.ts';
import { decodePayload, utf8 } from '../src/payload.ts';
import { addDevice, befriend, indexOf, makeUser, point, World } from './helpers.ts';

const SHARE = { url: 'https://cloud.example.org/index.php/apps/triangulair/translate', token: 'A'.repeat(43) };

describe('translation share: the field', () => {
  it('encodes and decodes (minor 6), an older-style pack has none', () => {
    const body = placesCollection([], SHARE);
    const doc = JSON.parse(new TextDecoder().decode(body));
    expect(doc.triangulair).toEqual({ kind: 'places', version: 1, minor: 6, translate: SHARE });
    expect(PLACES_MINOR).toBe(6);
    expect(parsePlacesPack(body)).toEqual({ features: [], translate: SHARE });
    expect(parsePlaces(body)).toEqual([]);
    expect(parsePlacesPack(placesCollection([])).translate).toBeNull();
  });

  it('a malformed share is ignored, never a reason to refuse the pack; it needs minor 6', () => {
    const bad = (t: unknown, minor = 6) => utf8(JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'places', version: 1, minor, translate: t }, features: [] }));
    expect(parsePlacesPack(bad({ url: 'javascript:alert(1)', token: SHARE.token })).translate).toBeNull();
    expect(parsePlacesPack(bad({ url: 'http://cloud.example.org/t', token: SHARE.token })).translate).toBeNull();
    expect(parsePlacesPack(bad({ url: SHARE.url, token: 'short' })).translate).toBeNull();
    expect(parsePlacesPack(bad('x')).translate).toBeNull();
    expect(() => parsePlacesPack(bad(SHARE, 5))).toThrow(/minor 6/);
  });

  it('checkTranslateShare: https, or http on a loopback host; no credentials, query or fragment', () => {
    expect(checkTranslateShare(SHARE)).toEqual(SHARE);
    expect(checkTranslateShare({ ...SHARE, url: 'http://localhost:8080/index.php/apps/triangulair/translate' })).not.toBeNull();
    expect(checkTranslateShare({ ...SHARE, url: 'https://u:p@cloud.example.org/t' })).toBeNull();
    expect(checkTranslateShare({ ...SHARE, url: 'https://cloud.example.org/t?x=1' })).toBeNull();
    expect(checkTranslateShare({ ...SHARE, extra: 1 })).toEqual(SHARE);
  });
});

describe('translation share: published to full friends only', () => {
  it('reaches a friend, not a list-only contact; rotation and removal follow; my other device keeps it', async () => {
    const w = new World();
    const alice = addDevice(w, makeUser(w, 'alice'));
    const bob = addDevice(w, makeUser(w, 'bob'));
    const carol = addDevice(w, makeUser(w, 'carol'));
    alice.store.putSave({ place: point(1, 'P1'), comment: 'Très bon' });
    await Promise.all([alice.engine.sync(), bob.engine.sync(), carol.engine.sync()]);
    await befriend(w, alice, bob);
    await befriend(w, alice, carol);
    alice.engine.setPolicy(carol.user.owner, { share: { lists: [] } });
    alice.engine.setTranslationShare(SHARE);
    await alice.engine.sync();
    await bob.engine.sync();
    await carol.engine.sync();
    expect(bob.engine.reader.friendTranslate(alice.user.owner)).toEqual(SHARE);
    expect(carol.engine.reader.friendTranslate(alice.user.owner)).toBeNull();

    // Never in a pack bob cannot open; the pack carrying it holds no place and sits under packs/.
    const idx = await indexOf(w, alice.user);
    const carriers = [];
    for (const p of idx.packs.filter((x) => x.file.startsWith('packs/'))) {
      const g = await alice.user.storage.get(p.file);
      let opened;
      try {
        opened = openPack(g!.data, idx, [bob.user.sharing.keyPair]);
      } catch {
        continue;
      }
      if (opened.type !== 'content') continue;
      const { kind, body } = decodePayload(opened.payload);
      if (kind === 'places' && parsePlacesPack(body).translate) carriers.push(parsePlacesPack(body).features.length);
    }
    expect(carriers).toEqual([0]);

    // Another device of mine (vault) keeps publishing the same share.
    const alice2 = addDevice(w, alice.user);
    await alice2.engine.sync();
    expect(alice2.engine.translationShare()).toEqual(SHARE);
    const r = await alice2.engine.sync();
    expect(r.own!.packsWritten).toBe(0);

    // Rotation: the new token replaces the old one.
    const rotated = { ...SHARE, token: 'B'.repeat(43) };
    alice.engine.setTranslationShare(rotated);
    await alice.engine.sync();
    await bob.engine.sync();
    expect(bob.engine.reader.friendTranslate(alice.user.owner)).toEqual(rotated);

    // Off: gone from the next publication.
    alice2.engine.setTranslationShare(null);
    await alice2.engine.sync();
    await alice.engine.sync();
    await bob.engine.sync();
    expect(alice.engine.translationShare()).toBeNull();
    expect(bob.engine.reader.friendTranslate(alice.user.owner)).toBeNull();
    // Bob still reads Alice's places.
    expect(bob.store.repo.db.all(`SELECT 1 FROM saves WHERE owner_id = ?`, [alice.user.owner]).length).toBe(1);
  });
});
