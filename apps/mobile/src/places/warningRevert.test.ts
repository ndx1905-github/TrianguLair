/** The app's side of the "Lire commentaire" revert (warningRevert.ts) on a real store (the core: packages/data). */
import initSqlJs from 'sql.js';
import { DataStore } from '@triangulair/data';
import { describe, expect, it } from 'vitest';

import { SqlJsDriver } from '../data/sqljsDriver';
import { isWarningTagName, runWarningRevert } from './warningRevert';

const SQL = await initSqlJs();
const pt = (lat: number, lon: number) => ({ type: 'Point' as const, coordinates: [lon, lat] as [number, number] });

function store() {
  let n = 0;
  return DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:me', actor: 'ab'.repeat(16), newId: () => `id${String(++n).padStart(8, '0')}` });
}

describe('"Lire commentaire" is back', () => {
  it('recognises the tag name in any case, with or without accents, in French or English', () => {
    for (const n of ['Lire commentaire', 'LIRE COMMENTAIRE', 'lire  commentaire ', 'Read comment', 'read Comment']) expect(isWarningTagName(n), n).toBe(true);
    expect(isWarningTagName('Commentaire')).toBe(false);
  });

  it('undoes what beta.46 did (flag on, tag off, tag trashed), once', () => {
    const s = store();
    const warn = s.createTag({ name: 'Lire Commentaire' });
    const resto = s.createTag({ name: 'Restaurant' });
    s.putSave({ place: { id: 'local:mig00001', name: 'A', geometry: pt(48.85, 2.35) }, comment: 'Code 1234', tagIds: [warn, resto], mainTagId: warn });
    s.putSave({ place: { id: 'local:mig00002', name: 'B', geometry: pt(48.86, 2.35) }, tagIds: [resto] });
    // What the beta.46 migration wrote, in one change.
    s.change((tx) => {
      tx.updateSave('local:mig00001', { warning: true });
      tx.setSaveTags('local:mig00001', [resto], resto);
      tx.deleteTag(warn);
    });
    expect(runWarningRevert(s)).toEqual({ tags: ['Lire Commentaire'], places: 1, cleared: 1 });
    expect(s.repo.getMySaveForPlace('local:mig00001')).toMatchObject({ mainTagId: warn });
    expect(s.repo.getMySaveForPlace('local:mig00001')!.warning).toBeUndefined();
    expect(s.repo.getMySaveForPlace('local:mig00002')!.tagIds).toEqual([resto]);
    expect(s.repo.tags().find((t) => t.id === warn)!.deletedAt).toBeNull();
    expect(runWarningRevert(s)).toBeNull();
    s.close();
  });

  it('nothing to do for someone who never had the migration', () => {
    const s = store();
    s.createTag({ name: 'Lire commentaire' });
    s.createTag({ name: 'Bar' });
    expect(runWarningRevert(s)).toBeNull();
    s.close();
  });
});
