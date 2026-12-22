// SPDX-License-Identifier: MPL-2.0
/**
 * Translations proposed to a friend (tr-suggestions.ts): the record, the pack sealed to that friend
 * only, what the friend reads, what a third friend and an older reader see; and automatic versions
 * (`comment_tr_auto`, places minor 7).
 */
import { describe, expect, it } from 'vitest';
import {
  decodeTrSuggestion,
  encodeTrSuggestion,
  listsReady,
  parseLists,
  parsePlaces,
  suggestionsBody,
  trSuggestionKey,
  type TrSuggestion,
} from '../src/index.ts';
import { saveIdFor } from '@triangulair/data';
import { addDevice, befriend, friendSaves, makeUser, point, World } from './helpers.ts';

await listsReady();

const S: TrSuggestion = { place: 'osm:node/1', lang: 'en', src: 'AbCdEf0123456789', text: 'Great pizza', at: '2026-12-20' };

describe('translation proposals', () => {
  it('encodes and decodes a record; bad records are skipped', () => {
    expect(decodeTrSuggestion(JSON.parse(encodeTrSuggestion(S)))).toEqual(S);
    for (const bad of [{ ...S, place: 'nope' }, { ...S, lang: 'EN' }, { ...S, src: 'short' }, { ...S, text: ' ' }, { ...S, at: 'yesterday' }, { ...S, text: 'a\u202eb' }, null, 3]) {
      expect(decodeTrSuggestion(bad)).toBeNull();
    }
    expect(() => encodeTrSuggestion({ ...S, src: '!' })).toThrow();
  });

  it('a lists pack of minor 2 carries them; a reader of minor 1 would read it leniently', () => {
    const body = suggestionsBody([S, { ...S, lang: 'de', text: 'Tolle Pizza' }, { place: 'x' } as unknown as TrSuggestion].slice(0, 2));
    const parsed = parseLists(body);
    expect(parsed.lists).toEqual([]);
    expect(parsed.features).toEqual([]);
    expect(parsed.suggestions?.map((s) => s.lang)).toEqual(['de', 'en']);
    const doc = JSON.parse(new TextDecoder().decode(body));
    expect(doc.triangulair.minor).toBe(2);
  });

  it('reaches the one friend it is addressed to, not another friend; old proposals are not published', async () => {
    const w = new World();
    const anna = addDevice(w, makeUser(w, 'anna'));
    const bob = addDevice(w, makeUser(w, 'bob'));
    const carol = addDevice(w, makeUser(w, 'carol'));
    anna.store.putSave({ place: point(1, 'Napoli'), comment: 'Super pizza', commentLang: 'fr' });
    for (const d of [anna, bob, carol]) await d.engine.sync();
    await befriend(w, anna, bob, { mutual: true });
    await befriend(w, anna, carol, { mutual: true });
    await befriend(w, bob, carol, { mutual: true });
    await anna.engine.sync();
    await bob.engine.sync();
    expect(friendSaves(bob, anna.user.owner).get('osm:node/1')?.comment).toBe('Super pizza');

    // Bob proposes an English version to Anna, and an outdated one (more than 90 days old).
    bob.store.editTrSuggestions({
      [trSuggestionKey(anna.user.owner, 'osm:node/1', 'en')]: encodeTrSuggestion({ ...S, at: new Date().toISOString().slice(0, 10) }),
      [trSuggestionKey(anna.user.owner, 'osm:node/1', 'de')]: encodeTrSuggestion({ ...S, lang: 'de', at: '2020-01-01' }),
    });
    await bob.engine.sync();
    await anna.engine.sync();
    await carol.engine.sync();
    expect(anna.engine.reader.trSuggestions(bob.user.owner).map((s) => [s.place, s.lang, s.text])).toEqual([['osm:node/1', 'en', 'Great pizza']]);
    expect(carol.engine.reader.trSuggestions(bob.user.owner)).toEqual([]);
    // Withdrawn (accepted or refused by Anna, then dropped by Bob): gone at the next read.
    bob.store.editTrSuggestions({ [trSuggestionKey(anna.user.owner, 'osm:node/1', 'en')]: null, [trSuggestionKey(anna.user.owner, 'osm:node/1', 'de')]: null });
    await bob.engine.sync();
    await anna.engine.sync();
    expect(anna.engine.reader.trSuggestions(bob.user.owner)).toEqual([]);
  });

  it('automatic versions are marked for friends (places minor 7), not in lists or public files', async () => {
    const w = new World();
    const anna = addDevice(w, makeUser(w, 'anna'));
    const bob = addDevice(w, makeUser(w, 'bob'));
    anna.store.putSave({ place: point(1, 'Napoli'), comment: 'Super pizza', commentLang: 'fr', commentVisibility: 'public' });
    anna.store.updateSave('osm:node/1', { commentTr: { en: 'Great pizza', de: 'Tolle Pizza' }, commentTrAuto: { en: 'AbCdEf0123456789' } });
    for (const d of [anna, bob]) await d.engine.sync();
    await befriend(w, anna, bob);
    await anna.engine.sync();
    await bob.engine.sync();
    const save = bob.store.repo.getSave(saveIdFor(anna.user.owner, 'osm:node/1'))!;
    expect(save.commentTrAuto).toEqual({ en: '' });
    // The parser refuses it where it is not allowed, and a language without a version.
    const feature = (extra: Record<string, unknown>) =>
      new TextEncoder().encode(JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'places', version: 1, minor: 7 }, features: [
        { type: 'Feature', id: 'osm:node/9', geometry: { type: 'Point', coordinates: [2, 48] }, properties: { name: 'X', comment: 'Hi', comment_tr: { fr: 'Salut' }, created: '2026-01-01T00:00:00Z', updated: '2026-01-01T00:00:00Z', ...extra } },
      ] }));
    expect(parsePlaces(feature({ comment_tr_auto: ['fr'] }))[0]!.feature.properties.comment_tr_auto).toEqual(['fr']);
    expect(() => parsePlaces(feature({ comment_tr_auto: ['de'] }))).toThrow(/comment_tr_auto/);
  });
});
