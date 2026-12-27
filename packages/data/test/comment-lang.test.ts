// SPDX-License-Identifier: MPL-2.0
/**
 * The language of my comment (`commentLang`) and my versions of it in other
 * languages (`tr:<lang>` keys of the save entry, `commentTr` in records):
 * optional additions. Older versions ignore and keep them (unknown fields);
 * this version reads documents without them.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DocTx, createDataDoc, mergeDataDocs, readCommentLang, readCommentTr, saveEntry } from '../src/crdt/doc.ts';
import { readSave } from '../src/crdt/project.ts';
import { NodeSqliteDriver } from '../src/driver/node.ts';
import { DataStore } from '../src/store.ts';
import { SCHEMA_VERSION } from '../src/sqlite/schema.ts';
import { normalizeSnapshot } from '../src/place.ts';
import { MAX_COMMENT_TRANSLATIONS, MAX_TRANSLATION_CHARS, cleanCommentTr, commentFor, normalizeLangTag } from '../src/lang.ts';
import { FRIEND, ME, hexActor, osmPoint, seqIds } from './helpers.ts';
import { openStore } from './stores.ts';

const P1 = 'osm:node/1';

describe('language tags', () => {
  it('normalizes the accepted forms and refuses the others', () => {
    expect(normalizeLangTag('FR')).toBe('fr');
    expect(normalizeLangTag('en-gb')).toBe('en-GB');
    expect(normalizeLangTag('zh-hant-tw')).toBe('zh-Hant-TW');
    expect(normalizeLangTag('es-419')).toBe('es-419');
    for (const bad of ['', 'e', 'english', 'en_GB', 'x-private', 'de-CH-1996', 'en-GB-u-ca-gregory', 42, null, '<b>']) {
      expect(normalizeLangTag(bad)).toBeNull();
    }
  });

  it('cleans untrusted translations: valid tags, non-empty bounded texts, at most the limit', () => {
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`a${String.fromCharCode(97 + i)}`, `t${i}`]));
    expect(Object.keys(cleanCommentTr(many))).toHaveLength(MAX_COMMENT_TRANSLATIONS);
    expect(cleanCommentTr({ EN: 'Hi', 'bad tag': 'x', de: '', it: 3, es: 'x'.repeat(MAX_TRANSLATION_CHARS + 1) })).toEqual({ en: 'Hi' });
    expect(cleanCommentTr(['en'])).toEqual({});
  });

  it("picks the version for a reader's language", () => {
    const tr = { en: 'Great pizza', 'pt-BR': 'Pizza ótima' };
    expect(commentFor('Super pizza', 'fr', tr, 'en-US')).toEqual({ text: 'Great pizza', lang: 'en', translated: true });
    expect(commentFor('Super pizza', 'fr', tr, 'pt-BR').text).toBe('Pizza ótima');
    expect(commentFor('Super pizza', 'fr', tr, 'pt').text).toBe('Pizza ótima');
    expect(commentFor('Super pizza', 'fr', tr, 'fr-CA')).toEqual({ text: 'Super pizza', lang: 'fr', translated: false });
    expect(commentFor('Super pizza', 'fr', tr, 'de')).toEqual({ text: 'Super pizza', lang: 'fr', translated: false });
    expect(commentFor('', 'fr', tr, 'en').text).toBe('');
  });
});

describe('comment language and versions on my save', () => {
  it('round-trip through the document and the projection; set, replace and remove per language', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35), comment: 'Super pizza', commentLang: 'FR', commentTr: { en: 'Great pizza' } });
    expect(s.repo.getSave(s.saveId(P1))).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Great pizza' } });
    expect(readSave(s.doc, P1, ME)!.save).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Great pizza' } });
    expect(saveEntry(s.doc, P1)!.get('tr:en')).toBe('Great pizza');
    s.updateSave(P1, { commentTr: { de: 'Tolle Pizza', en: 'Excellent pizza' } });
    expect(s.repo.getSave(s.saveId(P1))!.commentTr).toEqual({ de: 'Tolle Pizza', en: 'Excellent pizza' });
    s.updateSave(P1, { commentTr: { de: null, en: '  ' } });
    expect(s.repo.getSave(s.saveId(P1))!.commentTr).toEqual({});
    expect([...saveEntry(s.doc, P1)!.keys()].some((k) => k.startsWith('tr:'))).toBe(false);
    s.updateSave(P1, { commentLang: 'it' });
    expect(s.repo.getSave(s.saveId(P1))!.commentLang).toBe('it');
    s.updateSave(P1, { commentLang: null });
    expect(s.repo.getSave(s.saveId(P1))!.commentLang).toBeNull();
    expect(saveEntry(s.doc, P1)!.has('commentLang')).toBe(false);
    // Other edits leave them alone; full and incremental projections agree.
    s.updateSave(P1, { commentLang: 'fr', commentTr: { en: 'Great pizza' } });
    s.updateSave(P1, { status: 'tried', comment: 'Super pizza !' });
    expect(s.repo.getSave(s.saveId(P1))).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Great pizza' } });
    const dump = s.repo.dumpOwnData();
    expect(dump).toContain('"comment_lang":"fr"');
    s.reproject();
    expect(s.repo.dumpOwnData()).toBe(dump);
  });

  it('marks versions made automatically with their source hash; an edit by hand clears the mark', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35), comment: 'Super pizza', commentLang: 'fr' });
    s.updateSave(P1, { commentTr: { en: 'Great pizza' }, commentTrAuto: { en: 'hash0001AAAA', de: 'hash0001AAAA' } });
    expect(saveEntry(s.doc, P1)!.get('tra:en')).toBe('hash0001AAAA');
    expect(saveEntry(s.doc, P1)!.has('tra:de')).toBe(false);
    expect(s.repo.getSave(s.saveId(P1))!.commentTrAuto).toEqual({ en: 'hash0001AAAA' });
    expect(readSave(s.doc, P1, ME)!.save.commentTrAuto).toEqual({ en: 'hash0001AAAA' });
    const dump = s.repo.dumpOwnData();
    s.reproject();
    expect(s.repo.dumpOwnData()).toBe(dump);
    expect(() => s.updateSave(P1, { commentTrAuto: { en: 'bad hash!' } })).toThrow(TypeError);
    s.updateSave(P1, { commentTr: { en: 'Great pizza!' } });
    expect(s.repo.getSave(s.saveId(P1))!.commentTrAuto).toEqual({});
    expect(saveEntry(s.doc, P1)!.has('tra:en')).toBe(false);
    // A friend's: the languages only.
    s.repo.upsertForeignSave({ id: `${FRIEND}:1`, ownerId: FRIEND, place: normalizeSnapshot(osmPoint(2, 'X', 48.8, 2.3)), comment: 'Hallo', commentTr: { fr: 'Salut' }, commentTrAuto: ['fr', 'en'], createdAt: 1, updatedAt: 1 });
    expect(s.repo.getSave(`${FRIEND}:1`)!.commentTrAuto).toEqual({ fr: '' });
  });

  it('keeps the translations I propose to friends in my document (an unknown root for older apps)', () => {
    const s = openStore();
    expect(s.trSuggestions()).toEqual({});
    s.editTrSuggestions({ 'friend\nosm:node/1\nen': '{"t":"x"}' });
    expect(s.trSuggestions()).toEqual({ 'friend\nosm:node/1\nen': '{"t":"x"}' });
    expect(() => s.editTrSuggestions({ 'no-separators': 'x' })).toThrow();
    const copy = new Y.Doc();
    Y.applyUpdate(copy, s.exportDoc());
    expect(copy.getMap('trSuggestions').get('friend\nosm:node/1\nen')).toBe('{"t":"x"}');
    s.editTrSuggestions({ 'friend\nosm:node/1\nen': null });
    expect(s.trSuggestions()).toEqual({});
  });

  it('marks versions possibly outdated; writing a version clears its mark; only existing versions', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35), comment: 'Super pizza', commentLang: 'fr', commentTr: { en: 'Great pizza', de: 'Tolle Pizza' } });
    expect(s.repo.getSave(s.saveId(P1))!.commentTrOutdated).toEqual([]);
    s.updateSave(P1, { comment: 'Super pizza, pâte fine', commentTrOutdated: { EN: true, de: true, it: true } });
    expect(saveEntry(s.doc, P1)!.get('tro:en')).toBe(true);
    expect(saveEntry(s.doc, P1)!.has('tro:it')).toBe(false);
    expect(s.repo.getSave(s.saveId(P1))!.commentTrOutdated).toEqual(['de', 'en']);
    expect(readSave(s.doc, P1, ME)!.save.commentTrOutdated).toEqual(['de', 'en']);
    const dump = s.repo.dumpOwnData();
    s.reproject();
    expect(s.repo.dumpOwnData()).toBe(dump);
    s.updateSave(P1, { commentTr: { en: 'Great pizza, thin crust' } });
    expect(s.repo.getSave(s.saveId(P1))!.commentTrOutdated).toEqual(['de']);
    s.updateSave(P1, { commentTr: { de: null } });
    expect(saveEntry(s.doc, P1)!.has('tro:de')).toBe(false);
    s.updateSave(P1, { commentTr: { en: 'Pizza' }, commentTrOutdated: { en: true } });
    expect(s.repo.getSave(s.saveId(P1))!.commentTrOutdated).toEqual(['en']);
    s.updateSave(P1, { commentTrOutdated: { en: false } });
    expect(s.repo.getSave(s.saveId(P1))!.commentTrOutdated).toEqual([]);
    expect(() => s.updateSave(P1, { commentTrOutdated: { 'bad tag': true } })).toThrow(TypeError);
  });

  it('refuses bad tags, too long texts and too many languages, and writes nothing', () => {
    const s = openStore();
    expect(() => s.putSave({ place: osmPoint(9, 'X', 1, 1), commentLang: 'french' })).toThrow(/language/);
    s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35), comment: 'Bon', commentLang: 'fr' });
    const before = Y.encodeStateVector(s.doc);
    expect(() => s.updateSave(P1, { commentTr: { 'en us': 'x' }, comment: 'changed' })).toThrow(/language/);
    expect(() => s.updateSave(P1, { commentTr: { en: 'x'.repeat(MAX_TRANSLATION_CHARS + 1) } })).toThrow(/too long/);
    const many = Object.fromEntries(Array.from({ length: MAX_COMMENT_TRANSLATIONS + 1 }, (_, i) => [`a${String.fromCharCode(97 + i)}`, 'x']));
    expect(() => s.updateSave(P1, { commentTr: many })).toThrow(/at most/);
    expect(Y.encodeStateVector(s.doc)).toEqual(before);
    expect(s.repo.getSave(s.saveId(P1))).toMatchObject({ comment: 'Bon', commentTr: {} });
  });

  it('reads a document without them, and ignores values it cannot read', () => {
    const doc = createDataDoc(hexActor(1));
    doc.transact(() => new DocTx(doc).putSave({ place: osmPoint(1, 'Old', 1, 1), comment: 'Bon' }));
    expect(readSave(doc, P1, ME)!.save).toMatchObject({ commentLang: null, commentTr: {} });
    const e = saveEntry(doc, P1)!;
    e.set('commentLang', { tag: 'fr' });
    e.set('tr:en', 42);
    e.set('tr:not a tag', 'x');
    expect(readCommentLang(e)).toBeNull();
    expect(readCommentTr(e)).toEqual({});
  });

  it('merges per language across my devices, and folded entries keep them', () => {
    const a = openStore({ actor: hexActor(1), newId: seqIds('a-') });
    const b = openStore({ actor: hexActor(2), newId: seqIds('b-') });
    a.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35), comment: 'Super', commentLang: 'fr' });
    b.merge(a.doc);
    a.updateSave(P1, { commentTr: { en: 'Great' } });
    b.updateSave(P1, { commentTr: { de: 'Toll' } });
    a.merge(b.doc);
    b.merge(a.doc);
    expect(a.repo.getSave(a.saveId(P1))!.commentTr).toEqual({ de: 'Toll', en: 'Great' });
    expect(b.repo.dumpOwnData()).toBe(a.repo.dumpOwnData());
    const c = openStore({ actor: hexActor(3), newId: seqIds('c-') });
    const d = openStore({ actor: hexActor(4), newId: seqIds('d-') });
    c.putSave({ place: osmPoint(2, 'Sushi', 48.86, 2.36) });
    d.putSave({ place: osmPoint(2, 'Sushi', 48.86, 2.36), comment: 'Frais', commentLang: 'fr', commentTr: { en: 'Fresh' } });
    c.merge(d.doc);
    d.merge(c.doc);
    for (const x of [c, d]) expect(x.repo.getSave(x.saveId('osm:node/2'))).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Fresh' } });
  });

  it('a version that does not know the keys keeps them through its own edits', () => {
    // An older version only touches the keys it knows; Yjs merges per key.
    const newer = createDataDoc(hexActor(1));
    newer.transact(() => new DocTx(newer).putSave({ place: osmPoint(1, 'Napoli', 1, 1), comment: 'Super', commentLang: 'fr', commentTr: { en: 'Great' } }));
    const older = createDataDoc(hexActor(2));
    mergeDataDocs(older, newer);
    older.transact(() => {
      const e = saveEntry(older, P1)!;
      e.set('status', 'tried');
      e.set('commentVisibility', 'public');
      e.set('updatedAt', 2);
    });
    mergeDataDocs(newer, older);
    expect(readSave(newer, P1, ME)!.save).toMatchObject({ status: 'tried', commentVisibility: 'public', commentLang: 'fr', commentTr: { en: 'Great' } });
    expect(Y.encodeStateVector(newer)).toEqual(Y.encodeStateVector(older));
  });

  it('a relink carries them over without overwriting the target ones', () => {
    const s = openStore();
    s.putSave({ place: { id: 'local:m0000001', name: 'Spot', geometry: { type: 'Point', coordinates: [1, 1] } }, comment: 'Bon', commentLang: 'fr', commentTr: { en: 'Good' } });
    s.relinkSave('local:m0000001', osmPoint(5, 'Spot', 1, 1));
    expect(s.repo.getSave(s.saveId('osm:node/5'))).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Good' } });
    s.putSave({ place: { id: 'local:m0000002', name: 'Spot 2', geometry: { type: 'Point', coordinates: [2, 2] } }, comment: 'Gut', commentLang: 'de', commentTr: { en: 'Fine', it: 'Buono' } });
    s.relinkSave('local:m0000002', osmPoint(5, 'Spot', 1, 1));
    expect(s.repo.getSave(s.saveId('osm:node/5'))).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Good', it: 'Buono' } });
  });

  it("stores a friend's language and versions, cleaned", () => {
    const s = openStore();
    const place = normalizeSnapshot(osmPoint(1, 'Napoli', 48.85, 2.35));
    s.repo.upsertForeignSave({ id: `${FRIEND}:1`, ownerId: FRIEND, place, comment: 'Super', commentLang: 'FR', commentTr: { en: 'Great', 'x y': 'no' }, createdAt: 1, updatedAt: 1 });
    expect(s.repo.getSave(`${FRIEND}:1`)).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Great' } });
    s.repo.upsertForeignSave({ id: `${FRIEND}:1`, ownerId: FRIEND, place, comment: 'Super', commentLang: 'nope!', createdAt: 1, updatedAt: 2 });
    expect(s.repo.getSave(`${FRIEND}:1`)).toMatchObject({ commentLang: null, commentTr: {} });
  });
});

describe('migration to schema 5 (comment language)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triangulair-lang-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('adds the columns and projects what the document already holds (written by a newer device)', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(5);
    const file = join(dir, 'v4.db');
    const s = DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(7) });
    s.putSave({ place: osmPoint(1, 'Napoli', 48.85, 2.35), comment: 'Super', commentLang: 'fr', commentTr: { en: 'Great' } });
    s.repo.db.exec(`ALTER TABLE saves DROP COLUMN comment_lang; ALTER TABLE saves DROP COLUMN comment_tr; ALTER TABLE saves DROP COLUMN custom_name; ALTER TABLE media DROP COLUMN lat; ALTER TABLE media DROP COLUMN lon; ALTER TABLE media DROP COLUMN taken_at; ALTER TABLE media DROP COLUMN private; ALTER TABLE saves DROP COLUMN osm_absent_at; ALTER TABLE saves DROP COLUMN seen_open_at; ALTER TABLE tags DROP COLUMN labels; ALTER TABLE saves DROP COLUMN comment_tr_outdated; ALTER TABLE saves DROP COLUMN comment_tr_auto; ALTER TABLE saves DROP COLUMN warning; ALTER TABLE saves DROP COLUMN personal; PRAGMA user_version = 4`);
    s.repo.db.run(`UPDATE meta SET value = '4' WHERE key = 'projection_version'`);
    s.close();
    const r = DataStore.open({ driver: new NodeSqliteDriver(file), meId: ME, actor: hexActor(7) });
    expect(r.repo.db.get<{ user_version: number }>('PRAGMA user_version')!.user_version).toBe(SCHEMA_VERSION);
    expect(r.repo.getSave(r.saveId(P1))).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Great' } });
    r.close();
  });
});
