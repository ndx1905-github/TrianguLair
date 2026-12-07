// SPDX-License-Identifier: MPL-2.0
/**
 * TrianguLair's own export (T-115): one GeoJSON FeatureCollection, openable
 * as is in uMap, QGIS, Organic Maps or geojson.io, that also carries
 * everything needed for a lossless re-import in a foreign member
 * (RFC 7946 §6.1) `triangulair`: tags (tree, colors, icons, OSM categories),
 * lists (filters, manual items, visibility, link key), tag mappings.
 *
 * Each feature is one of my saves (places and zones, trash included):
 * `id` is the place id (`osm:node/1`, `local:…`), the geometry is the saved
 * snapshot's, and the properties hold name, category, OSM reference, tags
 * (names for other tools, ids for re-import), comment and its visibility,
 * status, price, my rating, sharing, dates and my photos' metadata (place,
 * author, date).
 *
 * With photos, the export is a ZIP archive (`exportArchive`): this GeoJSON as
 * `triangulair.geojson`, and each of my photos decrypted, full image and
 * thumbnail, under `photos/` (their metadata names the files). Friends'
 * photos are never exported. Without photos it stays a plain GeoJSON file.
 *
 * Versions follow the spec's "Format versions": `version` is the major
 * (a reader refuses a higher one), `minor` marks compatible additions
 * (unknown fields are then ignored).
 */
import {
  cleanCommentTr,
  cleanCustomName,
  normalizeLangTag,
  parseOsmPlaceId,
  photoPosition,
  type CommentVisibility,
  type DataStore,
  type ListFilter,
  type PlaceGeometry,
  type PriceLevel,
  type Rating,
  type Repository,
  type SaveStatus,
  type Sharing,
  type ZoneEdge,
} from '@triangulair/data';
import { strFromU8, strToU8, zipSync, type Zippable } from 'fflate';
import type { Feature, FeatureCollection } from 'geojson';
import { BoundedZip, enforceImportLimit, inspectZip, IMPORT_LIMITS, validateJsonText, type ImportLimits } from '../budgets.ts';

import type { ExportedList, ImportedPhoto, ImportedPlace, ParseResult, ParseWarning, SourceTag } from '../model.ts';
import { locate } from './geojson.ts';

export const EXPORT_FORMAT = 'triangulair-export';
export const EXPORT_VERSION = 1;
/**
 * 1: photos carry their thumbnail, format, date and author, and the archive holds their images.
 * 2: `rating` (my rating, 1 to 5 stars, or null). An earlier version reads such a file without it.
 * 3: `comment_lang` and `comment_tr` (the comment's language and my versions of it in other
 *    languages), present only when set. An earlier version reads such a file without them.
 * 4: `custom_name` (my name for an OSM place) with `osm_name`, present only when set; `name` is
 *    then my name, so other tools show it. An earlier version reads such a file with my name.
 * 5: a photo's `lat`, `lon` and `taken_at` (where and when it was taken, kept only when that is at
 *    the place), present only when set. An earlier version reads such a file without them.
 * 6: a photo's `private: true` ("Only me": kept for my own devices, never shared with friends),
 *    present only when set. An earlier version reads such a file without it (the photo is then
 *    shared with the place, as every photo was before).
 */
export const EXPORT_MINOR = 6;
/** Name of the GeoJSON document inside the archive. */
export const ARCHIVE_DOCUMENT = 'triangulair.geojson';
const IMAGE_PATH = /^photos\/[A-Za-z0-9_-]{1,64}\.(webp|avif|jpg)$/;
const EXT: Record<string, string> = { 'image/webp': 'webp', 'image/avif': 'avif', 'image/jpeg': 'jpg' };

/** One of my photos in the export. */
export interface ExportPhoto {
  id: string;
  /** Content hash of the full image (`b2b256:…`). */
  file: string;
  /** Content hash of the thumbnail. */
  thumb: string | null;
  mime: string | null;
  blurhash: string | null;
  width: number | null;
  height: number | null;
  /** When it was added. */
  created_at: string;
  /** Owner id of its author (the exporting account). */
  author: string;
  /** Where it was taken (minor 5; only when that is at the place). */
  lat?: number;
  lon?: number;
  /** When it was taken (minor 5; only with `lat` and `lon`). */
  taken_at?: string;
  /** "Only me" (minor 6; only when true). */
  private?: true;
  /** Path of the full image in the archive (absent from a plain GeoJSON export). */
  image?: string;
  /** Path of the thumbnail in the archive. */
  thumb_image?: string;
}

export interface ExportTag {
  id: string;
  name: string;
  parent_id: string | null;
  color: string | null;
  icon: string | null;
  osm_categories: string[];
  deleted_at: string | null;
}

export interface ExportMeta {
  format: typeof EXPORT_FORMAT;
  version: number;
  minor?: number;
  exported_at: string;
  app?: string;
  owner: string;
  tags: ExportTag[];
  lists: {
    id: string;
    name: string;
    description: string;
    visibility: 'link' | 'public';
    link_key: string | null;
    kind: 'filter' | 'manual';
    filter: ListFilter;
    items: string[];
    created_at: string;
    deleted_at: string | null;
  }[];
  tag_mappings: { person_id: string; their_tag: string; my_tag_id: string }[];
}

export interface ExportProperties {
  name: string;
  /** OSM reference "node/123" (null for a manual point or a drawn zone). */
  osm: string | null;
  osm_url?: string;
  category: string | null;
  kind: 'place' | 'zone';
  edge?: ZoneEdge;
  /** Tag names, main first (for other tools). */
  tags: string[];
  tag_ids: string[];
  main_tag_id: string | null;
  comment: string;
  comment_visibility: CommentVisibility;
  status: SaveStatus | null;
  price_level: PriceLevel | null;
  /** My rating, 1 to 5 stars (minor 2). */
  rating: Rating | null;
  /** The comment's language, BCP-47 (minor 3, only when known). */
  comment_lang?: string;
  /** My versions of the comment in other languages (minor 3, only when there are some). */
  comment_tr?: Record<string, string>;
  /** My name for the place (minor 4, only when set; `name` is then this name). */
  custom_name?: string;
  /** The OpenStreetMap name of a place I renamed (minor 4, with `custom_name`). */
  osm_name?: string;
  sharing: Sharing;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  address?: string;
  website?: string;
  media?: ExportPhoto[];
}

export type ExportDocument = FeatureCollection<PlaceGeometry, ExportProperties> & { triangulair: ExportMeta };

const iso = (ms: number) => new Date(ms).toISOString();
const isoOrNull = (ms: number | null) => (ms === null ? null : iso(ms));

export interface ExportOptions {
  now?: () => number;
  /** "TrianguLair 0.1.0". */
  app?: string;
}

/** Everything I own, as a GeoJSON document (pure read of the repository). */
export function buildExport(source: DataStore | Repository, opts: ExportOptions = {}): ExportDocument {
  const repo: Repository = 'repo' in source ? source.repo : source;
  const tags = repo.tags();
  const tagName = new Map(tags.map((t) => [t.id, t.name]));
  const features: Feature<PlaceGeometry, ExportProperties>[] = [];
  const saves = repo
    .ownSaveIds()
    .map((id) => repo.getSave(id))
    .filter((s) => s !== null)
    .sort((a, b) => a.createdAt - b.createdAt || (a.placeId < b.placeId ? -1 : 1));
  let meId = '';
  for (const s of saves) {
    meId = s.ownerId;
    const place = repo.getPlace(s.placeId);
    if (!place) continue;
    const media = repo.getMedia(s.id);
    const props: ExportProperties = {
      name: s.customName ?? place.name,
      osm: place.osmType && place.osmId ? `${place.osmType}/${place.osmId}` : null,
      ...(place.osmType && place.osmId && { osm_url: `https://www.openstreetmap.org/${place.osmType}/${place.osmId}` }),
      category: place.category,
      kind: place.kind,
      ...(place.kind === 'zone' && { edge: place.edge }),
      tags: s.tagIds.map((id) => tagName.get(id)).filter((n): n is string => !!n),
      tag_ids: s.tagIds,
      main_tag_id: s.mainTagId,
      comment: s.comment,
      comment_visibility: s.commentVisibility,
      status: s.status,
      price_level: s.priceLevel,
      rating: s.rating,
      ...(s.commentLang && { comment_lang: s.commentLang }),
      ...(s.commentTr && Object.keys(s.commentTr).length > 0 && { comment_tr: { ...s.commentTr } }),
      ...(s.customName && { custom_name: s.customName, osm_name: place.name }),
      sharing: s.sharing,
      created_at: iso(s.createdAt),
      updated_at: iso(s.updatedAt),
      deleted_at: isoOrNull(s.deletedAt),
      ...(place.address && { address: place.address }),
      ...(place.website && { website: place.website }),
      ...(media.length > 0 && {
        media: media.map((m) => ({
          id: m.id,
          file: m.file,
          thumb: m.thumb ?? null,
          mime: m.mime ?? null,
          blurhash: m.blurhash,
          width: m.width,
          height: m.height,
          created_at: iso(m.createdAt),
          author: s.ownerId,
          ...(typeof m.lat === 'number' && typeof m.lon === 'number' && { lat: m.lat, lon: m.lon, ...(m.takenAt != null && { taken_at: iso(m.takenAt) }) }),
          ...(m.private === true && { private: true as const }),
        })),
      }),
    };
    features.push({ type: 'Feature', id: place.id, geometry: place.geometry, properties: props });
  }
  const meta: ExportMeta = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    minor: EXPORT_MINOR,
    exported_at: iso((opts.now ?? Date.now)()),
    ...(opts.app && { app: opts.app }),
    owner: meId || (tags[0]?.ownerId ?? ''),
    tags: tags.map((t) => ({
      id: t.id,
      name: t.name,
      parent_id: t.parentId,
      color: t.color,
      icon: t.icon,
      osm_categories: t.osmCategories,
      deleted_at: isoOrNull(t.deletedAt),
    })),
    lists: repo.lists({ includeDeleted: true }).map((l) => ({
      id: l.id,
      name: l.name,
      description: l.description,
      visibility: l.visibility,
      link_key: l.linkKey,
      kind: l.kind,
      filter: l.filter,
      items: l.manualItems,
      created_at: iso(l.createdAt),
      deleted_at: isoOrNull(l.deletedAt),
    })),
    tag_mappings: repo.tagMappings().map((m) => ({ person_id: m.personId, their_tag: m.theirTag, my_tag_id: m.myTagId })),
  };
  return { type: 'FeatureCollection', triangulair: meta, features };
}

export function exportGeoJson(source: DataStore | Repository, opts: ExportOptions = {}): string {
  return JSON.stringify(buildExport(source, opts), null, 1);
}

/** File name for an export: "triangulair-2026-11-02.geojson" (".zip" for the archive with photos). */
export function exportFileName(now: number = Date.now(), kind: 'geojson' | 'zip' = 'geojson'): string {
  return `triangulair-${new Date(now).toISOString().slice(0, 10)}.${kind}`;
}

export interface ArchiveOptions extends ExportOptions {
  /** The images of one of my photos, decrypted (null: not on this device and not fetchable). */
  image(mediaId: string, which: 'full' | 'thumb'): Promise<{ bytes: Uint8Array; mime: string | null } | null>;
}

export interface ExportFile {
  name: string;
  bytes: Uint8Array;
  mime: 'application/zip' | 'application/geo+json';
  /** Photos whose images are in the file. */
  photos: number;
  /** Photos whose images could not be had (their metadata is still there). */
  missing: number;
}

/**
 * The full export with my photos: a ZIP archive holding the GeoJSON document (`triangulair.geojson`)
 * and, for each of my photos, its full image and thumbnail (`photos/0001.webp`, `photos/0001-thumb.webp`),
 * named by the photo's `image` / `thumb_image`. Images are stored as they are (already compressed).
 * Without any photo image it is the plain GeoJSON export.
 */
export async function exportArchive(source: DataStore | Repository, opts: ArchiveOptions): Promise<ExportFile> {
  const now = (opts.now ?? Date.now)();
  const doc = buildExport(source, { ...opts, now: () => now });
  const files: Zippable = {};
  let photos = 0;
  let missing = 0;
  for (const f of doc.features) {
    for (const m of f.properties.media ?? []) {
      type Img = Awaited<ReturnType<ArchiveOptions['image']>>;
      let full: Img = null;
      let thumb: Img = null;
      try {
        full = await opts.image(m.id, 'full');
        thumb = full ? await opts.image(m.id, 'thumb') : null;
      } catch {
        full = null;
      }
      const ext = EXT[m.mime ?? full?.mime ?? ''];
      if (!full || !thumb || !ext) {
        missing++;
        continue;
      }
      photos++;
      const base = `photos/${String(photos).padStart(4, '0')}`;
      m.image = `${base}.${ext}`;
      m.thumb_image = `${base}-thumb.${ext}`;
      files[m.image] = [full.bytes, { level: 0 }];
      files[m.thumb_image] = [thumb.bytes, { level: 0 }];
    }
  }
  const json = JSON.stringify(doc, null, 1);
  if (photos === 0) return { name: exportFileName(now), bytes: strToU8(json), mime: 'application/geo+json', photos, missing };
  files[ARCHIVE_DOCUMENT] = [strToU8(json), { level: 6 }];
  const mtime = new Date(Math.max(now, Date.UTC(1980, 0, 2)));
  return { name: exportFileName(now, 'zip'), bytes: zipSync(files, { mtime }), mime: 'application/zip', photos, missing };
}

// ------------------------------------------------------------------ reading it back

export function isTriangulairExport(json: unknown): boolean {
  const m = (json as { triangulair?: { format?: unknown } } | null)?.triangulair;
  return !!m && m.format === EXPORT_FORMAT;
}

const ms = (v: unknown): number | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : undefined;
};

const STATUSES: readonly SaveStatus[] = ['to_try', 'tried', 'favorite'];
const VIS: readonly CommentVisibility[] = ['private', 'friends', 'public'];

/** A ZIP archive holding a TrianguLair export document (else, a KMZ or another zip). */
export function isTriangulairArchive(bytes: Uint8Array): boolean {
  try {
    return inspectZip(bytes).some((f) => f.name === ARCHIVE_DOCUMENT);
  } catch {
    return false;
  }
}

/** Reads the archive made by `exportArchive`: the document, and the images its photos name. */
export function parseTriangulairArchive(bytes: Uint8Array, limits: ImportLimits = IMPORT_LIMITS): ParseResult {
  const archive = new BoundedZip(bytes, limits);
  const docs = archive.extract(new Set([ARCHIVE_DOCUMENT]));
  const doc = docs[ARCHIVE_DOCUMENT];
  if (!doc) throw new Error('not a TrianguLair export');
  const text = strFromU8(doc);
  validateJsonText(text, limits);
  const json: unknown = JSON.parse(text);
  if (!isTriangulairExport(json)) throw new Error('not a TrianguLair export');
  const names = new Set<string>();
  for (const feature of (json as ExportDocument).features) {
    for (const photo of feature.properties.media ?? []) {
      if (photo.image && IMAGE_PATH.test(photo.image)) names.add(photo.image);
      if (photo.thumb_image && IMAGE_PATH.test(photo.thumb_image)) names.add(photo.thumb_image);
    }
  }
  const images = archive.extract(names);
  return parseTriangulairExport(json, { images, limits });
}

/** One exported photo (strict on what is used; its images when the archive has both). */
function readPhoto(v: unknown, images: Readonly<Record<string, Uint8Array>> | undefined): ImportedPhoto | null {
  if (typeof v !== 'object' || v === null) return null;
  const m = v as Partial<ExportPhoto>;
  if (typeof m.id !== 'string' || typeof m.file !== 'string') return null;
  const num = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null);
  const created = ms(m.created_at);
  const full = typeof m.image === 'string' ? images?.[m.image] : undefined;
  const thumb = typeof m.thumb_image === 'string' ? images?.[m.thumb_image] : undefined;
  return {
    id: m.id,
    file: m.file,
    thumb: typeof m.thumb === 'string' ? m.thumb : null,
    mime: typeof m.mime === 'string' ? m.mime : null,
    blurhash: typeof m.blurhash === 'string' ? m.blurhash : null,
    width: num(m.width),
    height: num(m.height),
    ...(created !== undefined && { createdAt: created }),
    ...(typeof m.author === 'string' && { author: m.author }),
    ...readPosition(m),
    ...(m.private === true && { private: true }),
    ...(full && thumb && { images: { full, thumb } }),
  };
}

/** Where and when an exported photo was taken (minor 5), when valid; else nothing. */
function readPosition(m: Partial<ExportPhoto>): { lat: number; lon: number; takenAt?: number } | Record<string, never> {
  const at = photoPosition({ lat: m.lat, lon: m.lon, takenAt: ms(m.taken_at) });
  return at ?? {};
}

export function parseTriangulairExport(json: unknown, opts: { images?: Readonly<Record<string, Uint8Array>>; limits?: ImportLimits } = {}): ParseResult {
  const doc = json as Partial<ExportDocument>;
  const meta = doc.triangulair!;
  if (typeof meta.version !== 'number' || meta.version > EXPORT_VERSION) {
    throw new Error(`This export was made by a newer version of TrianguLair (format ${String(meta.version)}). Update the app to import it.`);
  }
  const warnings: ParseWarning[] = [];
  if ((meta.minor ?? 0) > EXPORT_MINOR) warnings.push({ code: 'newer-version', detail: `${meta.version}.${meta.minor}` });
  const limits = opts.limits ?? IMPORT_LIMITS;
  enforceImportLimit('records', (doc.features?.length ?? 0) + (meta.tags?.length ?? 0) + (meta.lists?.length ?? 0) + (meta.tag_mappings?.length ?? 0), limits);
  const tags: SourceTag[] = (meta.tags ?? []).map((t) => ({
    key: t.id,
    name: t.name,
    ...(t.color && { color: t.color }),
    ...(t.icon && { icon: t.icon }),
    ...(t.parent_id && { parentKey: t.parent_id }),
    ...(t.osm_categories?.length && { osmCategories: t.osm_categories }),
    ...(t.deleted_at && { deleted: true }),
  }));
  const places: ImportedPlace[] = [];
  let withoutImages = 0;
  (doc.features ?? []).forEach((f, i) => {
    const p = (f.properties ?? {}) as Partial<ExportProperties>;
    const key = `t${i}`;
    const located = locate(f.geometry);
    if (located.lat === undefined || typeof p.name !== 'string' || !p.name.trim()) {
      warnings.push({ code: located.lat === undefined ? 'bad-coordinates' : 'no-name', at: key });
      return;
    }
    const placeId = typeof f.id === 'string' ? f.id : undefined;
    const osmFromId = placeId ? parseOsmPlaceId(placeId) : null;
    const osmRef = typeof p.osm === 'string' ? /^(node|way|relation)\/(\d+)$/.exec(p.osm) : null;
    const osm = osmRef ? { type: osmRef[1] as 'node' | 'way' | 'relation', id: Number(osmRef[2]) } : osmFromId ? { type: osmFromId.osmType, id: osmFromId.osmId } : undefined;
    const createdAt = ms(p.created_at);
    const media = Array.isArray(p.media) ? p.media.map((m) => readPhoto(m, opts.images)).filter((m): m is ImportedPhoto => m !== null) : [];
    withoutImages += media.filter((m) => !m.images).length;
    const customName = typeof p.custom_name === 'string' ? cleanCustomName(p.custom_name) : null;
    places.push({
      key,
      name: customName && typeof p.osm_name === 'string' && p.osm_name.trim() ? p.osm_name : p.name,
      ...(customName && { customName }),
      lat: located.lat,
      lon: located.lon!,
      ...(located.shape && { shape: { geometry: located.shape.geometry, ...(p.edge && { edge: p.edge }) } }),
      ...(p.address && { address: p.address }),
      tags: Array.isArray(p.tag_ids) ? p.tag_ids.filter((t): t is string => typeof t === 'string') : [],
      ...(p.main_tag_id && { mainTag: p.main_tag_id }),
      ...(p.comment && { comment: p.comment }),
      ...(p.status && STATUSES.includes(p.status) && { status: p.status }),
      ...(p.osm_url && { url: p.osm_url }),
      ids: { ...(osm && { osm }), ...(placeId && { placeId }) },
      ...(createdAt && { createdAt }),
      ...(p.category && { category: p.category }),
      ...(p.price_level && [1, 2, 3, 4].includes(p.price_level) && { priceLevel: p.price_level }),
      ...(p.rating && [1, 2, 3, 4, 5].includes(p.rating) && { rating: p.rating }),
      ...(normalizeLangTag(p.comment_lang) && { commentLang: normalizeLangTag(p.comment_lang)! }),
      ...(Object.keys(cleanCommentTr(p.comment_tr)).length > 0 && { commentTr: cleanCommentTr(p.comment_tr) }),
      ...(p.sharing && (p.sharing === 'private' || p.sharing === 'friends') && { sharing: p.sharing }),
      ...(p.comment_visibility && VIS.includes(p.comment_visibility) && { commentVisibility: p.comment_visibility }),
      ...(p.kind && { kind: p.kind }),
      ...(p.deleted_at && { trashed: true }),
      ...(media.length > 0 && { media }),
    });
  });
  if (withoutImages > 0) warnings.push({ code: 'photos-not-included', detail: String(withoutImages) });
  const lists: ExportedList[] = (meta.lists ?? []).map((l) => ({
    id: l.id,
    name: l.name,
    description: l.description ?? '',
    visibility: l.visibility,
    linkKey: l.link_key ?? null,
    kind: l.kind,
    filter: l.filter ?? {},
    items: l.items ?? [],
    createdAt: ms(l.created_at) ?? 0,
    deletedAt: ms(l.deleted_at) ?? null,
  }));
  return {
    format: 'triangulair',
    places,
    tags,
    warnings,
    extras: {
      lists,
      tagMappings: (meta.tag_mappings ?? []).map((m) => ({ personId: m.person_id, theirTag: m.their_tag, myTag: m.my_tag_id })),
    },
  };
}
