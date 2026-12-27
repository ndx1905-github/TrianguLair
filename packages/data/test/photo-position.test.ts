// SPDX-License-Identifier: MPL-2.0
/**
 * Where and when a photo was taken (`lat`, `lon`, `takenAt` on a media record): optional fields of
 * the photo's atomic value in my document (older versions ignore them and keep them), projected to
 * `media.lat`, `media.lon`, `media.taken_at`. A position is kept only valid and whole (both
 * coordinates in range), the date only with it.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { saveEntry, saveMedia } from '../src/crdt/doc.ts';
import { readSave } from '../src/crdt/project.ts';
import { NodeSqliteDriver } from '../src/driver/node.ts';
import { photoPosition } from '../src/geo.ts';
import { DataStore, PROJECTION_VERSION } from '../src/store.ts';
import { SCHEMA_VERSION } from '../src/sqlite/schema.ts';
import { ME, hexActor, osmPoint } from './helpers.ts';
import { openStore } from './stores.ts';

const P1 = 'osm:node/1';
const TAKEN = Date.UTC(2025, 2, 12, 18, 30);

describe('photo position', () => {
  it('photoPosition keeps a whole, valid position (rounded to 1e-6°) and a date only with it', () => {
    expect(photoPosition({ lat: 48.859612345, lon: 2.363187249, takenAt: TAKEN })).toEqual({ lat: 48.859612, lon: 2.363187, takenAt: TAKEN });
    expect(photoPosition({ lat: 48.85, lon: 2.35 })).toEqual({ lat: 48.85, lon: 2.35 });
    expect(photoPosition({ lat: 48.85, lon: 2.35, takenAt: -1 })).toEqual({ lat: 48.85, lon: 2.35 });
    expect(photoPosition({ lat: 48.85, lon: 2.35, takenAt: 1.5 })).toEqual({ lat: 48.85, lon: 2.35 });
    expect(photoPosition({ lat: 48.85, takenAt: TAKEN })).toBeNull();
    expect(photoPosition({ lat: 91, lon: 2 })).toBeNull();
    expect(photoPosition({ lat: 48, lon: 181 })).toBeNull();
    expect(photoPosition({ lat: Number.NaN, lon: 2 })).toBeNull();
    expect(photoPosition({ lat: '48', lon: '2' })).toBeNull();
    expect(photoPosition({})).toBeNull();
  });

  it('is stored in the document, projected, and read back; absent when not given', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35) });
    const here = s.addMedia(P1, { file: 'b2b256:a', thumb: 'b2b256:at', mime: 'image/webp', width: 4, height: 3, lat: 48.8501, lon: 2.3502, takenAt: TAKEN });
    const plain = s.addMedia(P1, { file: 'b2b256:b', thumb: 'b2b256:bt', mime: 'image/webp', width: 4, height: 3 });
    const noDate = s.addMedia(P1, { file: 'b2b256:c', thumb: 'b2b256:ct', mime: 'image/webp', width: 4, height: 3, lat: 48.8501, lon: 2.3502 });
    const half = s.addMedia(P1, { file: 'b2b256:d', thumb: 'b2b256:dt', mime: 'image/webp', width: 4, height: 3, lon: 2.3502, takenAt: TAKEN });
    expect(s.repo.mediaById(here)).toMatchObject({ lat: 48.8501, lon: 2.3502, takenAt: TAKEN });
    expect(s.repo.mediaById(noDate)).toMatchObject({ lat: 48.8501, lon: 2.3502, takenAt: null });
    for (const id of [plain, half]) {
      const m = s.repo.mediaById(id)!;
      expect(m.lat ?? null).toBeNull();
      expect(m.takenAt ?? null).toBeNull();
    }
    // In the document: optional members of the photo's value, absent when there is nothing to keep.
    const raw = new Map(saveMedia(saveEntry(s.doc, P1)!));
    expect(raw.get(here)).toMatchObject({ lat: 48.8501, lon: 2.3502, takenAt: TAKEN });
    expect(Object.keys(raw.get(plain)!)).not.toContain('lat');
    expect(Object.keys(raw.get(half)!)).not.toContain('takenAt');
    expect(readSave(s.doc, P1, ME)!.media.find((m) => m.id === here)).toMatchObject({ lat: 48.8501, lon: 2.3502, takenAt: TAKEN });
  });

  it('a value written by another device in a broken shape gives no position', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35) });
    const id = s.addMedia(P1, { file: 'b2b256:a', thumb: 'b2b256:at', mime: 'image/webp', width: 4, height: 3 });
    const e = saveEntry(s.doc, P1)!;
    const key = [...e.keys()].find((k) => k.endsWith(id))!;
    const v = e.get(key) as Record<string, unknown>;
    s.doc.transact(() => e.set(key, { ...v, lat: 'here', lon: 2 }));
    expect(readSave(s.doc, P1, ME)!.media[0]!.lat ?? null).toBeNull();
    expect(e).toBeInstanceOf(Y.Map);
  });

  describe('upgrade', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tl-photo-pos-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('adds the columns and projects positions already in the document (written by a newer device)', () => {
      expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(7);
      expect(PROJECTION_VERSION).toBeGreaterThanOrEqual(7);
      const file = join(dir, 'v6.db');
      const s = DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(7) });
      s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35) });
      const id = s.addMedia(P1, { file: 'b2b256:a', thumb: 'b2b256:at', mime: 'image/webp', width: 4, height: 3, lat: 48.8501, lon: 2.3502, takenAt: TAKEN });
      s.repo.db.exec(`ALTER TABLE media DROP COLUMN lat; ALTER TABLE media DROP COLUMN lon; ALTER TABLE media DROP COLUMN taken_at; ALTER TABLE media DROP COLUMN private; ALTER TABLE saves DROP COLUMN osm_absent_at; ALTER TABLE saves DROP COLUMN seen_open_at; ALTER TABLE tags DROP COLUMN labels; ALTER TABLE saves DROP COLUMN comment_tr_outdated; ALTER TABLE saves DROP COLUMN comment_tr_auto; ALTER TABLE saves DROP COLUMN warning; ALTER TABLE saves DROP COLUMN personal; PRAGMA user_version = 6`);
      s.repo.db.run(`UPDATE meta SET value = '6' WHERE key = 'projection_version'`);
      s.close();
      const r = DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(7) });
      expect(r.repo.db.get<{ user_version: number }>('PRAGMA user_version')!.user_version).toBe(SCHEMA_VERSION);
      expect(r.repo.mediaById(id)).toMatchObject({ lat: 48.8501, lon: 2.3502, takenAt: TAKEN });
      r.close();
    });
  });
});
