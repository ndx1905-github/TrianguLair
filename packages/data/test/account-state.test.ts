// SPDX-License-Identifier: MPL-2.0
/**
 * Account state in my document (roots `accountPrefs`, `accountMarks`): the same on all my devices,
 * latest preference wins whatever the merge order, marks are a pruned grow-only set.
 */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { ACCOUNT_MARKS_KEEP_MS, ACCOUNT_PREFS_ROOT, MAX_ACCOUNT_MARKS, readAccountMarks, writeAccountMarks } from '../src/crdt/accountState.ts';
import { createDataDoc } from '../src/crdt/doc.ts';
import { hexActor, seqIds } from './helpers.ts';
import { openStore } from './stores.ts';

const two = () => [openStore({ actor: hexActor(1), newId: seqIds('a-') }), openStore({ actor: hexActor(2), newId: seqIds('b-') })] as const;

describe('account preferences', () => {
  it('a change on one device reaches the other; latest wins, an older write never replaces it', () => {
    const [a, b] = two();
    a.editAccountPrefs({ theme: 'dark', 'translation.autoRead': '0' }, 1000);
    b.merge(a.doc);
    expect(b.accountPrefs()['theme']).toEqual({ v: 'dark', at: 1000 });
    b.editAccountPrefs({ theme: 'light' }, 900);
    expect(b.accountPrefs()['theme']?.v).toBe('dark');
    b.editAccountPrefs({ theme: 'light' }, 2000);
    a.merge(b.doc);
    expect(a.accountPrefs()['theme']).toEqual({ v: 'light', at: 2000 });
    a.editAccountPrefs({ 'translation.autoRead': null }, 3000);
    b.merge(a.doc);
    expect(b.accountPrefs()['translation.autoRead']).toEqual({ v: null, at: 3000 });
  });

  it('concurrent changes offline: the latest wins on both, whatever the merge order', () => {
    const [a, b] = two();
    a.editAccountPrefs({ locale: 'fr' }, 5000);
    b.editAccountPrefs({ locale: 'en' }, 4000);
    b.editAccountPrefs({ theme: 'dark' }, 4500);
    a.merge(b.doc);
    b.merge(a.doc);
    expect(a.accountPrefs()).toEqual(b.accountPrefs());
    expect(a.accountPrefs()['locale']?.v).toBe('fr');
    expect(a.accountPrefs()['theme']?.v).toBe('dark');
  });

  it('compact: one stored value per name once devices met', () => {
    const [a, b] = two();
    a.editAccountPrefs({ theme: 'dark' }, 1);
    b.merge(a.doc);
    b.editAccountPrefs({ theme: 'light' }, 2);
    a.merge(b.doc);
    a.editAccountPrefs({ theme: 'dark' }, 3);
    b.merge(a.doc);
    expect([...b.doc.getMap(ACCOUNT_PREFS_ROOT).keys()].filter((k) => k.startsWith('theme\n'))).toHaveLength(1);
    expect(b.accountPrefs()['theme']?.v).toBe('dark');
  });

  it('the cache follows merges', () => {
    const [a, b] = two();
    expect(b.accountPrefs()['theme']).toBeUndefined();
    a.editAccountPrefs({ theme: 'dark' }, 1);
    b.merge(a.doc);
    expect(b.accountPrefs()['theme']?.v).toBe('dark');
    expect(b.accountMarks()).toEqual({});
    a.addAccountMarks(['r:x'], 10);
    b.merge(a.doc);
    expect(b.accountMarks()).toEqual({ 'r:x': 10 });
  });
});

describe('account marks', () => {
  it('a grow-only set: concurrent additions all survive, a mark keeps its first time', () => {
    const [a, b] = two();
    a.addAccountMarks(['r:1', 'i:2'], 100);
    b.addAccountMarks(['r:1', 'h:3'], 200);
    a.merge(b.doc);
    b.merge(a.doc);
    expect(Object.keys(a.accountMarks()).sort()).toEqual(['h:3', 'i:2', 'r:1']);
    expect(a.accountMarks()).toEqual(b.accountMarks());
    a.addAccountMarks(['i:2'], 999);
    expect(a.accountMarks()['i:2']).toBe(100);
  });

  it('pruned: marks older than the keep time go, then the oldest past the cap', () => {
    const doc = createDataDoc('1'.padStart(32, '0'));
    doc.transact(() => writeAccountMarks(doc, ['old'], 0));
    const now = ACCOUNT_MARKS_KEEP_MS + 10;
    doc.transact(() => writeAccountMarks(doc, ['new'], now));
    expect(Object.keys(readAccountMarks(doc))).toEqual(['new']);
    const keys = Array.from({ length: MAX_ACCOUNT_MARKS + 5 }, (_, i) => `k${i}`);
    doc.transact(() => writeAccountMarks(doc, keys, now + 1));
    expect(Object.keys(readAccountMarks(doc))).toHaveLength(MAX_ACCOUNT_MARKS);
    // An update to older replicas is plain Yjs: the roots survive a round trip unread.
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    expect(copy.getMap('accountMarks').size).toBe(MAX_ACCOUNT_MARKS);
  });
});
