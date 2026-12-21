// SPDX-License-Identifier: MPL-2.0
/**
 * A minimal .xlsx (Office Open XML spreadsheet) writer and reader, on top of fflate (already a
 * dependency, MIT) and the package's own XML reader: no spreadsheet library is bundled.
 *
 * - Writing: one worksheet, text cells as inline strings, numbers as numbers, a bold and frozen
 *   header row. Excel, LibreOffice, Numbers and Google Sheets open it.
 * - Reading: the first worksheet of the workbook, with shared strings, inline strings, numbers,
 *   booleans and formula results (their cached value). Cells are placed by their reference
 *   (`C7`), so sparse rows read right. Styles, dates and formulas are not interpreted.
 *
 * The archive is read with the import budgets (`BoundedZip`): only the few members needed are
 * inflated, with the size limits of every import.
 */
import { strToU8, strFromU8, zipSync } from 'fflate';

import { BoundedZip, ImportLimitError, ImportUnsupportedError, MAX_CSV_CELLS, MAX_CSV_COLUMNS } from '../budgets.ts';
import { parseXml, type XmlElement } from '../xml.ts';

export type SheetCell = string | number | null;

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function esc(s: string): string {
  // Characters XML 1.0 does not allow are dropped (a comment pasted with a control character).
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
}

/** `0` → `A`, `25` → `Z`, `26` → `AA`. */
export function columnName(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** `AA` → `26`; -1 when not a column. */
export function columnIndex(ref: string): number {
  const m = /^([A-Z]{1,3})/i.exec(ref);
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]!.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** One worksheet named `sheetName`; the first row is the header (bold, frozen). */
export function writeXlsx(rows: readonly (readonly SheetCell[])[], sheetName = 'Sheet1'): Uint8Array {
  const width = Math.max(1, ...rows.map((r) => r.length));
  const body = rows
    .map((row, r) => {
      const cells = row
        .map((v, c) => {
          if (v === null || v === '') return '';
          const ref = `${columnName(c)}${r + 1}`;
          const style = r === 0 ? ' s="1"' : '';
          if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${v}</v></c>`;
          return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  const name = esc(sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1');
  const sheet =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="A1:${columnName(width - 1)}${Math.max(1, rows.length)}"/>` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<sheetData>${body}</sheetData></worksheet>`;
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        `</Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`,
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`,
    ),
    'xl/styles.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
        `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
        `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
        `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
        `</styleSheet>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  };
  return zipSync(files, { level: 6, mtime: new Date('2020-01-01T00:00:00Z') });
}

function child(e: XmlElement, name: string): XmlElement | undefined {
  return e.children.find((c) => c.name === name);
}

function children(e: XmlElement, name: string): XmlElement[] {
  return e.children.filter((c) => c.name === name);
}

/** The text of a shared or inline string: plain `<t>`, or the runs `<r><t>` of rich text. */
function stringItem(si: XmlElement): string {
  const t = child(si, 't');
  if (t && !si.children.some((c) => c.name === 'r')) return t.text;
  return children(si, 'r')
    .map((r) => child(r, 't')?.text ?? '')
    .join('');
}

function resolveTarget(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

/** Is this a ZIP holding a spreadsheet workbook? */
export function isXlsx(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  try {
    return new BoundedZip(bytes).entries.some((e) => e.name === 'xl/workbook.xml');
  } catch {
    return false;
  }
}

/** The first worksheet as rows of text (numbers as written in the file). Trailing empty cells are dropped. */
export function readXlsx(bytes: Uint8Array, maxCells = MAX_CSV_CELLS, maxColumns = MAX_CSV_COLUMNS): string[][] {
  const zip = new BoundedZip(bytes);
  const names = new Set(zip.entries.map((e) => e.name));
  if (!names.has('xl/workbook.xml')) throw new ImportUnsupportedError('Not a spreadsheet workbook. Nothing was imported.');
  const first = zip.extract(new Set(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml'].filter((n) => names.has(n))));
  // The first sheet of the workbook, through its relationship (fallback: sheet1.xml).
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = parseXml(strFromU8(first['xl/workbook.xml']!));
  const workbook = child(wb, 'workbook');
  const sheetEl = workbook && child(child(workbook, 'sheets') ?? workbook, 'sheet');
  const rid = sheetEl ? (sheetEl.attrs['r:id'] ?? sheetEl.attrs['id'] ?? Object.entries(sheetEl.attrs).find(([k]) => k.endsWith(':id'))?.[1]) : undefined;
  const relsBytes = first['xl/_rels/workbook.xml.rels'];
  if (rid && relsBytes) {
    const rels = child(parseXml(strFromU8(relsBytes)), 'Relationships');
    const rel = rels?.children.find((r) => r.attrs['Id'] === rid);
    if (rel?.attrs['Target']) sheetPath = resolveTarget('xl/workbook.xml', rel.attrs['Target']);
  }
  if (!names.has(sheetPath)) throw new ImportUnsupportedError('The workbook has no readable sheet. Nothing was imported.');
  const shared: string[] = [];
  const sst = first['xl/sharedStrings.xml'];
  if (sst) {
    const root = child(parseXml(strFromU8(sst)), 'sst');
    for (const si of root ? children(root, 'si') : []) shared.push(stringItem(si));
  }
  const sheetXml = zip.extract(new Set([sheetPath]))[sheetPath]!;
  const ws = child(parseXml(strFromU8(sheetXml)), 'worksheet');
  const data = ws && child(ws, 'sheetData');
  const out: string[][] = [];
  let cells = 0;
  let nextRow = 0;
  for (const row of data ? children(data, 'row') : []) {
    const r = row.attrs['r'] ? Number(row.attrs['r']) - 1 : nextRow;
    if (!Number.isInteger(r) || r < 0 || r > 1_048_575) continue;
    nextRow = r + 1;
    const values: string[] = [];
    let nextCol = 0;
    for (const c of children(row, 'c')) {
      const col = c.attrs['r'] ? columnIndex(c.attrs['r']) : nextCol;
      if (col < 0) continue;
      if (col >= maxColumns) throw new ImportLimitError('csvColumns', maxColumns);
      nextCol = col + 1;
      const type = c.attrs['t'];
      const v = child(c, 'v')?.text ?? '';
      let text: string;
      if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') text = child(c, 'is') ? stringItem(child(c, 'is')!) : '';
      else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
      else text = v;
      if (text === '') continue;
      while (values.length < col) values.push('');
      values[col] = text;
      if (++cells > maxCells) throw new ImportLimitError('csvCells', maxCells);
    }
    while (out.length < r) out.push([]);
    out[r] = values;
  }
  return out;
}
