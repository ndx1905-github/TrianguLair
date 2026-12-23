/** "Lire commentaire" tag → "⚠ Read before going" flag (warningMigration.ts), on a real store. */
import initSqlJs from 'sql.js';
import { DataStore } from '@triangulair/data';
import { describe, expect, it } from 'vitest';

import { SqlJsDriver } from '../data/sqljsDriver';
import { isWarningTagName, migrateWarningTags } from './warningMigration';

const SQL = await initSqlJs();
const pt = (lat: number, lon: number) => ({ type: 'Point' as const, coordinates: [lon, lat] as [number, number] });

function store() {
  let n = 0;
  return DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:me', actor: 'ab'.repeat(16), newId: () => `id${String(++n).padStart(8, '0')}` });
}

describe('"Lire commentaire" becomes "⚠ Read before going"', () => {
  it('recognises the tag name in any case, with or without accents, in French or English', () => {
    for (const n of ['Lire commentaire', 'LIRE COMMENTAIRE', 'lire  commentaire ', 'Lire Commentaire', 'Read comment', 'read Comment']) expect(isWarningTagName(n), n).toBe(true);
    expect(isWarningTagName('Commentaire')).toBe(false);
    expect(isWarningTagName('Restaurant')).toBe(false);
  });

  it('flags the places, removes the tag from them (main tag kept or moved), trashes the tag; idempotent', () => {
    const s = store();
    const warn = s.createTag({ name: 'Lire Commentaire' });
    const resto = s.createTag({ name: 'Restaurant' });
    s.putSave({ place: { id: 'local:mig00001', name: 'A', geometry: pt(48.85, 2.35) }, comment: 'Code 1234', tagIds: [warn, resto], mainTagId: warn });
    s.putSave({ place: { id: 'local:mig00002', name: 'B', geometry: pt(48.86, 2.35) }, tagIds: [resto, warn], mainTagId: resto });
    s.putSave({ place: { id: 'local:mig00003', name: 'C', geometry: pt(48.87, 2.35) }, tagIds: [resto] });
    const r = migrateWarningTags(s);
    expect(r).toEqual({ places: 2, trashed: ['Lire Commentaire'] });
    const a = s.repo.getMySaveForPlace('local:mig00001')!;
    expect(a).toMatchObject({ warning: true, tagIds: [resto], mainTagId: resto });
    expect(s.repo.getMySaveForPlace('local:mig00002')).toMatchObject({ warning: true, tagIds: [resto], mainTagId: resto });
    expect(s.repo.getMySaveForPlace('local:mig00003')!.warning).toBeUndefined();
    // In the trash, restorable.
    expect(s.repo.tags().find((t) => t.id === warn)!.deletedAt).not.toBeNull();
    expect(migrateWarningTags(s)).toEqual({ places: 0, trashed: [] });
    s.close();
  });

  it('nothing to do without such a tag', () => {
    const s = store();
    s.createTag({ name: 'Bar' });
    expect(migrateWarningTags(s)).toEqual({ places: 0, trashed: [] });
    s.close();
  });
});
