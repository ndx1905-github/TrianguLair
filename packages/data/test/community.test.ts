// SPDX-License-Identifier: MPL-2.0
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { NodeSqliteDriver } from '../src/driver/node.ts';
import { osmPoint } from './helpers.ts';
import { openStore } from './stores.ts';

const MAP = 'community:AAAAAAAAAAAAAAAAAAAAAA';
const MAP2 = 'community:BBBBBBBBBBBBBBBBBBBBBB';

describe('community entries in my document', () => {
  it('stores, updates and removes keys without touching saves', () => {
    const store = openStore();
    const p = store.putSave({ place: osmPoint(1, 'Pizzeria', 48.85, 2.35), comment: 'Crispy' });
    store.editCommunity({ [MAP]: { name: 'Lyon bouchons', secret: 'abc', 'o:1': '{"t":"add"}' } });
    store.editCommunity({ [MAP]: { name: 'Bouchons', 'o:1': null }, [MAP2]: { hidden: true, epoch: 2 } });
    expect(store.communities()).toEqual({ [MAP]: { name: 'Bouchons', secret: 'abc' }, [MAP2]: { hidden: true, epoch: 2 } });
    expect(store.community(MAP2)).toEqual({ hidden: true, epoch: 2 });
    expect(store.community('community:CCCCCCCCCCCCCCCCCCCCCC')).toBeNull();
    expect(store.repo.getMySaveForPlace(p)?.comment).toBe('Crispy');
  });

  it('refuses bad ids and values', () => {
    const store = openStore();
    expect(() => store.editCommunity({ 'list:x': { a: 1 } })).toThrow(/bad map id/);
    expect(() => store.editCommunity({ [MAP]: { a: Number.NaN } })).toThrow(/bad value/);
    expect(() => store.editCommunity({ [MAP]: { '': 1 } })).toThrow(/bad key/);
  });

  it('survives a reopen (stored like any change) and merges between two devices', () => {
    const driver = new NodeSqliteDriver(':memory:');
    const a = openStore({ driver, actor: 'a' });
    a.editCommunity({ [MAP]: { name: 'Map', 'o:a1': 'x' } });

    const again = openStore({ driver, actor: 'a' });
    expect(again.community(MAP)).toEqual({ name: 'Map', 'o:a1': 'x' });

    const b = openStore({ actor: 'b' });
    b.merge(again.exportDoc());
    b.editCommunity({ [MAP]: { 'o:b1': 'y' } });
    again.editCommunity({ [MAP]: { 'o:a2': 'z' } });
    again.merge(b.exportDoc());
    b.merge(again.exportDoc());
    expect(again.community(MAP)).toEqual({ name: 'Map', 'o:a1': 'x', 'o:a2': 'z', 'o:b1': 'y' });
    expect(b.community(MAP)).toEqual(again.community(MAP));
  });

  it('an older replica that never reads the root keeps and re-exports it', () => {
    const a = openStore({ actor: 'a' });
    a.editCommunity({ [MAP]: { name: 'Map' } });
    // A plain Yjs replica (what an older app version does with a root type it does not know).
    const old = new Y.Doc();
    Y.applyUpdate(old, a.exportDoc());
    const c = openStore({ actor: 'c' });
    c.merge(Y.encodeStateAsUpdate(old));
    expect(c.community(MAP)).toEqual({ name: 'Map' });
  });
});
