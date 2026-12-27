// SPDX-License-Identifier: MPL-2.0
/**
 * "Only me" photos (`private` on a media record): an optional member of the photo's atomic value in
 * my document (absent when shared: older versions read such a photo as shared), projected to
 * `media.private`, toggled later with `setMediaPrivate`; a friend's photo is never private here.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { saveEntry, saveMedia } from '../src/crdt/doc.ts';
import { readSave } from '../src/crdt/project.ts';
import { NodeSqliteDriver } from '../src/driver/node.ts';
import { DataStore, PROJECTION_VERSION } from '../src/store.ts';
import { SCHEMA_VERSION } from '../src/sqlite/schema.ts';
import { ME, hexActor, osmPoint } from './helpers.ts';
import { openStore } from './stores.ts';

const P1 = 'osm:node/1';

describe('private photos', () => {
  it('is stored only when true, projected, and can be toggled later', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35) });
    const priv = s.addMedia(P1, { file: 'b2b256:a', thumb: 'b2b256:at', mime: 'image/webp', width: 4, height: 3, private: true });
    const shared = s.addMedia(P1, { file: 'b2b256:b', thumb: 'b2b256:bt', mime: 'image/webp', width: 4, height: 3, lat: 48.85, lon: 2.35 });
    expect(s.repo.mediaById(priv)!.private).toBe(true);
    expect(s.repo.mediaById(shared)!.private ?? false).toBe(false);
    const raw = () => new Map(saveMedia(saveEntry(s.doc, P1)!));
    expect(raw().get(priv)).toMatchObject({ private: true });
    expect(Object.keys(raw().get(shared)!)).not.toContain('private');

    s.setMediaPrivate(P1, shared, true);
    expect(s.repo.mediaById(shared)).toMatchObject({ private: true, lat: 48.85, lon: 2.35 });
    s.setMediaPrivate(P1, priv, false);
    expect(s.repo.mediaById(priv)!.private ?? false).toBe(false);
    expect(Object.keys(raw().get(priv)!)).not.toContain('private');
    expect(readSave(s.doc, P1, ME)!.media.find((m) => m.id === shared)).toMatchObject({ private: true });
    // Unknown photo: nothing happens.
    s.setMediaPrivate(P1, 'nope', true);
  });

  it("a friend's photo is never private", () => {
    const s = openStore();
    s.repo.upsertForeignSave({ id: 'f1', ownerId: 'ed25519:friend', place: { id: 'osm:node/7', osmType: 'node', osmId: 7, name: 'X', category: null, kind: 'place', edge: 'sharp', geometry: { type: 'Point', coordinates: [2.35, 48.85] } }, createdAt: 1, updatedAt: 1 });
    s.repo.setForeignMedia('f1', [{ id: 'p1', file: 'b2b256:ef', thumb: 'b2b256:et', mime: 'image/webp', bytes: 10, upload: { key: 'k', full: 'b2b256:ef', thumb: 'b2b256:et' }, blurhash: null, width: 4, height: 3, createdAt: 5, private: true }]);
    expect(s.repo.getMedia('f1')[0]!.private ?? false).toBe(false);
  });

  describe('upgrade', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tl-photo-priv-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('adds the column and projects private photos already in the document', () => {
      expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(8);
      expect(PROJECTION_VERSION).toBeGreaterThanOrEqual(8);
      const file = join(dir, 'v7.db');
      const s = DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(7) });
      s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35) });
      const id = s.addMedia(P1, { file: 'b2b256:a', thumb: 'b2b256:at', mime: 'image/webp', width: 4, height: 3, private: true });
      s.repo.db.exec(`ALTER TABLE media DROP COLUMN private; ALTER TABLE saves DROP COLUMN osm_absent_at; ALTER TABLE saves DROP COLUMN seen_open_at; ALTER TABLE tags DROP COLUMN labels; ALTER TABLE saves DROP COLUMN comment_tr_outdated; ALTER TABLE saves DROP COLUMN comment_tr_auto; ALTER TABLE saves DROP COLUMN warning; ALTER TABLE saves DROP COLUMN personal; PRAGMA user_version = 7`);
      s.repo.db.run(`UPDATE meta SET value = '7' WHERE key = 'projection_version'`);
      s.close();
      const r = DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(7) });
      expect(r.repo.db.get<{ user_version: number }>('PRAGMA user_version')!.user_version).toBe(SCHEMA_VERSION);
      expect(r.repo.mediaById(id)!.private).toBe(true);
      r.close();
    });
  });
});
