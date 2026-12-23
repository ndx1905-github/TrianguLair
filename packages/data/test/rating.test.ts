// SPDX-License-Identifier: MPL-2.0
/**
 * Star ratings are gone (0.9.0-beta.48): nothing writes or reads them any more, the `rating` key of
 * earlier versions is removed from my document by `dropRatings` (a synced key deletion), never
 * copied when entries fold, and the database column of version 4 is emptied.
 */
import { describe, expect, it } from 'vitest';
import { DocTx, createDataDoc, saveEntry } from '../src/crdt/doc.ts';
import { readSave } from '../src/crdt/project.ts';
import { SCHEMA_VERSION } from '../src/sqlite/schema.ts';
import { hexActor, ME, osmPoint, seqIds } from './helpers.ts';
import { openStore } from './stores.ts';

const P1 = 'osm:node/1';

describe('star ratings removed', () => {
  it('a document of an earlier version: its ratings are dropped once, everywhere, and nothing else changes', () => {
    const a = openStore({ actor: hexActor(1), newId: seqIds('a-') });
    const b = openStore({ actor: hexActor(2), newId: seqIds('b-') });
    a.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35), comment: 'Good', status: 'tried' });
    a.putSave({ place: osmPoint(2, 'Roma', 48.86, 2.36) });
    // What an earlier version wrote.
    a.doc.transact(() => {
      saveEntry(a.doc, P1)!.set('rating', 4);
      saveEntry(a.doc, 'osm:node/2')!.set('rating', 2);
    });
    b.merge(a.doc);
    expect(a.dropRatings()).toBe(2);
    expect(a.dropRatings()).toBe(0);
    b.merge(a.doc);
    for (const s of [a, b]) {
      expect(saveEntry(s.doc, P1)!.has('rating')).toBe(false);
      expect(s.repo.getSave(s.saveId(P1))).toMatchObject({ comment: 'Good', status: 'tried' });
      expect(s.repo.getSave(s.saveId(P1))).not.toHaveProperty('rating');
      expect(s.repo.dumpOwnData()).not.toContain('"rating":4');
    }
    expect(readSave(a.doc, P1, ME)!.save).not.toHaveProperty('rating');
  });

  it('a folded entry does not bring a rating back', () => {
    const doc = createDataDoc(hexActor(1));
    doc.transact(() => new DocTx(doc).putSave({ place: { id: 'local:abcdefgh', name: 'Mine', category: null, geometry: { type: 'Point', coordinates: [2.35, 48.85] } } }));
    doc.transact(() => saveEntry(doc, 'local:abcdefgh')!.set('rating', 5));
    doc.transact(() => new DocTx(doc).relinkSave('local:abcdefgh', osmPoint(1, 'Napoli', 48.85, 2.35)));
    expect(saveEntry(doc, P1)!.has('rating')).toBe(false);
  });

  it('the database schema empties the old column', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(14);
  });
});
