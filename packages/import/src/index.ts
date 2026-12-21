// SPDX-License-Identifier: MPL-2.0
/**
 * @triangulair/import — bring places in from Google Takeout, KML/KMZ,
 * GeoJSON, CSV, Mapstr and Pin Drop, match them to
 * OpenStreetMap, preview, write them in batches; and the full GeoJSON export.
 */
export * from './model.ts';
export { parseCsv, parseCsvRows, sniffDelimiter, stripBom, toCsv, csvField, type CsvTable } from './csv.ts';
export { parseXml, type XmlElement } from './xml.ts';
export { parseGoogleMapsUrl, isGoogleMapsUrl, cidFromFid, parseLatLonText, type GoogleUrlInfo } from './google.ts';
export { parseDate, parseStatus, normalizeColor, splitTags, stripHtml } from './util.ts';
export {
  parseGoogleSavedPlaces,
  parseGoogleLabeledPlaces,
  parseGenericGeoJson,
  isGoogleSavedPlaces,
  isGoogleLabeledPlaces,
} from './formats/geojson.ts';
export {
  guessMapping,
  mappingProblems,
  parseCsvWithMapping,
  parseGoogleSavedCsv,
  isGoogleSavedCsv,
  statusFromListName,
  CSV_FIELDS,
  type ColumnMapping,
  type CsvField,
} from './formats/csv.ts';
export { parseKml, parseKmz, kmlFromKmz, isZip } from './formats/kml.ts';
export {
  parseMapstr,
  parseMapstrZip,
  parseMapstrCsv,
  parseMapstrGeoJson,
  parseMapstrDate,
  splitMapstrTags,
  joinMapstrRows,
  mapstrIconCategory,
  isMapstrCsv,
  isMapstrGeoJson,
  isMapstrZip,
  InvalidGeoJsonError,
  MAPSTR_CSV_HEADER,
  MAPSTR_ICON_CATEGORIES,
  type MapstrFiles,
} from './formats/mapstr.ts';
export { parsePinDrop, parsePinDropDate, pinDropIconCategory, isPinDropJson, looksLikePinDropText, PINDROP_ICON_CATEGORIES } from './formats/pindrop.ts';
export {
  buildExport,
  exportGeoJson,
  exportFileName,
  parseTriangulairExport,
  parseTriangulairArchive,
  isTriangulairExport,
  isTriangulairArchive,
  exportArchive,
  ARCHIVE_DOCUMENT,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  EXPORT_MINOR,
  type ExportDocument,
  type ExportOptions,
  type ExportProperties,
  type ExportMeta,
  type ExportPhoto,
  type ExportFile,
  type ArchiveOptions,
} from './formats/triangulair.ts';
export { readImportFile, readCsvWithMapping, type ReadOutcome } from './detect.ts';
export * from './match.ts';
export * from './names.ts';
export * from './plan.ts';
export * from './apply.ts';
export { suggestTag, tagKey, tagRole, editDistance, TAG_SYNONYMS, TAG_ROLE_NAMES, type TagSuggestion, type TagMatchReason, type MatchableTag, type TagRole } from './tagMatch.ts';
export { IMPORT_LIMITS, ImportLimitError, ImportUnsupportedError } from './budgets.ts';
export { writeXlsx, readXlsx, isXlsx, columnName, columnIndex, XLSX_MIME, type SheetCell } from './sheet/xlsx.ts';
export {
  SHEET_COLUMNS,
  SHEET_APP_LANGS,
  DETAILED_COLUMNS,
  translationColumn,
  TAG_SEPARATOR,
  TAG_PATH_SEPARATOR,
  sheetColumns,
  sheetRows,
  sheetXlsx,
  sheetCsv,
  sheetFileName,
  readSheet,
  mapHeader,
  diffSheet,
  applySheet,
  undoSheet,
  resolveTagPaths,
  splitTagCell,
  tagPathOf,
  parseBool,
  type SheetColumn,
  type SheetOptions,
  type SheetTable,
  type SheetWarning,
  type SheetField,
  type SheetChange,
  type SheetUpdate,
  type SheetNewRow,
  type SheetDiff,
  type SheetUndo,
  type ApplySheetOptions,
} from './sheet/sheet.ts';
