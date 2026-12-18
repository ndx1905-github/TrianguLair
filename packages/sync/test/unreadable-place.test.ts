// SPDX-License-Identifier: MPL-2.0
/**
 * Zone shapes edited on one device, the other device syncs (regression, 0.9.0-beta.31): my own
 * document's deltas are listed by hash in the index; imported one by one, a later delta applied
 * first left the zone without a place and the projection threw "null is not an object
 * (evaluating 't.type')" at every sync. Also: one unreadable save never blocks a publication, and
 * a sync error says which stage failed.
 */
import { describe, expect, it, vi } from 'vitest';
import { addDevice, makeUser, World } from './helpers.ts';

const poly = (e: number) => ({ type: 'Polygon' as const, coordinates: [[[2.35, 48.85], [e, 48.85], [2.36, 48.86], [2.35, 48.85]]] });
const line = { type: 'LineString' as const, coordinates: [[2.35, 48.85], [2.36, 48.86], [2.37, 48.86]] };
const Z1 = 'local:zoneonezoneone1';
const Z2 = 'local:zonetwozonetwo2';

describe('zone shapes edited on another device of mine', () => {
  it('the other device merges every published shape edit, whatever the order of the deltas', async () => {
    const w = new World();
    const user = makeUser(w, 'alice');
    const a = addDevice(w, user);
    a.store.putSave({ place: { id: Z1, name: 'Park', kind: 'zone', geometry: poly(2.36) } });
    a.store.putSave({ place: { id: Z2, name: 'Quay', kind: 'zone', geometry: line } });
    await a.engine.sync();
    const b = addDevice(w, user);
    await b.engine.sync();
    // One publication per edit (the app publishes after each change): several deltas.
    a.store.updateSave(Z2, { geometry: poly(2.37) }); // a line turned into an area
    await a.engine.sync();
    for (let i = 0; i < 6; i++) {
      a.store.updateSave(Z1, { geometry: poly(2.37 + i * 0.001) });
      await a.engine.sync();
    }
    const r = await b.engine.sync();
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(b.store.repo.getPlace(Z1)?.geometry).toEqual(poly(2.375));
    expect(b.store.repo.getPlace(Z2)?.geometry).toEqual(poly(2.37));
    expect(b.store.unreadablePlaces()).toEqual([]);
    expect(b.store.repo.dumpOwnData()).toBe(a.store.repo.dumpOwnData());
  });

  it('a save without a readable place is left out of the publication, the others are published', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const w = new World();
    const user = makeUser(w, 'alice');
    const a = addDevice(w, user);
    a.store.putSave({ place: { id: Z1, name: 'Park', kind: 'zone', geometry: poly(2.36) } });
    a.store.putSave({ place: { id: Z2, name: 'Quay', kind: 'zone', geometry: line } });
    // A projection row damaged by an older version or a bug.
    a.store.repo.db.run(`UPDATE saves SET place_snapshot = ? WHERE place_id = ?`, [JSON.stringify({ name: 'Park', kind: 'zone', edge: 'sharp', category: null, geometry: null }), Z1]);
    const r = await a.engine.sync();
    expect(r.problems).toEqual([]);
    expect(r.own?.published).toBeTruthy();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no readable place geometry'));
    warn.mockRestore();
  });

  it('a sync error says which stage failed', async () => {
    const w = new World();
    const user = makeUser(w, 'alice');
    const a = addDevice(w, user);
    a.store.putSave({ place: { id: Z1, name: 'Park', kind: 'zone', geometry: poly(2.36) } });
    await a.engine.sync();
    const b = addDevice(w, user);
    a.store.updateSave(Z1, { geometry: poly(2.37) });
    await a.engine.sync();
    const spy = vi.spyOn(b.store, 'importChanges').mockImplementation(() => {
      throw new TypeError("null is not an object (evaluating 't.type')");
    });
    const r = await b.engine.sync();
    spy.mockRestore();
    expect(r.ok).toBe(false);
    expect(r.problems[0]?.problem.detail).toBe("[merge my document] TypeError: null is not an object (evaluating 't.type')");
  });
});
