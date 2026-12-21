// SPDX-License-Identifier: MPL-2.0
/**
 * My places as a spreadsheet, and back (docs/SPEC.md, "Spreadsheet export and re-import").
 *
 * - `sheetRows`: one row per place of mine, columns `SHEET_COLUMNS` (rating, price and status
 *   only in the detailed form). `sheetXlsx` / `sheetCsv` write the file.
 * - `readSheet`: a picked .xlsx or .csv as a table, columns found by their header (any order,
 *   removed or extra columns, a few French aliases).
 * - `diffSheet`: rows matched to my places by `id`; for each, only the fields that changed
 *   (comment, tags, name, favourite, not tested, rating, price, status, position). Rows whose id
 *   is not one of my places can be created as new places.
 * - `applySheet`: applies the chosen rows in one change of my document (never deletes a place),
 *   creating the missing tags under their parent; returns what `undoSheet` needs to put
 *   everything back.
 */
import {
  newLocalPlaceId,
  normalizeText,
  parseOsmPlaceId,
  pickNewTagColor,
  simpleStatusOf,
  statusWith,
  type DataStore,
  type PaletteTag,
  type PlaceRecord,
  type PriceLevel,
  type Rating,
  type Repository,
  type SavePatch,
  type SaveRecord,
  type SaveStatus,
  type TagRecord,
} from '@triangulair/data';

import { strFromU8 } from 'fflate';

import { parseCsv, stripBom, toCsv } from '../csv.ts';
import { ImportUnsupportedError } from '../budgets.ts';
import { isXlsx, readXlsx, writeXlsx, type SheetCell } from './xlsx.ts';

export const SHEET_COLUMNS = [
  'id',
  'name',
  'custom_name',
  'category',
  'tags',
  'comment',
  'favorite',
  'not_tested',
  'rating',
  'price',
  'status',
  'address',
  'latitude',
  'longitude',
  'osm_url',
  'existence',
  'created_at',
  'updated_at',
] as const;
export type SheetColumn = (typeof SHEET_COLUMNS)[number];
/** Columns of the detailed form only. */
export const DETAILED_COLUMNS: readonly SheetColumn[] = ['rating', 'price', 'status'];

/** Between two tags of a cell. */
export const TAG_SEPARATOR = '; ';
/** Between a parent tag and its child in a path. */
export const TAG_PATH_SEPARATOR = ' › ';

/** Header aliases accepted on re-import (folded with `normalizeText`). */
const ALIASES: Record<SheetColumn, readonly string[]> = {
  id: ['id', 'place id', 'identifiant'],
  name: ['name', 'nom'],
  custom_name: ['custom name', 'my name', 'nom personnalise', 'mon nom'],
  category: ['category', 'categorie'],
  tags: ['tags', 'etiquettes', 'tag'],
  comment: ['comment', 'commentaire', 'note text'],
  favorite: ['favorite', 'favourite', 'coup de coeur', 'favori'],
  not_tested: ['not tested', 'not tried', 'pas encore teste', 'a tester', 'to try'],
  rating: ['rating', 'note', 'stars', 'etoiles'],
  price: ['price', 'price level', 'prix', 'niveau de prix'],
  status: ['status', 'statut'],
  address: ['address', 'adresse'],
  latitude: ['latitude', 'lat'],
  longitude: ['longitude', 'lon', 'lng'],
  osm_url: ['osm url', 'osm link', 'openstreetmap', 'lien osm'],
  existence: ['existence', 'existence status'],
  created_at: ['created at', 'created', 'cree le'],
  updated_at: ['updated at', 'updated', 'modifie le'],
};

export interface SheetOptions {
  /** Only these places (of mine); default: all of them. */
  placeIds?: readonly string[];
  /** The detailed form: rating, price and status columns too. */
  detailed?: boolean;
}

/** Full path of a tag, "Parent › Child". */
export function tagPathOf(id: string, byId: ReadonlyMap<string, Pick<TagRecord, 'name' | 'parentId'>>): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  let cur = byId.get(id);
  let curId: string | null = id;
  while (cur && curId && !seen.has(curId)) {
    seen.add(curId);
    parts.unshift(cur.name);
    curId = cur.parentId;
    cur = curId ? byId.get(curId) : undefined;
  }
  return parts.join(TAG_PATH_SEPARATOR);
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function mySaves(repo: Repository, only?: readonly string[]): { save: SaveRecord; place: PlaceRecord }[] {
  const wanted = only ? new Set(only) : null;
  const out: { save: SaveRecord; place: PlaceRecord }[] = [];
  for (const id of repo.ownSaveIds()) {
    const save = repo.getSave(id);
    if (!save || save.deletedAt !== null) continue;
    if (wanted && !wanted.has(save.placeId)) continue;
    const place = repo.getPlace(save.placeId);
    if (place) out.push({ save, place });
  }
  return out.sort((a, b) => a.save.createdAt - b.save.createdAt || (a.place.id < b.place.id ? -1 : 1));
}

export function sheetColumns(detailed: boolean): SheetColumn[] {
  return SHEET_COLUMNS.filter((c) => detailed || !DETAILED_COLUMNS.includes(c));
}

/** The header row and one row per place of mine. */
export function sheetRows(repo: Repository, opts: SheetOptions = {}): { columns: SheetColumn[]; rows: SheetCell[][] } {
  const columns = sheetColumns(!!opts.detailed);
  const tags = new Map(repo.tags().filter((t) => t.deletedAt === null).map((t) => [t.id, t]));
  const rows = mySaves(repo, opts.placeIds).map(({ save, place }) => {
    const simple = simpleStatusOf(save.status);
    const values: Record<SheetColumn, SheetCell> = {
      id: place.id,
      name: place.name,
      custom_name: save.customName ?? '',
      category: place.category ?? '',
      tags: save.tagIds
        .filter((id) => tags.has(id))
        .map((id) => tagPathOf(id, tags))
        .join(TAG_SEPARATOR),
      comment: save.comment,
      favorite: simple.favorite ? 'yes' : '',
      not_tested: simple.notTested ? 'yes' : '',
      rating: save.rating,
      price: save.priceLevel,
      status: save.status ?? '',
      address: place.address ?? '',
      latitude: Math.round(place.lat * 1e7) / 1e7,
      longitude: Math.round(place.lon * 1e7) / 1e7,
      osm_url: place.osmType && place.osmId ? `https://www.openstreetmap.org/${place.osmType}/${place.osmId}` : '',
      existence: place.status,
      created_at: iso(save.createdAt),
      updated_at: iso(save.updatedAt),
    };
    return columns.map((c) => values[c]);
  });
  return { columns, rows };
}

export function sheetXlsx(repo: Repository, opts: SheetOptions = {}): Uint8Array {
  const { columns, rows } = sheetRows(repo, opts);
  return writeXlsx([columns, ...rows], 'Places');
}

export function sheetCsv(repo: Repository, opts: SheetOptions = {}): string {
  const { columns, rows } = sheetRows(repo, opts);
  return toCsv(columns, rows.map((r) => r.map((v) => (v === null ? '' : String(v)))));
}

/** `triangulair-places-2026-12-20.xlsx`. */
export function sheetFileName(ext: 'xlsx' | 'csv', now = new Date()): string {
  return `triangulair-places-${now.toISOString().slice(0, 10)}.${ext}`;
}

// ------------------------------------------------------------------ reading

export interface SheetTable {
  /** Column index of each known column found in the header. */
  columns: Partial<Record<SheetColumn, number>>;
  /** Data rows (the header excluded). */
  rows: string[][];
  /** Header cells not recognized (ignored). */
  extra: string[];
}

/** Finds the known columns in a header row. */
export function mapHeader(header: readonly string[]): { columns: Partial<Record<SheetColumn, number>>; extra: string[] } {
  const columns: Partial<Record<SheetColumn, number>> = {};
  const extra: string[] = [];
  header.forEach((h, i) => {
    const key = normalizeText(h.replace(/_/g, ' '));
    const col = SHEET_COLUMNS.find((c) => ALIASES[c].includes(key));
    if (col && columns[col] === undefined) columns[col] = i;
    else if (h.trim()) extra.push(h);
  });
  return { columns, extra };
}

/** A picked file (.xlsx, or CSV text) as a table. */
export function readSheet(bytes: Uint8Array): SheetTable {
  let grid: string[][];
  if (isXlsx(bytes)) grid = readXlsx(bytes);
  else {
    const t = parseCsv(stripBom(strFromU8(bytes)));
    grid = [t.headers, ...t.rows];
  }
  const headerIndex = grid.findIndex((r) => r.some((c) => c.trim() !== ''));
  if (headerIndex < 0) throw new ImportUnsupportedError('The spreadsheet is empty. Nothing was imported.');
  const { columns, extra } = mapHeader(grid[headerIndex]!);
  if (columns.id === undefined && columns.name === undefined) throw new ImportUnsupportedError('No "id" or "name" column was found. Nothing was imported.');
  const rows = grid.slice(headerIndex + 1).filter((r) => r.some((c) => c.trim() !== ''));
  return { columns, rows, extra };
}

// ------------------------------------------------------------------ diff

export type SheetField = 'name' | 'comment' | 'tags' | 'favorite' | 'notTested' | 'status' | 'rating' | 'price' | 'position';

export interface SheetChange {
  field: SheetField;
  /** As shown in the preview. */
  before: string;
  after: string;
}

/** The tag cell resolved: existing tag ids, and paths still to create (in order). */
interface TagTarget {
  /** In the cell's order; a path still to create is `new:<path>`. */
  ids: string[];
}

export interface SheetUpdate {
  /** 1-based row number in the file (the header is row 1 when it is the first line). */
  row: number;
  placeId: string;
  name: string;
  changes: SheetChange[];
  /** What to write (internal). */
  patch: SavePatch;
  tags?: TagTarget;
}

export interface SheetNewRow {
  row: number;
  name: string;
  /** An OpenStreetMap id from the `id` cell, when it is one. */
  osm: { type: 'node' | 'way' | 'relation'; id: number } | null;
  lat: number;
  lon: number;
  category: string | null;
  comment: string;
  status: SaveStatus | null;
  rating: Rating | null;
  priceLevel: PriceLevel | null;
  customName: string | null;
  tags?: TagTarget;
}

export interface SheetDiff {
  updates: SheetUpdate[];
  /** Rows without an id of mine, with a name and a position: can be created. */
  newRows: SheetNewRow[];
  /** Rows of my places with nothing to change. */
  unchanged: number;
  /** Rows neither matched nor creatable (no name or no position), by row number. */
  skipped: number[];
  /** Tag paths the chosen rows would create. */
  newTagPaths: string[];
}

const YES = new Set(['yes', 'y', 'true', '1', 'x', 'oui', 'o', 'vrai', '✓', '✔', '♥', '❤', '❤️']);

export function parseBool(cell: string): boolean {
  return YES.has(cell.trim().toLowerCase());
}

function parseRating(cell: string): Rating | null | undefined {
  const s = cell.trim();
  if (!s) return null;
  const stars = [...s].filter((c) => c === '★').length;
  const n = stars || Number(s.replace(',', '.'));
  if (!Number.isFinite(n)) return undefined;
  const r = Math.round(n);
  return r >= 1 && r <= 5 ? (r as Rating) : undefined;
}

function parsePrice(cell: string): PriceLevel | null | undefined {
  const s = cell.trim();
  if (!s) return null;
  const symbols = [...s].filter((c) => '€$£¥'.includes(c)).length;
  const n = symbols || Number(s);
  if (!Number.isInteger(n)) return undefined;
  return n >= 1 && n <= 4 ? (n as PriceLevel) : undefined;
}

function parseStatusCell(cell: string): SaveStatus | null | undefined {
  const s = normalizeText(cell).replace(/ /g, '_');
  if (!s) return null;
  if (s === 'to_try' || s === 'not_tested' || s === 'not_tried' || s === 'a_tester' || s === 'pas_encore_teste') return 'to_try';
  if (s === 'tried' || s === 'tested' || s === 'teste') return 'tried';
  if (s === 'favorite' || s === 'favourite' || s === 'coup_de_coeur') return 'favorite';
  return undefined;
}

function parseCoord(cell: string | undefined, max: number): number | null {
  if (cell === undefined || !cell.trim()) return null;
  const n = Number(cell.trim().replace(',', '.'));
  return Number.isFinite(n) && Math.abs(n) <= max ? n : null;
}

function normComment(s: string): string {
  return s.replace(/\r\n?/g, '\n');
}

function tagKey(path: string): string {
  return path
    .split(/\s*[›>]\s*/)
    .map((p) => normalizeText(p))
    .filter(Boolean)
    .join('>');
}

/** Splits a tag cell into paths ("Restaurant › Thaï; Bar"). */
export function splitTagCell(cell: string): string[][] {
  return cell
    .split(/[;\n]/)
    .map((p) =>
      p
        .split(/\s*[›>]\s*/)
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .filter((p) => p.length > 0);
}

/**
 * Resolves tag paths against my tags: the full path first, then (for a single label) the one tag
 * of that name; otherwise the missing part of the path is to be created under the deepest
 * existing parent. Returns ids, `new:<path>` for those to create. A tag answers to its name and to
 * any of its labels per language (`TagRecord.labels`), at every level of the path ("Ice cream" finds
 * my "Glaces" labelled so).
 */
export function resolveTagPaths(
  paths: readonly (readonly string[])[],
  tags: readonly (Pick<TagRecord, 'id' | 'name' | 'parentId'> & { labels?: Readonly<Record<string, string>> })[],
): string[] {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const byPath = new Map<string, string>();
  const byLabel = new Map<string, string[]>();
  const namesOf = (t: (typeof tags)[number]) => [...new Set([t.name, ...Object.values(t.labels ?? {})].map((x) => normalizeText(x)).filter(Boolean))];
  /** Every path key of a tag (each level by any of its names), bounded. */
  const keysOf = (id: string): string[] => {
    let keys: string[] = [''];
    const seen = new Set<string>();
    const chain: (typeof tags)[number][] = [];
    for (let cur = byId.get(id); cur && !seen.has(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
      seen.add(cur.id);
      chain.unshift(cur);
    }
    for (const t of chain) keys = keys.flatMap((k) => namesOf(t).map((n) => (k ? `${k}>${n}` : n))).slice(0, 64);
    return keys;
  };
  // The stored path first, so a label never takes over another tag's own name.
  for (const t of tags) byPath.set(tagKey(tagPathOf(t.id, byId)), t.id);
  for (const t of tags) {
    for (const k of keysOf(t.id)) if (!byPath.has(k)) byPath.set(k, t.id);
    for (const l of namesOf(t)) if (!byLabel.get(l)?.includes(t.id)) byLabel.set(l, [...(byLabel.get(l) ?? []), t.id]);
  }
  const out: string[] = [];
  for (const path of paths) {
    const key = tagKey(path.join('>'));
    let id = byPath.get(key);
    if (!id && path.length === 1) {
      const same = byLabel.get(normalizeText(path[0]!));
      if (same?.length === 1) id = same[0];
    }
    const value = id ?? `new:${path.join(TAG_PATH_SEPARATOR)}`;
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

function sameTags(current: readonly string[], next: readonly string[]): boolean {
  if (current.length !== next.length) return false;
  if (current[0] !== next[0]) return false; // the main tag
  const set = new Set(current);
  return next.every((id) => set.has(id));
}

function statusLabel(s: SaveStatus | null): string {
  return s ?? '';
}

/** Compares the table with my places. */
export function diffSheet(repo: Repository, table: SheetTable): SheetDiff {
  const col = table.columns;
  const cell = (row: string[], c: SheetColumn): string | undefined => (col[c] === undefined ? undefined : (row[col[c]!] ?? ''));
  const tags = repo.tags().filter((t) => t.deletedAt === null);
  const tagsById = new Map(tags.map((t) => [t.id, t]));
  const pathOf = (id: string) => (id.startsWith('new:') ? id.slice(4) : tagPathOf(id, tagsById));
  const updates: SheetUpdate[] = [];
  const newRows: SheetNewRow[] = [];
  const skipped: number[] = [];
  const newTagPaths = new Set<string>();
  let unchanged = 0;
  const seen = new Set<string>();

  table.rows.forEach((row, i) => {
    const rowNo = i + 2;
    const id = cell(row, 'id')?.trim() ?? '';
    const save = id ? repo.getMySaveForPlace(id) : null;
    const place = save && save.deletedAt === null ? repo.getPlace(id) : null;
    const tagCell = cell(row, 'tags');
    const tagTarget = tagCell === undefined ? undefined : { ids: resolveTagPaths(splitTagCell(tagCell), tags) };

    if (!save || save.deletedAt !== null || !place || seen.has(id)) {
      // Not one of my places: a new one, when it has a name and a position.
      const name = (cell(row, 'custom_name')?.trim() || cell(row, 'name')?.trim()) ?? '';
      const lat = parseCoord(cell(row, 'latitude'), 90);
      const lon = parseCoord(cell(row, 'longitude'), 180);
      if (!name || lat === null || lon === null || seen.has(id)) {
        skipped.push(rowNo);
        return;
      }
      const osmRef = id ? parseOsmPlaceId(id) : null;
      const fav = cell(row, 'favorite');
      const nt = cell(row, 'not_tested');
      const st = cell(row, 'status');
      let status: SaveStatus | null = st !== undefined ? (parseStatusCell(st) ?? null) : null;
      status = statusWith(status, { ...(fav !== undefined && parseBool(fav) && { favorite: true }), ...(nt !== undefined && parseBool(nt) && { notTested: true }) });
      newRows.push({
        row: rowNo,
        name: cell(row, 'name')?.trim() || name,
        osm: osmRef ? { type: osmRef.osmType, id: osmRef.osmId } : null,
        lat,
        lon,
        category: cell(row, 'category')?.trim() || null,
        comment: normComment(cell(row, 'comment') ?? ''),
        status,
        rating: parseRating(cell(row, 'rating') ?? '') ?? null,
        priceLevel: parsePrice(cell(row, 'price') ?? '') ?? null,
        customName: cell(row, 'custom_name')?.trim() || null,
        ...(tagTarget && { tags: tagTarget }),
      });
      return;
    }
    seen.add(id);

    const changes: SheetChange[] = [];
    const patch: SavePatch = {};
    const shown = save.customName ?? place.name;

    // Name: "custom name" when filled, else "name".
    const nameCell = cell(row, 'name');
    const customCell = cell(row, 'custom_name');
    if (nameCell !== undefined || customCell !== undefined) {
      const wanted = customCell?.trim() || nameCell?.trim() || '';
      // Without a "custom name" column, an unchanged OpenStreetMap name keeps my own name.
      const keepMine = customCell === undefined && !!place.osmType && wanted === place.name;
      if (wanted && wanted !== shown && !keepMine) {
        if (place.osmType) patch.customName = wanted === place.name ? null : wanted;
        else patch.name = wanted;
        changes.push({ field: 'name', before: shown, after: wanted });
      }
    }

    const comment = cell(row, 'comment');
    if (comment !== undefined && normComment(comment) !== normComment(save.comment)) {
      patch.comment = normComment(comment);
      if (!patch.comment.trim()) patch.commentLang = null;
      changes.push({ field: 'comment', before: save.comment, after: patch.comment });
    }

    let tagUpdate: TagTarget | undefined;
    if (tagTarget) {
      const current = save.tagIds.filter((t) => tagsById.has(t));
      if (!sameTags(current, tagTarget.ids)) {
        tagUpdate = tagTarget;
        for (const t of tagTarget.ids) if (t.startsWith('new:')) newTagPaths.add(t.slice(4));
        changes.push({ field: 'tags', before: current.map(pathOf).join(TAG_SEPARATOR), after: tagTarget.ids.map(pathOf).join(TAG_SEPARATOR) });
      }
    }

    // Status: the "status" column when it changed, else the two toggles.
    let status: SaveStatus | null = save.status;
    const stCell = cell(row, 'status');
    const parsedStatus = stCell !== undefined ? parseStatusCell(stCell) : undefined;
    if (parsedStatus !== undefined && parsedStatus !== save.status) status = parsedStatus;
    else {
      const cur = simpleStatusOf(save.status);
      const fav = cell(row, 'favorite');
      const nt = cell(row, 'not_tested');
      const next: { favorite?: boolean; notTested?: boolean } = {};
      if (fav !== undefined && parseBool(fav) !== cur.favorite) next.favorite = parseBool(fav);
      if (nt !== undefined && parseBool(nt) !== cur.notTested) next.notTested = parseBool(nt);
      status = statusWith(save.status, next);
    }
    if (status !== save.status) {
      patch.status = status;
      const before = simpleStatusOf(save.status);
      const after = simpleStatusOf(status);
      if (before.favorite !== after.favorite) changes.push({ field: 'favorite', before: before.favorite ? 'yes' : '', after: after.favorite ? 'yes' : '' });
      if (before.notTested !== after.notTested) changes.push({ field: 'notTested', before: before.notTested ? 'yes' : '', after: after.notTested ? 'yes' : '' });
      if (before.favorite === after.favorite && before.notTested === after.notTested) changes.push({ field: 'status', before: statusLabel(save.status), after: statusLabel(status) });
    }

    const rating = cell(row, 'rating');
    const r = rating !== undefined ? parseRating(rating) : undefined;
    if (r !== undefined && r !== save.rating) {
      patch.rating = r;
      changes.push({ field: 'rating', before: save.rating ? String(save.rating) : '', after: r ? String(r) : '' });
    }
    const price = cell(row, 'price');
    const p = price !== undefined ? parsePrice(price) : undefined;
    if (p !== undefined && p !== save.priceLevel) {
      patch.priceLevel = p;
      changes.push({ field: 'price', before: save.priceLevel ? String(save.priceLevel) : '', after: p ? String(p) : '' });
    }

    // Position: only my own points (an OpenStreetMap place keeps its OpenStreetMap position).
    if (!place.osmType && place.kind === 'place' && place.geometry.type === 'Point') {
      const lat = parseCoord(cell(row, 'latitude'), 90);
      const lon = parseCoord(cell(row, 'longitude'), 180);
      if (lat !== null && lon !== null && (Math.abs(lat - place.lat) > 1e-6 || Math.abs(lon - place.lon) > 1e-6)) {
        patch.geometry = { type: 'Point', coordinates: [lon, lat] };
        changes.push({ field: 'position', before: `${place.lat}, ${place.lon}`, after: `${lat}, ${lon}` });
      }
    }

    if (changes.length === 0) unchanged++;
    else updates.push({ row: rowNo, placeId: id, name: shown, changes, patch, ...(tagUpdate && { tags: tagUpdate }) });
  });
  for (const n of newRows) for (const t of n.tags?.ids ?? []) if (t.startsWith('new:')) newTagPaths.add(t.slice(4));
  return { updates, newRows, unchanged, skipped, newTagPaths: [...newTagPaths] };
}

// ------------------------------------------------------------------ apply and undo

export interface SheetUndo {
  at: number;
  /** My places changed: what they were before. */
  saves: { placeId: string; patch: SavePatch; tagIds?: string[]; mainTagId?: string | null }[];
  /** Places created by the import. */
  created: string[];
  /** Tags created by the import. */
  tags: string[];
}

export interface ApplySheetOptions {
  /** Place ids of the updates to apply (default: all). */
  placeIds?: ReadonlySet<string>;
  /** Row numbers of the new rows to create (default: none). */
  newRows?: ReadonlySet<number>;
  now?: number;
  newId?: () => string;
}

/** The before-values of the fields a patch touches. */
function beforeOf(save: SaveRecord, place: PlaceRecord, patch: SavePatch): SavePatch {
  const b: SavePatch = {};
  if ('comment' in patch) {
    b.comment = save.comment;
    b.commentLang = save.commentLang ?? null;
  }
  if ('status' in patch) b.status = save.status;
  if ('rating' in patch) b.rating = save.rating;
  if ('priceLevel' in patch) b.priceLevel = save.priceLevel;
  if ('customName' in patch) b.customName = save.customName ?? null;
  if ('name' in patch) b.name = place.name;
  if ('geometry' in patch) b.geometry = place.geometry;
  return b;
}

/**
 * Applies the chosen updates (and creates the chosen new rows) in one change of my document.
 * Never deletes a place. Missing tags are created under their parent path (created too when
 * missing).
 */
export function applySheet(store: DataStore, diff: SheetDiff, opts: ApplySheetOptions = {}): SheetUndo {
  const repo = store.repo;
  const updates = diff.updates.filter((u) => !opts.placeIds || opts.placeIds.has(u.placeId));
  const newRows = diff.newRows.filter((n) => opts.newRows?.has(n.row));
  const undo: SheetUndo = { at: opts.now ?? Date.now(), saves: [], created: [], tags: [] };
  const existing = repo.tags().filter((t) => t.deletedAt === null);
  const byId = new Map(existing.map((t) => [t.id, t]));
  const byPath = new Map(existing.map((t) => [tagKey(tagPathOf(t.id, byId)), t.id]));
  const palette: PaletteTag[] = existing.map((t) => ({ id: t.id, color: t.color, parentId: t.parentId, name: t.name, icon: t.icon, osmCategories: t.osmCategories }));

  store.change((tx) => {
    const ensurePath = (path: string): string => {
      const parts = path.split(TAG_PATH_SEPARATOR).map((p) => p.trim()).filter(Boolean);
      let parentId: string | null = null;
      for (let i = 0; i < parts.length; i++) {
        const key = tagKey(parts.slice(0, i + 1).join('>'));
        let id = byPath.get(key);
        if (!id) {
          const name = parts[i]!;
          const color = pickNewTagColor(palette, { parentId, name });
          id = tx.createTag({ name, parentId, color });
          palette.push({ id, color, parentId, name });
          byPath.set(key, id);
          undo.tags.push(id);
        }
        parentId = id;
      }
      return parentId!;
    };
    const resolve = (t: TagTarget) => t.ids.map((id) => (id.startsWith('new:') ? ensurePath(id.slice(4)) : id));

    for (const u of updates) {
      const save = repo.getMySaveForPlace(u.placeId);
      const place = repo.getPlace(u.placeId);
      if (!save || !place || save.deletedAt !== null) continue;
      const entry: SheetUndo['saves'][number] = { placeId: u.placeId, patch: beforeOf(save, place, u.patch) };
      if (u.tags) {
        entry.tagIds = [...save.tagIds];
        entry.mainTagId = save.mainTagId;
        const ids = resolve(u.tags);
        tx.setSaveTags(u.placeId, ids, ids[0] ?? null);
      }
      if (Object.keys(u.patch).length) tx.updateSave(u.placeId, u.patch);
      undo.saves.push(entry);
    }
    for (const n of newRows) {
      const ids = n.tags ? resolve(n.tags) : [];
      const placeId = tx.putSave({
        place: n.osm
          ? { osm: n.osm, name: n.name, category: n.category, geometry: { type: 'Point', coordinates: [n.lon, n.lat] } }
          : { id: newLocalPlaceId(opts.newId), name: n.name, category: n.category, geometry: { type: 'Point', coordinates: [n.lon, n.lat] } },
        comment: n.comment,
        status: n.status,
        rating: n.rating,
        priceLevel: n.priceLevel,
        ...(n.osm && n.customName && n.customName !== n.name && { customName: n.customName }),
        tagIds: ids,
        mainTagId: ids[0] ?? null,
      });
      undo.created.push(placeId);
    }
  }, 'sheet import');
  return undo;
}

/** Puts back what `applySheet` changed: fields and tags as they were, created places and tags to the trash. */
export function undoSheet(store: DataStore, undo: SheetUndo): void {
  store.change((tx) => {
    for (const s of undo.saves) {
      if (s.tagIds) tx.setSaveTags(s.placeId, s.tagIds, s.mainTagId ?? s.tagIds[0] ?? null);
      if (Object.keys(s.patch).length) tx.updateSave(s.placeId, s.patch);
    }
    for (const id of undo.created) tx.deleteSave(id);
    for (const id of undo.tags) tx.deleteTag(id);
  }, 'sheet import undo');
}
