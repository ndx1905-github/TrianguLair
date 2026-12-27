/**
 * "Not on OpenStreetMap" (`osmAbsentAt`) and "seen open on site" (`seenOpenAt`) on my saves:
 * written, cleared, projected (save and place), carried by a relink (seen only), kept by an older
 * device of mine (synced), and the upgrade to schema 9. An older version keeps them as unknown
 * keys of the save entry (`copyUnknown`): backward compatible.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { NodeSqliteDriver } from '../src/driver/node.ts';
import { DataStore, PROJECTION_VERSION } from '../src/store.ts';
import { SCHEMA_VERSION } from '../src/sqlite/schema.ts';
import { ME, hexActor } from './helpers.ts';

const pt = (lat: number, lon: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });
const open = (file = ':memory:', n = 1) => DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(n) });

describe('not on OpenStreetMap, seen open on site', () => {
  it('written, read on the save and on the place, cleared', () => {
    const s = open();
    s.putSave({ place: { id: 'local:aaaa0001', name: 'Kiosque', geometry: pt(48.85, 2.35) }, osmAbsentAt: 1_000, seenOpenAt: 2_000 });
    expect(s.repo.getMySaveForPlace('local:aaaa0001')).toMatchObject({ osmAbsentAt: 1_000, seenOpenAt: 2_000 });
    expect(s.repo.getPlace('local:aaaa0001')).toMatchObject({ osmAbsentAt: 1_000, seenOpenAt: 2_000 });
    s.updateSave('local:aaaa0001', { osmAbsentAt: null, seenOpenAt: 3_000 });
    expect(s.repo.getMySaveForPlace('local:aaaa0001')).toMatchObject({ osmAbsentAt: null, seenOpenAt: 3_000 });
    expect(s.repo.getPlace('local:aaaa0001')!.osmAbsentAt).toBeUndefined();
    expect(() => s.updateSave('local:aaaa0001', { seenOpenAt: -1 })).toThrow(TypeError);
    s.close();
  });

  it('a relink to an OSM place carries "seen open", not "not on OpenStreetMap"', () => {
    const s = open();
    s.putSave({ place: { id: 'local:aaaa0002', name: 'Kiosque', geometry: pt(48.85, 2.35) }, osmAbsentAt: 1_000, seenOpenAt: 2_000 });
    const to = s.relinkSave('local:aaaa0002', { osm: { type: 'node', id: 5 }, name: 'Kiosque', geometry: pt(48.85, 2.35) });
    expect(s.repo.getMySaveForPlace(to)).toMatchObject({ osmAbsentAt: null, seenOpenAt: 2_000 });
    s.close();
  });

  it('synced to my other devices', () => {
    const s = open();
    s.putSave({ place: { id: 'local:aaaa0003', name: 'Kiosque', geometry: pt(48.85, 2.35) }, seenOpenAt: 5_000 });
    const b = open(':memory:', 2);
    b.merge(s.exportDoc());
    expect(b.repo.getMySaveForPlace('local:aaaa0003')!.seenOpenAt).toBe(5_000);
    s.close();
    b.close();
  });

  it('upgrade to schema 9: adds the columns and projects what the document holds', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(9);
    expect(PROJECTION_VERSION).toBeGreaterThanOrEqual(9);
    const dir = mkdtempSync(join(tmpdir(), 'triangulair-existence-'));
    try {
      const file = join(dir, 'v8.db');
      const s = open(file, 7);
      s.putSave({ place: { id: 'local:aaaa0004', name: 'Kiosque', geometry: pt(48.85, 2.35) }, osmAbsentAt: 7_000 });
      s.repo.db.exec(`ALTER TABLE saves DROP COLUMN osm_absent_at; ALTER TABLE saves DROP COLUMN seen_open_at; ALTER TABLE tags DROP COLUMN labels; ALTER TABLE saves DROP COLUMN comment_tr_outdated; ALTER TABLE saves DROP COLUMN comment_tr_auto; ALTER TABLE saves DROP COLUMN warning; ALTER TABLE saves DROP COLUMN personal; PRAGMA user_version = 8`);
      s.repo.db.run(`UPDATE meta SET value = '8' WHERE key = 'projection_version'`);
      s.close();
      const r = open(file, 7);
      expect(r.repo.getMySaveForPlace('local:aaaa0004')!.osmAbsentAt).toBe(7_000);
      r.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
