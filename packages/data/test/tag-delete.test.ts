// SPDX-License-Identifier: MPL-2.0
/** Deleting a sub-tag: its places inherit the parent, its sub-tags move up; restore undoes it. */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { roots } from '../src/crdt/doc.ts';
import type { DataStore } from '../src/store.ts';
import { hexActor, osmPoint, seqIds } from './helpers.ts';
import { openStore } from './stores.ts';

const P = (n: number) => `osm:node/${n}`;

function setup(s: DataStore = openStore({ newId: seqIds('t-') })) {
  const bakery = s.createTag({ name: 'Bakery' });
  const pastry = s.createTag({ name: 'Bakery Pastry', parentId: bakery });
  const croissant = s.createTag({ name: 'Croissants', parentId: pastry });
  // 1: only the sub-tag (its main tag); 2: the sub-tag and the parent (the parent main);
  // 3: the sub-tag and another tag (the sub-tag main); 4: unrelated.
  const other = s.createTag({ name: 'Terrace' });
  s.putSave({ place: osmPoint(1, 'One', 1, 1), tagIds: [pastry] });
  s.putSave({ place: osmPoint(2, 'Two', 1, 1.001), tagIds: [bakery, pastry], mainTagId: bakery });
  s.putSave({ place: osmPoint(3, 'Three', 1, 1.002), tagIds: [pastry, other], mainTagId: pastry });
  s.putSave({ place: osmPoint(4, 'Four', 1, 1.003), tagIds: [other] });
  return { s, bakery, pastry, croissant, other };
}

const tagsOf = (s: DataStore, n: number) => {
  const save = s.repo.getMySaveForPlace(P(n))!;
  return { main: save.mainTagId, tags: [...save.tagIds].sort() };
};

describe('deleting a sub-tag', () => {
  it('its places get the parent (main where the sub-tag was main), its sub-tags move up', () => {
    const { s, bakery, pastry, croissant, other } = setup();
    const r = s.deleteTag(pastry);
    expect(r).toEqual({ kind: 'inherited', parentId: bakery, places: 3 });
    expect(tagsOf(s, 1)).toEqual({ main: bakery, tags: [bakery] });
    expect(tagsOf(s, 2)).toEqual({ main: bakery, tags: [bakery] });
    expect(tagsOf(s, 3)).toEqual({ main: bakery, tags: [bakery, other].sort() });
    expect(tagsOf(s, 4)).toEqual({ main: other, tags: [other] });
    const byId = new Map(s.repo.tags().map((t) => [t.id, t]));
    expect(byId.get(croissant)!).toMatchObject({ parentId: bakery, deletedAt: null, active: true });
    expect(byId.get(pastry)!.deletedAt).not.toBeNull();
    // My places with the parent tag: the three that had the sub-tag.
    const withBakery = s.repo
      .queryPlaces({ source: 'mine' })
      .filter((h) => h.mine?.tagIds.includes(bakery))
      .map((h) => h.id)
      .sort();
    expect(withBakery).toEqual([P(1), P(2), P(3)]);
  });

  it('is one Yjs transaction (one update)', () => {
    const { s, pastry } = setup();
    let updates = 0;
    const count = () => updates++;
    s.doc.on('update', count);
    s.deleteTag(pastry);
    s.doc.off('update', count);
    expect(updates).toBe(1);
  });

  it('restore (undo or from the trash) puts everything back', () => {
    const { s, bakery, pastry, croissant, other } = setup();
    const before = [1, 2, 3, 4].map((n) => tagsOf(s, n));
    s.deleteTag(pastry);
    s.restoreTag(pastry);
    expect([1, 2, 3, 4].map((n) => tagsOf(s, n))).toEqual(before);
    const byId = new Map(s.repo.tags().map((t) => [t.id, t]));
    expect(byId.get(croissant)!.parentId).toBe(pastry);
    expect(byId.get(pastry)!.deletedAt).toBeNull();
    // The undo record is gone: deleting again works the same.
    expect(roots(s.doc).tags.get(pastry)!.has('inherited')).toBe(false);
    expect(s.deleteTag(pastry)).toEqual({ kind: 'inherited', parentId: bakery, places: 3 });
    expect(tagsOf(s, 3)).toEqual({ main: bakery, tags: [bakery, other].sort() });
  });

  it('restore keeps what was changed since: a sub-tag moved elsewhere, another main tag chosen', () => {
    const { s, bakery, pastry, croissant, other } = setup();
    s.deleteTag(pastry);
    s.updateTag(croissant, { parentId: other });
    s.updateSave(P(3), { mainTagId: other });
    s.restoreTag(pastry);
    expect(s.repo.tags().find((t) => t.id === croissant)!.parentId).toBe(other);
    expect(tagsOf(s, 3)).toEqual({ main: other, tags: [other, pastry].sort() });
    // Place 1 got the parent only from the deletion: it goes again.
    expect(tagsOf(s, 1)).toEqual({ main: pastry, tags: [pastry] });
    expect(tagsOf(s, 2).tags).toEqual([bakery, pastry].sort());
  });

  it('friends’ tags linked to it are linked to the parent, and back on restore', () => {
    const { s, bakery, pastry } = setup();
    s.setTagMapping('ed25519:friend', 'Pâtisserie', pastry);
    s.deleteTag(pastry);
    expect(roots(s.doc).tagMappings.get('ed25519:friend\nPâtisserie')).toBe(bakery);
    s.restoreTag(pastry);
    expect(roots(s.doc).tagMappings.get('ed25519:friend\nPâtisserie')).toBe(pastry);
  });

  it('syncs: the other device sees the inheritance, and can undo it', () => {
    const a = openStore({ actor: hexActor(1), newId: seqIds('a-') });
    const b = openStore({ actor: hexActor(2), newId: seqIds('b-') });
    const { bakery, pastry } = setup(a);
    b.merge(a.doc);
    a.deleteTag(pastry);
    b.merge(a.doc);
    expect(tagsOf(b, 1)).toEqual({ main: bakery, tags: [bakery] });
    b.restoreTag(pastry);
    a.merge(b.doc);
    expect(tagsOf(a, 1)).toEqual({ main: pastry, tags: [pastry] });
    expect(Y.encodeStateVector(a.doc)).toEqual(Y.encodeStateVector(b.doc));
  });
});

describe('deleting a top-level tag', () => {
  it('keeps today’s behaviour: its places lose it, its sub-tags go inactive with it', () => {
    const { s, bakery, pastry } = setup();
    expect(s.deleteTag(bakery)).toEqual({ kind: 'top-level', places: 1 });
    const byId = new Map(s.repo.tags().map((t) => [t.id, t]));
    expect(byId.get(bakery)!.deletedAt).not.toBeNull();
    expect(byId.get(pastry)!).toMatchObject({ parentId: bakery, active: false });
    expect(s.repo.getMySaveForPlace(P(2))!.tagIds).not.toContain(bakery);
    s.restoreTag(bakery);
    expect(tagsOf(s, 2)).toEqual({ main: bakery, tags: [bakery, pastry].sort() });
  });

  it('a sub-tag whose parent is in the trash is deleted like a top-level tag', () => {
    const { s, bakery, pastry } = setup();
    s.deleteTag(bakery);
    expect(s.deleteTag(pastry)).toEqual({ kind: 'top-level', places: 3 });
    expect(roots(s.doc).tags.get(pastry)!.has('inherited')).toBe(false);
  });
});
