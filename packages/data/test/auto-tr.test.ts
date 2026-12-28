// SPDX-License-Identifier: MPL-2.0
/**
 * Automatic translations kept in my document (crdt/autoTr.ts: comments I read, the queue's
 * claims) and tag labels filled automatically (`la:<lang>` marks): shared by my devices, bounded,
 * never touching a comment or a label I set.
 */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { AUTO_TR_ROOT, MAX_AUTO_TR, readAutoTr, writeAutoTr } from '../src/crdt/autoTr.ts';
import { createDataDoc } from '../src/crdt/doc.ts';
import { hexActor, osmPoint } from './helpers.ts';
import { openStore } from './stores.ts';

describe('autoTr: translations of comments I read, synced to my devices', () => {
  it('two devices: a translation and a claim made on one are read on the other; removed with null', () => {
    const a = openStore({ actor: hexActor(1) });
    const b = openStore({ actor: hexActor(2) });
    a.editAutoTr({ 'r\nHASH\nfr': JSON.stringify({ t: 'Bonjour', s: 'en', at: 1 }), 'c\nOTHER\nfr': JSON.stringify({ d: 'A', x: 99 }) });
    b.merge(a.exportDoc());
    expect(b.autoTr()).toEqual({ 'r\nHASH\nfr': '{"t":"Bonjour","s":"en","at":1}', 'c\nOTHER\nfr': '{"d":"A","x":99}' });
    expect(b.autoTrEntry('r\nHASH\nfr')).toContain('Bonjour');
    b.editAutoTr({ 'c\nOTHER\nfr': null });
    a.merge(b.exportDoc());
    expect(Object.keys(a.autoTr())).toEqual(['r\nHASH\nfr']);
  });

  it("the queue's failure records travel too (every device skips a « non traduisible » item)", () => {
    const a = openStore({ actor: hexActor(1) });
    const b = openStore({ actor: hexActor(2) });
    a.editAutoTr({ 'f\nHASH\nen': JSON.stringify({ n: 3, r: 'tooLong', at: 1, nx: 0, g: 1 }) });
    b.merge(a.exportDoc());
    expect(b.autoTrEntry('f\nHASH\nen')).toContain('tooLong');
  });

  it('refuses bad keys and values, and more than the limit; ignores foreign values', () => {
    const doc = createDataDoc();
    expect(() => doc.transact(() => writeAutoTr(doc, { 'x\nh\nfr': 'v' }))).toThrow('bad key');
    expect(() => doc.transact(() => writeAutoTr(doc, { 'r\nh': 'v' }))).toThrow('bad key');
    expect(() => doc.transact(() => writeAutoTr(doc, { 'r\nh\nfr': 'x'.repeat(12_001) }))).toThrow('bad value');
    doc.getMap(AUTO_TR_ROOT).set('r\nh\nen', 42);
    expect(readAutoTr(doc)).toEqual({});
    doc.transact(() => {
      for (let i = 0; i < MAX_AUTO_TR - 1; i++) writeAutoTr(doc, { [`r\nh${i}\nfr`]: 'v' });
    });
    expect(() => doc.transact(() => writeAutoTr(doc, { 'r\nmore\nfr': 'v' }))).toThrow('too many');
  });

  it('never touches saves: the comment stays as written', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(1, 'Café', 48.85, 2.35), comment: 'Great coffee' });
    s.editAutoTr({ 'r\nh\nfr': '{"t":"Super café"}' });
    expect(s.repo.getSave(s.saveId('osm:node/1'))?.comment).toBe('Great coffee');
    // An older app keeps the unknown root type as it is.
    const copy = new Y.Doc();
    Y.applyUpdate(copy, s.exportDoc());
    expect(copy.getMap(AUTO_TR_ROOT).get('r\nh\nfr')).toBe('{"t":"Super café"}');
  });
});

describe('tag labels filled automatically', () => {
  it('a label written with its mark is marked; an unchanged label keeps it; a correction removes it', () => {
    const s = openStore();
    const id = s.createTag({ name: 'Glaciers', labels: { fr: 'Glaciers' } });
    expect(s.tagLabelsAuto()).toEqual({});
    s.updateTag(id, { labels: { en: 'Ice cream shops' }, labelsAuto: { en: 'SRC' } });
    expect(s.tagLabelsAuto()).toEqual({ [id]: { en: 'SRC' } });
    expect(s.repo.tags().find((t) => t.id === id)?.labels).toEqual({ en: 'Ice cream shops', fr: 'Glaciers' });
    // The tag editor saves both labels unchanged: the mark stays.
    s.updateTag(id, { name: 'Glaciers', labels: { fr: 'Glaciers', en: 'Ice cream shops' } });
    expect(s.tagLabelsAuto()).toEqual({ [id]: { en: 'SRC' } });
    // My correction: the mark goes.
    s.updateTag(id, { labels: { en: 'Ice creams' } });
    expect(s.tagLabelsAuto()).toEqual({});
    expect(s.repo.tags().find((t) => t.id === id)?.labels?.en).toBe('Ice creams');
  });

  it('a removed label loses its mark; marks merge between devices', () => {
    const a = openStore({ actor: hexActor(1) });
    const id = a.createTag({ name: 'Bars', labels: { fr: 'Bars' } });
    const b = openStore({ actor: hexActor(2) });
    b.merge(a.exportDoc());
    b.updateTag(id, { labels: { en: 'Bars (EN)' }, labelsAuto: { en: 'H' } });
    a.merge(b.exportDoc());
    expect(a.tagLabelsAuto()).toEqual({ [id]: { en: 'H' } });
    a.updateTag(id, { labels: { en: null } });
    expect(a.tagLabelsAuto()).toEqual({});
  });
});
