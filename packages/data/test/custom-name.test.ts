// SPDX-License-Identifier: MPL-2.0
/**
 * My name for a place (`customName`): stored in the save entry of the Yjs
 * document (absent: none), projected to `saves.custom_name`, and shown
 * instead of the OSM name in the map and list rows (`PlaceHit.name`) and
 * found by search. Older versions ignore the key and keep it (unknown
 * fields); this version reads a document without it and ignores a value it
 * cannot read.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DocTx, createDataDoc, mergeDataDocs, readCustomName, saveEntry } from '../src/crdt/doc.ts';
import { readSave } from '../src/crdt/project.ts';
import { NodeSqliteDriver } from '../src/driver/node.ts';
import { DataStore, PROJECTION_VERSION } from '../src/store.ts';
import { SCHEMA_VERSION } from '../src/sqlite/schema.ts';
import { MAX_CUSTOM_NAME, cleanCustomName, shownName } from '../src/place.ts';
import { ME, hexActor, osmPoint, seqIds } from './helpers.ts';
import { openStore } from './stores.ts';

const P1 = 'osm:node/1';

describe('my name for a place', () => {
  it('round-trips, is shown instead of the OSM name, found by search, and can be cleared', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(1, 'Pizzeria Napoli', 48.85, 2.35), customName: '  Chez  Luigi ' });
    expect(s.repo.getSave(s.saveId(P1))!.customName).toBe('Chez Luigi');
    expect(readSave(s.doc, P1, ME)!.save.customName).toBe('Chez Luigi');
    const hit = s.repo.queryPlaces({ source: 'mine' })[0]!;
    expect(hit.name).toBe('Chez Luigi');
    expect(hit.mine!.customName).toBe('Chez Luigi');
    // The place keeps its OSM name; search finds both.
    expect(s.repo.getPlace(P1)!.name).toBe('Pizzeria Napoli');
    expect(s.repo.getPlace(P1)!.myName).toBe('Chez Luigi');
    expect(shownName(s.repo.getPlace(P1)!)).toBe('Chez Luigi');
    expect(s.repo.search('luigi').map((h) => h.id)).toEqual([P1]);
    expect(s.repo.search('napoli').map((h) => h.id)).toEqual([P1]);
    const dump = s.repo.dumpOwnData();
    expect(dump).toContain('"custom_name":"Chez Luigi"');
    s.reproject();
    expect(s.repo.dumpOwnData()).toBe(dump);
    // Other edits leave it alone; an empty name removes the key.
    s.updateSave(P1, { status: 'tried' });
    expect(s.repo.getSave(s.saveId(P1))!.customName).toBe('Chez Luigi');
    s.updateSave(P1, { customName: '   ' });
    expect(saveEntry(s.doc, P1)!.has('customName')).toBe(false);
    expect(s.repo.queryPlaces({ source: 'mine' })[0]!.name).toBe('Pizzeria Napoli');
    expect(s.repo.getPlace(P1)!.myName).toBeUndefined();
    expect(shownName(s.repo.getPlace(P1)!)).toBe('Pizzeria Napoli');
    expect(s.repo.search('luigi')).toEqual([]);
  });

  it('cleans and caps the value', () => {
    expect(cleanCustomName('  a \n b ')).toBe('a b');
    expect(cleanCustomName('')).toBeNull();
    expect(cleanCustomName(4)).toBeNull();
    expect(cleanCustomName('x'.repeat(500))!.length).toBe(MAX_CUSTOM_NAME);
  });

  it('reads a document written before custom names, and ignores a value it cannot read', () => {
    const doc = createDataDoc(hexActor(1));
    doc.transact(() => new DocTx(doc).putSave({ place: osmPoint(1, 'Old', 1, 1), status: 'tried' }));
    expect(readSave(doc, P1, ME)!.save.customName).toBeNull();
    for (const v of [7, { name: 'x' }, '   ']) {
      saveEntry(doc, P1)!.set('customName', v);
      expect(readCustomName(saveEntry(doc, P1)!)).toBeNull();
    }
  });

  it('a version that does not know the key keeps it through its own edits; merges and folds keep it', () => {
    const newer = createDataDoc(hexActor(1));
    newer.transact(() => new DocTx(newer).putSave({ place: osmPoint(1, 'Napoli', 1, 1), customName: 'Luigi' }));
    const older = createDataDoc(hexActor(2));
    mergeDataDocs(older, newer);
    older.transact(() => {
      const e = saveEntry(older, P1)!;
      e.set('status', 'tried');
      e.set('updatedAt', 2);
    });
    mergeDataDocs(newer, older);
    expect(readSave(newer, P1, ME)!.save).toMatchObject({ customName: 'Luigi', status: 'tried' });
    expect(Y.encodeStateVector(newer)).toEqual(Y.encodeStateVector(older));

    const c = openStore({ actor: hexActor(3), newId: seqIds('c-') });
    const d = openStore({ actor: hexActor(4), newId: seqIds('d-') });
    c.putSave({ place: osmPoint(2, 'Sushi', 48.86, 2.36) });
    d.putSave({ place: osmPoint(2, 'Sushi', 48.86, 2.36), customName: 'Sushi du coin' });
    c.merge(d.doc);
    d.merge(c.doc);
    expect(c.repo.getSave(c.saveId('osm:node/2'))!.customName).toBe('Sushi du coin');
    expect(d.repo.dumpOwnData()).toBe(c.repo.dumpOwnData());
  });

  it('a relink to an OSM place carries it over (the target one wins); a manual target keeps its own name', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(5, 'Spot', 1, 1), customName: 'My spot' });
    s.relinkSave('osm:node/5', osmPoint(6, 'Spot bis', 1, 1));
    expect(s.repo.getSave(s.saveId('osm:node/6'))!.customName).toBe('My spot');
    s.relinkSave('osm:node/6', { id: 'local:m0000001', name: 'Back home', geometry: { type: 'Point', coordinates: [1, 1] } });
    expect(s.repo.getSave(s.saveId('local:m0000001'))!.customName).toBeNull();
    expect(s.repo.queryPlaces({ source: 'mine' })[0]!.name).toBe('Back home');
  });
});

describe('migration to schema 6 (custom name)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triangulair-custom-name-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('adds the column and projects names already in the document (written by a newer device)', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(6);
    expect(PROJECTION_VERSION).toBeGreaterThanOrEqual(6);
    const file = join(dir, 'v5.db');
    const s = DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(7) });
    s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35), customName: 'Luigi' });
    s.repo.db.exec(`ALTER TABLE saves DROP COLUMN custom_name; ALTER TABLE media DROP COLUMN lat; ALTER TABLE media DROP COLUMN lon; ALTER TABLE media DROP COLUMN taken_at; ALTER TABLE media DROP COLUMN private; ALTER TABLE saves DROP COLUMN osm_absent_at; ALTER TABLE saves DROP COLUMN seen_open_at; ALTER TABLE tags DROP COLUMN labels; ALTER TABLE saves DROP COLUMN comment_tr_outdated; ALTER TABLE saves DROP COLUMN comment_tr_auto; ALTER TABLE saves DROP COLUMN warning; ALTER TABLE saves DROP COLUMN personal; PRAGMA user_version = 5`);
    s.repo.db.run(`UPDATE meta SET value = '5' WHERE key = 'projection_version'`);
    s.close();
    const r = DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(7) });
    expect(r.repo.db.get<{ user_version: number }>('PRAGMA user_version')!.user_version).toBe(SCHEMA_VERSION);
    expect(r.repo.getSave(r.saveId(P1))!.customName).toBe('Luigi');
    expect(r.repo.queryPlaces({ source: 'mine' })[0]!.name).toBe('Luigi');
    r.close();
  });
});
