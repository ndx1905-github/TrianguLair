/**
 * "Personal place" (`personal`) apart from "not on OpenStreetMap" (`osmAbsentAt`) on my saves:
 * written, cleared, projected (save and place), synced, and the legacy rule (personal.ts): a save
 * with `osmAbsentAt` and no `personal` stays personal until I decide, never reclassified.
 */
import { describe, expect, it } from 'vitest';

import { NodeSqliteDriver } from '../src/driver/node.ts';
import { DataStore } from '../src/store.ts';
import { isLegacyPersonal, isPersonalPlace } from '../src/personal.ts';
import { ME, hexActor } from './helpers.ts';

const pt = (lat: number, lon: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });
const open = (n = 1) => DataStore.open({ driver: new NodeSqliteDriver(':memory:'), meId: ME, actor: hexActor(n) });

describe('personal place vs not on OpenStreetMap', () => {
  it('the rule: decided wins; a legacy osmAbsentAt alone is personal until decided', () => {
    expect(isPersonalPlace({})).toBe(false);
    expect(isPersonalPlace({ osmAbsentAt: 5 })).toBe(true);
    expect(isLegacyPersonal({ osmAbsentAt: 5 })).toBe(true);
    expect(isLegacyPersonal({ osmAbsentAt: 5, personal: null })).toBe(true);
    expect(isPersonalPlace({ osmAbsentAt: 5, personal: false })).toBe(false);
    expect(isLegacyPersonal({ osmAbsentAt: 5, personal: false })).toBe(false);
    expect(isPersonalPlace({ osmAbsentAt: 5, personal: true })).toBe(true);
    expect(isLegacyPersonal({ osmAbsentAt: 5, personal: true })).toBe(false);
    expect(isPersonalPlace({ personal: true })).toBe(true);
    expect(isLegacyPersonal({})).toBe(false);
  });

  it('written, read on the save and the place, cleared; never set by itself', () => {
    const s = open();
    const id = 'local:aaaa0101';
    s.putSave({ place: { id, name: 'Chez nous', geometry: pt(48.85, 2.35) }, osmAbsentAt: 1_000 });
    // Legacy: no decision, nothing written for it.
    expect(s.repo.getMySaveForPlace(id)!.personal).toBeNull();
    expect(s.repo.getPlace(id)!.personal).toBeUndefined();
    expect(isPersonalPlace(s.repo.getPlace(id)!)).toBe(true);
    s.updateSave(id, { personal: false });
    expect(s.repo.getMySaveForPlace(id)).toMatchObject({ osmAbsentAt: 1_000, personal: false });
    expect(s.repo.getPlace(id)!.personal).toBe(false);
    expect(isPersonalPlace(s.repo.getPlace(id)!)).toBe(false);
    s.updateSave(id, { personal: true });
    expect(s.repo.getPlace(id)!.personal).toBe(true);
    s.updateSave(id, { personal: null });
    expect(s.repo.getMySaveForPlace(id)!.personal).toBeNull();
    expect(() => s.updateSave(id, { personal: 'yes' as unknown as boolean })).toThrow(TypeError);
    s.close();
  });

  it('synced to my other devices', () => {
    const s = open();
    s.putSave({ place: { id: 'local:aaaa0102', name: 'Bistrot', geometry: pt(48.85, 2.35) }, osmAbsentAt: 1_000, personal: false });
    const b = open(2);
    b.merge(s.exportDoc());
    expect(b.repo.getMySaveForPlace('local:aaaa0102')).toMatchObject({ osmAbsentAt: 1_000, personal: false });
    s.close();
    b.close();
  });
});
