// SPDX-License-Identifier: MPL-2.0
/**
 * Undoing the beta.46 "Lire commentaire" → "⚠ Read before going" migration (crdt/warningRevert.ts):
 * the places it changed are found from the document's history, exactly; the revert runs once
 * (marker on the tag, synced), merges without conflict when two devices run it, and leaves alone
 * what the user did by hand before or after.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { NodeSqliteDriver } from '../src/driver/node.ts';
import { DataStore } from '../src/store.ts';
import { planWarningRevert, revertWarningMigration } from '../src/crdt/warningRevert.ts';
import { ME, fakeClock, hexActor, localPoint, seqIds } from './helpers.ts';

const NAMES = new Set(['lire commentaire', 'read comment']);
const isWarn = (n: string) => NAMES.has(n.trim().toLowerCase());
const SINCE = 1_760_000_000_000;

function open(n = 1, driver = new NodeSqliteDriver(':memory:')) {
  const clock = fakeClock(SINCE + n * 10_000_000);
  return { s: DataStore.open({ driver, meId: ME, actor: hexActor(n), newId: seqIds(`d${n}-`), now: clock.now }), driver, clock };
}

/** The migration exactly as 0.9.0-beta.46 ran it (places/warningMigration.ts, removed since). */
function beta46Migration(store: DataStore): number {
  const tags = store.repo.tags().filter((t) => t.deletedAt === null && isWarn(t.name));
  if (tags.length === 0) return 0;
  const ids = new Set(tags.map((t) => t.id));
  const saves = store.repo
    .queryPlaces({ source: 'mine', limit: 100_000 })
    .map((h) => store.repo.getMySaveForPlace(h.id))
    .filter((s): s is NonNullable<typeof s> => !!s && s.deletedAt === null);
  const flagged = saves.filter((s) => s.tagIds.some((id) => ids.has(id)));
  store.change((tx) => {
    for (const s of flagged) {
      tx.updateSave(s.placeId, { warning: true });
      const keep = s.tagIds.filter((id) => !ids.has(id));
      tx.setSaveTags(s.placeId, keep, keep.includes(s.mainTagId ?? '') ? s.mainTagId : (keep[0] ?? null));
    }
    for (const t of tags) tx.deleteTag(t.id);
  });
  return flagged.length;
}

const revert = (s: DataStore) => revertWarningMigration(s, isWarn, SINCE, Date.now());
const save = (s: DataStore, id: string) => s.repo.getMySaveForPlace(`local:${id}`)!;
const tag = (s: DataStore, id: string) => s.repo.tags().find((t) => t.id === id)!;

/** My places before the upgrade: A (main tag "Lire commentaire"), B, F tagged; C, D not; D lost it long ago. */
function before(driver?: NodeSqliteDriver) {
  const d = open(1, driver);
  const { s } = d;
  const warn = s.createTag({ name: 'Lire commentaire' });
  const resto = s.createTag({ name: 'Restaurant' });
  s.putSave({ place: localPoint('rev0000a', 'A', 48.85, 2.35), comment: 'Code 1234', tagIds: [warn, resto], mainTagId: warn });
  s.putSave({ place: localPoint('rev0000b', 'B', 48.86, 2.35), tagIds: [resto, warn], mainTagId: resto });
  s.putSave({ place: localPoint('rev0000c', 'C', 48.87, 2.35), tagIds: [resto] });
  s.putSave({ place: localPoint('rev0000d', 'D', 48.88, 2.35), tagIds: [resto, warn] });
  s.putSave({ place: localPoint('rev0000f', 'F', 48.89, 2.35), tagIds: [warn] });
  s.removeSaveTag('local:rev0000d', warn);
  // In the trash: the migration left it alone.
  s.putSave({ place: localPoint('rev0000t', 'T', 48.9, 2.35), tagIds: [warn] });
  s.deleteSave('local:rev0000t');
  return { ...d, warn, resto };
}

describe('revert of the "Lire commentaire" migration', () => {
  it('restores the tag on exactly the places that had it, clears only the flags the migration set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tl-revert-'));
    const file = join(dir, 'db.sqlite');
    const { s, warn, resto } = before(new NodeSqliteDriver(file));
    expect(beta46Migration(s)).toBe(3);
    expect(tag(s, warn).deletedAt).not.toBeNull();
    // After the migration, by hand: B's flag cleared, F's cleared and set again, C flagged, D edited.
    s.updateSave('local:rev0000b', { warning: false });
    s.updateSave('local:rev0000f', { warning: false });
    s.updateSave('local:rev0000f', { warning: true });
    s.updateSave('local:rev0000c', { warning: true });
    s.updateSave('local:rev0000d', { priceLevel: 2 });
    s.close();
    // Next start (the document read back from SQLite: the history is kept).
    const again = DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(1), newId: seqIds('x'), now: fakeClock(SINCE + 50_000_000).now });
    const plan = planWarningRevert(again.doc, isWarn, SINCE);
    expect(plan.places.map((p) => p.placeId)).toEqual(['local:rev0000a', 'local:rev0000b', 'local:rev0000f']);
    const r = revert(again)!;
    expect(r).toEqual({ tags: ['Lire commentaire'], places: 3, cleared: 1 });
    expect(tag(again, warn).deletedAt).toBeNull();
    expect(save(again, 'rev0000a')).toMatchObject({ tagIds: expect.arrayContaining([warn, resto]), mainTagId: warn });
    expect(save(again, 'rev0000a').warning).toBeUndefined();
    expect(save(again, 'rev0000b')).toMatchObject({ mainTagId: resto });
    expect(save(again, 'rev0000b').tagIds.sort()).toEqual([resto, warn].sort());
    expect(save(again, 'rev0000b').warning).toBeUndefined();
    expect(save(again, 'rev0000f')).toMatchObject({ tagIds: [warn], warning: true });
    expect(save(again, 'rev0000c')).toMatchObject({ tagIds: [resto], warning: true });
    expect(save(again, 'rev0000d').tagIds).toEqual([resto]);
    again.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('runs once: a second run, and a run after I remove the tag again, change nothing', () => {
    const { s, warn } = before();
    beta46Migration(s);
    expect(revert(s)).not.toBeNull();
    expect(revert(s)).toBeNull();
    s.removeSaveTag('local:rev0000a', warn);
    s.updateSave('local:rev0000b', { warning: true });
    expect(revert(s)).toBeNull();
    expect(save(s, 'rev0000a').tagIds).not.toContain(warn);
    expect(save(s, 'rev0000b').warning).toBe(true);
    // Trashed by hand afterwards: stays in the trash.
    s.deleteTag(warn);
    expect(revert(s)).toBeNull();
    expect(tag(s, warn).deletedAt).not.toBeNull();
    s.close();
  });

  it('the marker syncs: my other device has nothing to do; two devices reverting at once converge', () => {
    const a = before();
    beta46Migration(a.s);
    const b = open(2);
    b.s.merge(a.s.exportDoc());
    const c = open(3);
    c.s.merge(a.s.exportDoc());
    // A reverts; B gets it before trying: nothing to do.
    revert(a.s);
    b.s.merge(a.s.exportDoc());
    expect(revert(b.s)).toBeNull();
    // C reverts offline at the same time as A: the same result once merged, both ways.
    expect(revert(c.s)).not.toBeNull();
    a.s.merge(c.s.exportDoc());
    c.s.merge(a.s.exportDoc());
    for (const s of [a.s, c.s]) {
      expect(tag(s, a.warn).deletedAt).toBeNull();
      expect(['rev0000a', 'rev0000b', 'rev0000f'].every((p) => save(s, p).tagIds.includes(a.warn))).toBe(true);
      expect(['rev0000a', 'rev0000b', 'rev0000f'].some((p) => save(s, p).warning)).toBe(false);
      expect(revert(s)).toBeNull();
    }
    a.s.close();
    b.s.close();
    c.s.close();
  });

  it('a device still on beta.46 that migrates later is reverted too (its own marker)', () => {
    const a = before();
    const old = open(2);
    old.s.merge(a.s.exportDoc());
    beta46Migration(a.s);
    revert(a.s);
    // The old device had not received anything yet: it migrates now, then syncs.
    beta46Migration(old.s);
    a.s.merge(old.s.exportDoc());
    expect(tag(a.s, a.warn).deletedAt).not.toBeNull();
    expect(revert(a.s)).not.toBeNull();
    expect(tag(a.s, a.warn).deletedAt).toBeNull();
    expect(['rev0000a', 'rev0000b', 'rev0000f'].every((p) => save(a.s, p).tagIds.includes(a.warn) && !save(a.s, p).warning)).toBe(true);
    a.s.close();
    old.s.close();
  });

  it('a tag the migration trashed while unused comes back; an older deletion does not', () => {
    const { s } = open();
    const unused = s.createTag({ name: 'Read comment' });
    beta46Migration(s);
    expect(tag(s, unused).deletedAt).not.toBeNull();
    expect(revert(s)).toMatchObject({ tags: ['Read comment'], places: 0 });
    expect(tag(s, unused).deletedAt).toBeNull();
    expect(revert(s)).toBeNull();
    // Deleted before the cut-off date: not the migration's.
    const old = open(4);
    const t = old.s.createTag({ name: 'Lire commentaire' });
    old.s.deleteTag(t);
    expect(revertWarningMigration(old.s, isWarn, Number.MAX_SAFE_INTEGER, Date.now())).toBeNull();
    s.close();
    old.s.close();
  });

  it('nothing to do without such a tag, or when the user never had the migration', () => {
    const { s, warn } = before();
    expect(revert(s)).toBeNull();
    expect(save(s, 'rev0000a').tagIds).toContain(warn);
    s.close();
  });
});
