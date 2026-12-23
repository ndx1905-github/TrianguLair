/**
 * "Read before going" (`warning`) on a save: written, cleared, projected, synced to my other
 * devices, received from a friend, and absent from older entries (backward compatible: an older
 * version keeps it as an unknown key of the save entry).
 */
import { describe, expect, it } from 'vitest';

import { NodeSqliteDriver } from '../src/driver/node.ts';
import { DataStore } from '../src/store.ts';
import { ME, hexActor } from './helpers.ts';

const pt = (lat: number, lon: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });
const open = (n = 1) => DataStore.open({ driver: new NodeSqliteDriver(':memory:'), meId: ME, actor: hexActor(n) });

describe('"Read before going"', () => {
  it('written, read, cleared; absent by default', () => {
    const s = open();
    s.putSave({ place: { id: 'local:warn0001', name: 'Chez Léa', geometry: pt(48.85, 2.35) } });
    expect(s.repo.getMySaveForPlace('local:warn0001')!.warning).toBeUndefined();
    s.updateSave('local:warn0001', { warning: true });
    expect(s.repo.getMySaveForPlace('local:warn0001')!.warning).toBe(true);
    s.updateSave('local:warn0001', { warning: false });
    expect(s.repo.getMySaveForPlace('local:warn0001')!.warning).toBeUndefined();
    s.putSave({ place: { id: 'local:warn0002', name: 'Code 1234', geometry: pt(48.86, 2.35) }, warning: true });
    expect(s.repo.getMySaveForPlace('local:warn0002')!.warning).toBe(true);
    s.close();
  });

  it('synced to my other devices', () => {
    const a = open();
    a.putSave({ place: { id: 'local:warn0003', name: 'Chez Léa', geometry: pt(48.85, 2.35) }, warning: true });
    const b = open(2);
    b.merge(a.exportDoc());
    expect(b.repo.getMySaveForPlace('local:warn0003')!.warning).toBe(true);
    a.close();
    b.close();
  });

  it('a friend’s warning is kept on their save', () => {
    const s = open();
    s.repo.upsertForeignSave({
      id: 'friend|local:warn0004',
      ownerId: 'friend',
      place: { id: 'local:warn0004', osmType: null, osmId: null, name: 'Sentier', category: null, kind: 'place', edge: 'sharp', geometry: pt(45, 6) },
      comment: 'Closed in winter',
      warning: true,
      createdAt: 1,
      updatedAt: 1,
    } as never);
    expect(s.repo.savesForPlace('local:warn0004').find((x) => x.ownerId === 'friend')!.warning).toBe(true);
    s.close();
  });
});
