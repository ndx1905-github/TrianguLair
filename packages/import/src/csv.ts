// SPDX-License-Identifier: MPL-2.0
/**
 * A small RFC 4180 CSV reader: quoted fields with embedded separators,
 * quotes and newlines, CRLF or LF, a UTF-8 BOM, and the separator sniffed
 * among `,` `;` and tab (spreadsheets in French locales write `;`).
 */
import { ImportLimitError, MAX_CSV_CELLS, MAX_CSV_COLUMNS } from './budgets.ts';

export interface CsvTable {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Picks the separator that splits the first line (outside quotes) into the most fields. */
export function sniffDelimiter(text: string): string {
  const candidates = [',', ';', '\t'];
  const counts = [0, 0, 0];
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted) {
      const index = candidates.indexOf(ch);
      if (index >= 0) counts[index] = counts[index]! + 1;
    }
  }
  const best = counts.indexOf(Math.max(...counts));
  return candidates[best] ?? ',';
}

export function parseCsvRows(
  input: string,
  delimiter?: string,
  maxRecords = Number.MAX_SAFE_INTEGER,
  maxCells = MAX_CSV_CELLS,
  maxColumns = MAX_CSV_COLUMNS,
): { rows: string[][]; delimiter: string } {
  const text = stripBom(input);
  const d = delimiter ?? sniffDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let cells = 0;
  const addCell = () => {
    if (row.length >= maxColumns) throw new ImportLimitError('csvColumns', maxColumns);
    if (++cells > maxCells) throw new ImportLimitError('csvCells', maxCells);
    row.push(field);
    field = '';
  };
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field.trim() === '') {
      field = '';
      quoted = true;
      i++;
    } else if (ch === d) {
      addCell();
      i++;
    } else if (ch === '\r' || ch === '\n') {
      addCell();
      rows.push(row);
      if (rows.length > maxRecords + 1) throw new ImportLimitError('records', maxRecords);
      row = [];
      field = '';
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== '' || row.length > 0) {
    addCell();
    rows.push(row);
  }
  // Drop blank lines.
  return { rows: rows.filter((r) => r.some((f) => f.trim() !== '')), delimiter: d };
}

export function parseCsv(
  input: string,
  delimiter?: string,
  maxRecords = Number.MAX_SAFE_INTEGER,
  maxCells = MAX_CSV_CELLS,
  maxColumns = MAX_CSV_COLUMNS,
): CsvTable {
  const { rows, delimiter: d } = parseCsvRows(input, delimiter, maxRecords, maxCells, maxColumns);
  const headers = (rows[0] ?? []).map((h) => h.trim());
  return { headers, rows: rows.slice(1), delimiter: d };
}

/** Quotes a field when needed (export). */
export function csvField(v: string, delimiter = ','): string {
  return /["\r\n]/.test(v) || v.includes(delimiter) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly string[])[], delimiter = ','): string {
  return [headers, ...rows].map((r) => r.map((f) => csvField(f, delimiter)).join(delimiter)).join('\r\n') + '\r\n';
}
