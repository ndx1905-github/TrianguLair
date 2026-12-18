// SPDX-License-Identifier: MPL-2.0
/**
 * A save whose place cannot be read (no valid geometry) never breaks the projection (the sync
 * merge path), and the store repairs it from its last known value.
 *
 * Regression: zone shapes edited on one device, then another device importing two of its
 * own-document deltas in hash order (the later one first). The later delta deleted the old
 * `place` value while its new value waited for the earlier delta, and the projection threw
 * "null is not an object (evaluating 't.type')" in `defaultKind`, failing every sync.
 */
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { saveEntry, tryReadPlace } from '../src/crdt/doc.ts';
import type { DataStore } from '../src/store.ts';
import { hexActor, rect } from './helpers.ts';
import { openStore } from './stores.ts';

const ZONE = 'local:zonezonezonezone';
const geomOf = (s: DataStore) => s.repo.getPlace(ZONE)?.geometry;

/** A, B with the zone; then two shape edits on A, as two deltas (d1, then d2 built on d1). */
function twoEdits() {
  const a = openStore({ actor: hexActor(1) });
  const b = openStore({ actor: hexActor(2) });
  a.putSave({ place: { id: ZONE, name: 'Quays', kind: 'zone', geometry: rect(2, 48, 3, 49) } });
  b.importChanges(a.exportDoc());
  const s0 = a.snapshot();
  a.updateSave(ZONE, { geometry: rect(2, 48, 3.5, 49) });
  const d1 = a.exportSince(s0);
  const s1 = a.snapshot();
  a.updateSave(ZONE, { geometry: rect(2, 48, 3.7, 49) });
  const d2 = a.exportSince(s1);
  return { a, b, d1, d2 };
}

describe('unreadable places', () => {
  it('a delta applied before the one it builds on does not throw; the zone keeps its last shape until the gap is filled', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { a, b, d1, d2 } = twoEdits();
    expect(() => b.importChanges(d2)).not.toThrow();
    expect(geomOf(b)).toEqual(rect(2, 48, 3, 49)); // last projected value, not removed
    expect(b.unreadablePlaces()).toEqual([ZONE]);
    b.importChanges(d1);
    expect(geomOf(b)).toEqual(rect(2, 48, 3.7, 49));
    expect(b.unreadablePlaces()).toEqual([]);
    expect(b.repo.dumpOwnData()).toBe(a.repo.dumpOwnData());
    warn.mockRestore();
  });

  it('several deltas imported together apply in any order', () => {
    const { a, b, d1, d2 } = twoEdits();
    b.importChanges([d2, d1]);
    expect(geomOf(b)).toEqual(rect(2, 48, 3.7, 49));
    expect(b.unreadablePlaces()).toEqual([]);
    expect(b.repo.dumpOwnData()).toBe(a.repo.dumpOwnData());
  });

  it('never writes a place without a valid geometry', () => {
    const a = openStore();
    a.putSave({ place: { id: ZONE, name: 'Quays', kind: 'zone', geometry: rect(2, 48, 3, 49) } });
    const before = a.exportDoc();
    expect(() => a.updateSave(ZONE, { geometry: null as never })).toThrow();
    expect(() => a.updateSave(ZONE, { geometry: { type: 'MultiLineString', coordinates: [] } })).toThrow();
    expect(a.exportDoc()).toEqual(before);
    expect(tryReadPlace(ZONE, saveEntry(a.doc, ZONE)!)?.geometry).toEqual(rect(2, 48, 3, 49));
  });

  it('repair on load: restored from the last known place, else hidden (not deleted) and reported', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = openStore({ actor: hexActor(1) });
    a.putSave({ place: { id: ZONE, name: 'Quays', kind: 'zone', geometry: rect(2, 48, 3, 49) }, comment: 'river' });
    const b = openStore({ actor: hexActor(2) });
    b.importChanges(a.exportDoc());
    // A broken document (a bug elsewhere): the place value removed outright.
    const sv = Y.encodeStateVector(a.doc);
    a.doc.transact(() => saveEntry(a.doc, ZONE)!.delete('place'));
    const broken = Y.encodeStateAsUpdate(a.doc, sv);

    b.importChanges(broken); // does not throw, keeps the zone as last projected
    expect(geomOf(b)).toEqual(rect(2, 48, 3, 49));
    expect(b.repairPlaces()).toEqual({ restored: [ZONE], hidden: [] });
    expect(tryReadPlace(ZONE, saveEntry(b.doc, ZONE)!)?.geometry).toEqual(rect(2, 48, 3, 49));
    expect(b.unreadablePlaces()).toEqual([]);
    expect(b.repairPlaces()).toEqual({ restored: [], hidden: [] }); // idempotent

    // A device that never saw the place: hidden, still in the document, reported.
    const c = openStore({ actor: hexActor(3) });
    c.importChanges(a.exportDoc());
    expect(c.repo.getMySaveForPlace(ZONE)).toBeNull();
    expect(c.repairPlaces()).toEqual({ restored: [], hidden: [ZONE] });
    expect(c.unreadablePlaces()).toEqual([ZONE]);
    expect(saveEntry(c.doc, ZONE)).not.toBeNull();
    // The repaired place reaches it from B; then it shows.
    c.importChanges(b.exportDoc());
    expect(geomOf(c)).toEqual(rect(2, 48, 3, 49));
    expect(c.unreadablePlaces()).toEqual([]);
    // Other edits keep working on the store with an unreadable save.
    c.putSave({ place: { id: 'local:otherotherother1', name: 'Other', kind: 'zone', geometry: rect(4, 48, 5, 49) } });
    expect(c.repo.getPlace('local:otherotherother1')).not.toBeNull();
    warn.mockRestore();
  });

  it('a full rebuild of the projection skips an unreadable place without removing its rows', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { b, d2 } = twoEdits();
    b.importChanges(d2);
    expect(() => b.reproject()).not.toThrow();
    expect(geomOf(b)).toEqual(rect(2, 48, 3, 49));
    expect(b.unreadablePlaces()).toEqual([ZONE]);
    warn.mockRestore();
  });
});
