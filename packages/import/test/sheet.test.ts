// SPDX-License-Identifier: MPL-2.0
import { strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';

import { placeIdFromOsm } from '@triangulair/data';

import {
  applySheet,
  columnIndex,
  columnName,
  diffSheet,
  readSheet,
  readXlsx,
  resolveTagPaths,
  sheetCsv,
  sheetRows,
  sheetXlsx,
  splitTagCell,
  undoSheet,
  writeXlsx,
} from '../src/index.ts';
import { openStore } from './helpers.ts';

function seed() {
  const store = openStore('s');
  const resto = store.createTag({ name: 'Restaurant', color: '#E11D48' });
  const thai = store.createTag({ name: 'Thaï', parentId: resto, color: '#F59E0B' });
  const bar = store.createTag({ name: 'Bar', color: '#2563EB' });
  const osm = store.putSave({
    place: { osm: { type: 'node', id: 42 }, name: 'Chez Lek', category: 'amenity=restaurant', geometry: { type: 'Point', coordinates: [2.35, 48.86] } },
    tagIds: [thai, bar],
    mainTagId: thai,
    comment: 'Pad see ew',
    status: 'favorite',
    rating: 4,
    priceLevel: 2,
  });
  const local = store.putSave({
    place: { id: 'local:abcabc01', name: 'Corner bench', geometry: { type: 'Point', coordinates: [2.3, 48.8] } },
    status: 'to_try',
  });
  const plain = store.putSave({
    place: { id: 'local:defdef02', name: 'Old bakery', category: 'shop=bakery', geometry: { type: 'Point', coordinates: [2.31, 48.81] } },
  });
  return { store, resto, thai, bar, osm, local, plain };
}

/** The exported grid as a header-keyed table, to edit cells by column name. */
function grid(bytes: Uint8Array) {
  const rows = readXlsx(bytes);
  const header = rows[0]!;
  return {
    rows,
    set(placeId: string, column: string, value: string) {
      const r = rows.find((x) => x[0] === placeId)!;
      const c = header.indexOf(column);
      while (r.length <= c) r.push('');
      r[c] = value;
    },
    bytes: () => writeXlsx(rows),
  };
}

describe('spreadsheet export', () => {
  it('writes the simple columns, and the detailed ones on demand', () => {
    const { store, osm } = seed();
    const simple = sheetRows(store.repo);
    expect(simple.columns).toEqual(['id', 'name', 'custom_name', 'category', 'tags', 'comment', 'comment_lang', 'comment (en)', 'comment (fr)', 'favorite', 'not_tested', 'address', 'latitude', 'longitude', 'osm_url', 'existence', 'created_at', 'updated_at']);
    const detailed = sheetRows(store.repo, { detailed: true });
    expect(detailed.columns).toContain('rating');
    expect(detailed.columns).toContain('price');
    expect(detailed.columns).toContain('status');
    const row = Object.fromEntries(detailed.columns.map((c, i) => [c, detailed.rows[0]![i]]));
    expect(row).toMatchObject({
      id: osm,
      name: 'Chez Lek',
      tags: 'Restaurant › Thaï; Bar',
      comment: 'Pad see ew',
      favorite: 'yes',
      not_tested: '',
      rating: 4,
      price: 2,
      status: 'favorite',
      latitude: 48.86,
      longitude: 2.35,
      osm_url: 'https://www.openstreetmap.org/node/42',
      existence: 'open',
    });
    expect(String(row.created_at)).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it('only the chosen places', () => {
    const { store, local } = seed();
    expect(sheetRows(store.repo, { placeIds: [local] }).rows.map((r) => r[0])).toEqual([local]);
  });

  it('an xlsx that reads back (inline strings, numbers, special characters)', () => {
    const { store } = seed();
    const rows = readXlsx(sheetXlsx(store.repo));
    expect(rows[0]![0]).toBe('id');
    expect(rows).toHaveLength(4);
    expect(rows[1]![4]).toBe('Restaurant › Thaï; Bar');
    const odd = readXlsx(writeXlsx([['a', 'b'], ['<x> & "y"\nline 2', 3.5], [null, 'z']]));
    expect(odd).toEqual([['a', 'b'], ['<x> & "y"\nline 2', '3.5'], ['', 'z']]);
  });

  it('a CSV with the same columns', () => {
    const { store } = seed();
    const csv = sheetCsv(store.repo);
    expect(csv.split('\r\n')[0]).toBe('id,name,custom_name,category,tags,comment,comment_lang,comment (en),comment (fr),favorite,not_tested,address,latitude,longitude,osm_url,existence,created_at,updated_at');
  });

  it('column names', () => {
    expect(columnName(0)).toBe('A');
    expect(columnName(25)).toBe('Z');
    expect(columnName(26)).toBe('AA');
    expect(columnIndex('AB12')).toBe(27);
  });
});

describe('tag paths', () => {
  it('maps cells to my tags by path, then by a unique label, else plans new ones', () => {
    const { store, thai, bar } = seed();
    const tags = store.repo.tags();
    expect(splitTagCell('Restaurant › Thaï; Bar')).toEqual([['Restaurant', 'Thaï'], ['Bar']]);
    expect(resolveTagPaths(splitTagCell('restaurant > thai; BAR'), tags)).toEqual([thai, bar]);
    expect(resolveTagPaths(splitTagCell('Thaï'), tags)).toEqual([thai]);
    expect(resolveTagPaths(splitTagCell('Restaurant › Lao; Museum'), tags)).toEqual(['new:Restaurant › Lao', 'new:Museum']);
  });

  it('maps a cell to my tag by any of its labels per language (each level of the path)', () => {
    const { store, thai, bar } = seed();
    store.updateTag(thai, { labels: { fr: 'Thaïe', en: 'Thai food' } });
    store.updateTag(bar, { labels: { fr: 'Bar', en: 'Pub' } });
    const tags = store.repo.tags();
    expect(resolveTagPaths(splitTagCell('Restaurant › Thai food; pub'), tags)).toEqual([thai, bar]);
    expect(resolveTagPaths(splitTagCell('Thaïe'), tags)).toEqual([thai]);
  });
});

describe('comment languages in the spreadsheet', () => {
  function seedLangs() {
    const { store, osm, local, plain } = seed();
    store.updateSave(osm, { commentLang: 'th', commentTr: { en: 'Wide noodles', de: 'Breite Nudeln' } });
    return { store, osm, local, plain };
  }

  it('exports the language, the versions present and the app languages (empty, to fill)', () => {
    const { store, osm, plain } = seedLangs();
    const { columns, rows } = sheetRows(store.repo);
    expect(columns.slice(5, 10)).toEqual(['comment', 'comment_lang', 'comment (de)', 'comment (en)', 'comment (fr)']);
    const row = (id: string) => Object.fromEntries(columns.map((c, i) => [c, rows.find((r) => r[0] === id)![i]]));
    expect(row(osm)).toMatchObject({ comment_lang: 'th', 'comment (de)': 'Breite Nudeln', 'comment (en)': 'Wide noodles', 'comment (fr)': '' });
    expect(row(plain)).toMatchObject({ comment_lang: '', 'comment (de)': '', 'comment (en)': '' });
    // Only the chosen places' languages; other app languages on demand.
    expect(sheetRows(store.repo, { placeIds: [plain], langs: ['es'] }).columns.filter((c) => c.startsWith('comment ('))).toEqual(['comment (es)']);
  });

  it('reads language headers and aliases; ignores invalid codes with a warning', () => {
    const t = readSheet(strToU8('id,Langue du commentaire,Commentaire (FR),comment_en,comment (english),comment visibility,translation (pt-br)\nx,fr,a,b,c,d,e\n'));
    expect(t.columns.comment_lang).toBe(1);
    expect(t.translations).toEqual({ fr: 2, en: 3, 'pt-BR': 6 });
    expect(t.warnings).toEqual([{ kind: 'langColumn', value: 'comment (english)' }]);
    expect(t.extra).toEqual(['comment visibility']);
    expect(readSheet(strToU8('id,lang\nx,fr\n')).columns.comment_lang).toBe(1);
  });

  it('sets the language, sets/replaces/clears versions, marks unchanged versions outdated, undoes it all', () => {
    const { store, osm, plain } = seedLangs();
    const g = grid(sheetXlsx(store.repo));
    g.set(osm, 'comment', 'Pad see ew, extra spicy');
    g.set(osm, 'comment (de)', '');
    g.set(osm, 'comment (fr)', 'Nouilles larges, très épicées');
    g.set(plain, 'comment', 'Croissants');
    g.set(plain, 'comment_lang', 'FR');
    g.set(plain, 'comment (en)', 'Croissants (great)');
    const diff = diffSheet(store.repo, readSheet(g.bytes()));
    expect(diff.warnings).toEqual([]);
    const o = diff.updates.find((u) => u.placeId === osm)!;
    expect(o.changes).toEqual([
      { field: 'comment', before: 'Pad see ew', after: 'Pad see ew, extra spicy' },
      { field: 'translation', lang: 'de', before: 'Breite Nudeln', after: '' },
      { field: 'translation', lang: 'fr', before: '', after: 'Nouilles larges, très épicées' },
      { field: 'translation', lang: 'en', before: 'Wide noodles', after: 'Wide noodles', outdated: true },
    ]);
    const p = diff.updates.find((u) => u.placeId === plain)!;
    expect(p.changes.map((c) => [c.field, c.lang ?? null, c.after])).toEqual([
      ['comment', null, 'Croissants'],
      ['commentLang', null, 'fr'],
      ['translation', 'en', 'Croissants (great)'],
    ]);

    const undo = applySheet(store, diff);
    const s = store.repo.getMySaveForPlace(osm)!;
    expect(s.commentTr).toEqual({ en: 'Wide noodles', fr: 'Nouilles larges, très épicées' });
    expect(s.commentTrOutdated).toEqual(['en']);
    expect(store.repo.getMySaveForPlace(plain)).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Croissants (great)' }, commentTrOutdated: [] });
    // Exported again and re-imported as is: nothing to change (the mark is not set twice).
    const again = diffSheet(store.repo, readSheet(sheetXlsx(store.repo)));
    expect(again.updates).toEqual([]);

    undoSheet(store, undo);
    expect(store.repo.getMySaveForPlace(osm)).toMatchObject({ comment: 'Pad see ew', commentLang: 'th', commentTr: { en: 'Wide noodles', de: 'Breite Nudeln' }, commentTrOutdated: [] });
    expect(store.repo.getMySaveForPlace(plain)).toMatchObject({ comment: '', commentLang: null, commentTr: {} });
  });

  it('a version written in the file is not outdated; invalid codes and too long versions are ignored with a warning', () => {
    const { store, osm } = seedLangs();
    const g = grid(sheetXlsx(store.repo));
    g.set(osm, 'comment', 'Pad see ew, extra spicy');
    g.set(osm, 'comment (en)', 'Wide noodles, extra spicy');
    g.set(osm, 'comment (de)', 'x'.repeat(6000));
    g.set(osm, 'comment_lang', 'thai food');
    const diff = diffSheet(store.repo, readSheet(g.bytes()));
    expect(diff.warnings).toEqual([
      { kind: 'lang', value: 'thai food', row: 2 },
      { kind: 'tooLong', value: 'de', row: 2 },
    ]);
    const o = diff.updates.find((u) => u.placeId === osm)!;
    expect(o.changes.map((c) => [c.field, c.lang ?? null, !!c.outdated])).toEqual([
      ['comment', null, false],
      ['translation', 'en', false],
      ['translation', 'de', true],
    ]);
    applySheet(store, diff);
    expect(store.repo.getMySaveForPlace(osm)).toMatchObject({ commentLang: 'th', commentTr: { en: 'Wide noodles, extra spicy', de: 'Breite Nudeln' }, commentTrOutdated: ['de'] });
  });

  it('new rows carry their language and versions', () => {
    const { store } = seed();
    const csv = 'id,name,latitude,longitude,comment,comment_lang,comment (en)\n,Café X,48.8,2.3,Très bon café,fr,Very good coffee\n';
    const diff = diffSheet(store.repo, readSheet(strToU8(csv)));
    expect(diff.newRows[0]).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Very good coffee' } });
    const undo = applySheet(store, diff, { newRows: new Set([2]), newId: () => 'cafexxx1' });
    expect(store.repo.getMySaveForPlace(undo.created[0]!)).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Very good coffee' } });
  });
});

describe('spreadsheet re-import', () => {
  it('previews only what changed, applies the chosen rows, undoes the batch', () => {
    const { store, osm, local, plain, resto } = seed();
    const g = grid(sheetXlsx(store.repo, { detailed: true }));
    g.set(osm, 'comment', 'Pad see ew, ask for spicy');
    g.set(osm, 'tags', 'Restaurant › Thaï; Restaurant › Lao');
    g.set(local, 'not_tested', '');
    g.set(local, 'favorite', 'yes');
    g.set(local, 'latitude', '48.8005');
    g.set(plain, 'name', 'New bakery');
    g.set(plain, 'rating', '5');
    const diff = diffSheet(store.repo, readSheet(g.bytes()));
    expect(diff.unchanged).toBe(0);
    expect(diff.newTagPaths).toEqual(['Restaurant › Lao']);
    const byId = Object.fromEntries(diff.updates.map((u) => [u.placeId, u.changes.map((c) => c.field)]));
    expect(byId[osm]).toEqual(['comment', 'tags']);
    expect(byId[local]).toEqual(['favorite', 'notTested', 'position']);
    expect(byId[plain]).toEqual(['name', 'rating']);
    expect(diff.updates.find((u) => u.placeId === osm)!.changes[1]).toEqual({ field: 'tags', before: 'Restaurant › Thaï; Bar', after: 'Restaurant › Thaï; Restaurant › Lao' });

    // Only two rows chosen.
    const undo = applySheet(store, diff, { placeIds: new Set([osm, local]) });
    const s = store.repo.getMySaveForPlace(osm)!;
    expect(s.comment).toBe('Pad see ew, ask for spicy');
    const lao = store.repo.tags().find((t) => t.name === 'Lao')!;
    expect(lao.parentId).toBe(resto);
    expect(s.tagIds).toContain(lao.id);
    expect(store.repo.getMySaveForPlace(local)!.status).toBe('favorite');
    expect(store.repo.getPlace(local)!.lat).toBeCloseTo(48.8005, 6);
    expect(store.repo.getPlace(plain)!.name).toBe('Old bakery');

    undoSheet(store, undo);
    const back = store.repo.getMySaveForPlace(osm)!;
    expect(back.comment).toBe('Pad see ew');
    expect(back.tagIds[0]).toBe(store.repo.tags().find((t) => t.name === 'Thaï')!.id);
    expect(back.tagIds).toHaveLength(2);
    expect(store.repo.getMySaveForPlace(local)!.status).toBe('to_try');
    expect(store.repo.getPlace(local)!.lat).toBeCloseTo(48.8, 6);
    expect(store.repo.tags().find((t) => t.name === 'Lao')?.deletedAt ?? null).not.toBeNull();
  });

  it('is robust to reordered, removed and extra columns, and to a CSV', () => {
    const { store, osm, plain } = seed();
    // Only id and comment (reordered), an unknown column, French headers, a ";" CSV.
    const csv = `Notes perso;Commentaire;id\r\nx;Pad see ew;${osm}\r\ny;Croissants;${plain}\r\n`;
    const table = readSheet(strToU8(csv));
    expect(table.extra).toEqual(['Notes perso']);
    const diff = diffSheet(store.repo, table);
    expect(diff.updates.map((u) => [u.placeId, u.changes.map((c) => c.field)])).toEqual([[plain, ['comment']]]);
    expect(diff.unchanged).toBe(1);
    // Removed columns change nothing: my custom name, tags, status and rating stay.
    applySheet(store, diff);
    const p = store.repo.getMySaveForPlace(plain)!;
    expect(p.comment).toBe('Croissants');
    expect(store.repo.getMySaveForPlace(osm)!.status).toBe('favorite');
  });

  it('keeps my own name when the custom-name column is gone; never deletes places', () => {
    const { store, osm } = seed();
    store.updateSave(osm, { customName: 'Lek' });
    const table = readSheet(strToU8(`id,name\r\n${osm},Chez Lek\r\n`));
    expect(diffSheet(store.repo, table).updates).toHaveLength(0);
    const renamed = diffSheet(store.repo, readSheet(strToU8(`id,name,custom_name\r\n${osm},Chez Lek,\r\n`)));
    expect(renamed.updates[0]!.changes).toEqual([{ field: 'name', before: 'Lek', after: 'Chez Lek' }]);
    applySheet(store, renamed);
    expect(store.repo.getMySaveForPlace(osm)!.customName ?? null).toBeNull();
    // A file without some of my places leaves them alone.
    expect(store.repo.ownSaveIds()).toHaveLength(3);
  });

  it('rows without a known id can become new places (tags created), and the undo trashes them', () => {
    const { store } = seed();
    const osmId = placeIdFromOsm('way', 7);
    const csv =
      `id,name,latitude,longitude,tags,comment,not_tested\r\n` +
      `,Picnic spot,48.9,2.4,Parks › Lawns,Bring a blanket,yes\r\n` +
      `${osmId},Some museum,48.85,2.33,Bar,,\r\n` +
      `,No position,,,,,\r\n`;
    const diff = diffSheet(store.repo, readSheet(strToU8(csv)));
    expect(diff.newRows.map((n) => n.name)).toEqual(['Picnic spot', 'Some museum']);
    expect(diff.skipped).toEqual([4]);
    // Not chosen: nothing is created.
    applySheet(store, diff);
    expect(store.repo.ownSaveIds()).toHaveLength(3);
    const undo = applySheet(store, diff, { newRows: new Set(diff.newRows.map((n) => n.row)) });
    expect(undo.created).toHaveLength(2);
    expect(undo.created[1]).toBe(osmId);
    const picnic = store.repo.getMySaveForPlace(undo.created[0]!)!;
    expect(picnic.status).toBe('to_try');
    expect(picnic.comment).toBe('Bring a blanket');
    const lawns = store.repo.tags().find((t) => t.name === 'Lawns')!;
    expect(store.repo.tags().find((t) => t.id === lawns.parentId)!.name).toBe('Parks');
    undoSheet(store, undo);
    expect(store.repo.getMySaveForPlace(undo.created[0]!)!.deletedAt).not.toBeNull();
  });
});
