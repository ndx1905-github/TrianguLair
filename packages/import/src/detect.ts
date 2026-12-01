// SPDX-License-Identifier: MPL-2.0
/**
 * One entry point for a picked file: detects the format from the bytes and
 * the file name, then runs the matching reader. A CSV that is neither a
 * Google list nor a recognized app export is returned as `needsMapping`
 * with a guessed mapping, for the column-mapping screen.
 */
import { parseCsv, stripBom, type CsvTable } from './csv.ts';
import { guessMapping, isGoogleSavedCsv, parseCsvWithMapping, parseGoogleSavedCsv, type ColumnMapping } from './formats/csv.ts';
import { isGoogleLabeledPlaces, isGoogleSavedPlaces, parseGenericGeoJson, parseGoogleLabeledPlaces, parseGoogleSavedPlaces } from './formats/geojson.ts';
import { isZip, looksLikeKml, parseKml, parseKmz } from './formats/kml.ts';
import { isTriangulairArchive, isTriangulairExport, parseTriangulairArchive, parseTriangulairExport } from './formats/triangulair.ts';
import { isMapstrCsv, isMapstrGeoJson, isMapstrZip, parseMapstr, parseMapstrZip } from './formats/mapstr.ts';
import { isPinDropJson, looksLikePinDropText, parsePinDrop } from './formats/pindrop.ts';
import type { ImportFile, ParseResult } from './model.ts';
import { baseName, bytesToText } from './util.ts';
import { checkImportInput, enforceImportLimit, ImportLimitError, IMPORT_LIMITS, inspectZip, validateJsonText, type ImportLimits } from './budgets.ts';

export type ReadOutcome =
  | { kind: 'parsed'; result: ParseResult }
  /** A generic CSV: confirm or correct the mapping, then call `parseCsvWithMapping`. */
  | { kind: 'needsMapping'; table: CsvTable; mapping: ColumnMapping; unmapped: number[]; fileName: string }
  /**
   * `invalid-json`: the file starts like JSON (GeoJSON) but is not valid JSON, e.g. cut short;
   * `invalid-pindrop`: the same for a file that looks like a Pin Drop export.
   */
  | { kind: 'error'; code: 'unreadable' | 'unknown-format' | 'empty' | 'too-new' | 'invalid-json' | 'invalid-pindrop' | 'limit' | 'unsupported'; detail?: string };

function textOf(file: ImportFile): string {
  if (file.text !== undefined) return stripBom(file.text);
  if (file.bytes) return stripBom(bytesToText(file.bytes));
  return '';
}

export function readImportFile(file: ImportFile, limits: ImportLimits = IMPORT_LIMITS): ReadOutcome {
  const name = file.name ?? '';
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
  try {
    checkImportInput(file, limits);
    if (isZip(file.bytes) || ext === 'kmz' || ext === 'zip') {
      if (!file.bytes) return { kind: 'error', code: 'unreadable' };
      inspectZip(file.bytes, limits);
      // My own export with photos, a Mapstr export, or a KMZ.
      if (isMapstrZip(file.bytes)) {
        try {
          return parsed(parseMapstrZip(file.bytes, limits), limits);
        } catch (e) {
          if (e instanceof ImportLimitError) return { kind: 'error', code: 'limit', detail: e.message };
          if (e instanceof Error && ('code' in e) && (e as { code?: string }).code === 'import-unsupported') return { kind: 'error', code: 'unsupported', detail: e.message };
          // Both files unusable (no CSV, and a GeoJSON that is not valid JSON).
          return { kind: 'error', code: 'invalid-json', detail: e instanceof Error ? e.message : String(e) };
        }
      }
      if (isTriangulairArchive(file.bytes)) {
        try {
          return parsed(parseTriangulairArchive(file.bytes, limits), limits);
        } catch (e) {
          if (e instanceof ImportLimitError) return { kind: 'error', code: 'limit', detail: e.message };
          if (e instanceof Error && ('code' in e) && (e as { code?: string }).code === 'import-unsupported') return { kind: 'error', code: 'unsupported', detail: e.message };
          const msg = e instanceof Error ? e.message : String(e);
          return { kind: 'error', code: /newer version/.test(msg) ? 'too-new' : 'unreadable', detail: msg };
        }
      }
      return parsed(parseKmz(file.bytes, limits), limits);
    }
    const text = textOf(file);
    if (!text.trim()) return { kind: 'error', code: 'empty' };
    const head = text.trimStart();
    if (head.startsWith('{') || head.startsWith('[')) {
      let json: unknown;
      try {
        validateJsonText(text, limits);
        json = JSON.parse(text);
      } catch (e) {
        if (e instanceof ImportLimitError) return { kind: 'error', code: 'limit', detail: e.message };
        return { kind: 'error', code: looksLikePinDropText(text) ? 'invalid-pindrop' : 'invalid-json' };
      }
      if (isTriangulairExport(json)) {
        try {
          const result = parseTriangulairExport(json, { limits });
          return parsed(result, limits);
        } catch (e) {
          if (e instanceof ImportLimitError) return { kind: 'error', code: 'limit', detail: e.message };
          return { kind: 'error', code: 'too-new', detail: e instanceof Error ? e.message : String(e) };
        }
      }
      if (isGoogleSavedPlaces(json)) return parsed(parseGoogleSavedPlaces(json), limits);
      if (isGoogleLabeledPlaces(json, name)) return parsed(parseGoogleLabeledPlaces(json), limits);
      if (isMapstrGeoJson(json)) return parsed(parseMapstr({ geojson: text }, limits), limits);
      if (isPinDropJson(json)) return parsed(parsePinDrop(json), limits);
      const r = parseGenericGeoJson(json);
      if (r.places.length === 0 && !(json as { type?: string }).type) return { kind: 'error', code: 'unknown-format' };
      enforceImportLimit('records', r.places.length, limits);
      return parsed(r, limits);
    }
    if (head.startsWith('<')) {
      if (!looksLikeKml(head)) return { kind: 'error', code: 'unknown-format', detail: 'xml' };
      return parsed(parseKml(text, {}, limits), limits);
    }
    // Anything else is read as CSV / TSV.
    const table = parseCsv(text, undefined, limits.records);
    enforceImportLimit('records', table.rows.length, limits);
    if (table.headers.length < 2 || table.rows.length === 0) return { kind: 'error', code: table.headers.length < 2 ? 'unknown-format' : 'empty' };
    if (isGoogleSavedCsv(table)) return parsed(parseGoogleSavedCsv(table, name), limits);
    if (isMapstrCsv(table)) return parsed(parseMapstr({ csv: text }, limits), limits);
    const { mapping, unmapped } = guessMapping(table);
    return { kind: 'needsMapping', table, mapping, unmapped, fileName: baseName(name) };
  } catch (e) {
    if (e instanceof ImportLimitError) return { kind: 'error', code: 'limit', detail: e.message };
    if (e instanceof Error && ('code' in e) && (e as { code?: string }).code === 'import-unsupported') return { kind: 'error', code: 'unsupported', detail: e.message };
    return { kind: 'error', code: 'unreadable', detail: e instanceof Error ? e.message : String(e) };
  }
}

function enforceParseResultRecords(result: ParseResult, limits: ImportLimits): void {
  enforceImportLimit('records', result.places.length + result.tags.length + (result.extras?.lists.length ?? 0) + (result.extras?.tagMappings.length ?? 0), limits);
}

function parsed(result: ParseResult, limits: ImportLimits = IMPORT_LIMITS): ReadOutcome {
  enforceParseResultRecords(result, limits);
  return { kind: 'parsed', result };
}

/** Generic CSV once the mapping is confirmed; `fileTag` adds the file name as a tag (optional). */
export function readCsvWithMapping(table: CsvTable, mapping: ColumnMapping, fileTag?: string, limits: ImportLimits = IMPORT_LIMITS): ParseResult {
  enforceImportLimit('records', table.rows.length, limits);
  const result = parseCsvWithMapping(table, mapping, fileTag ? { listTag: fileTag } : {});
  enforceParseResultRecords(result, limits);
  return result;
}
