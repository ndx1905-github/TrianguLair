// SPDX-License-Identifier: MPL-2.0
/**
 * Places payload, version 1: what a friend decrypts. A GeoJSON
 * FeatureCollection (RFC 7946) with a `triangulair` foreign member, so a
 * decrypted pack is directly a GeoJSON file (spec "Data model": once
 * decrypted, a place is a GeoJSON Feature).
 *
 *   {"type":"FeatureCollection","triangulair":{"kind":"places","version":1},"features":[
 *     {"type":"Feature","id":"osm:node/123","geometry":{"type":"Point","coordinates":[2.35,48.85]},
 *      "properties":{"name":"Chez Lili","category":"amenity=restaurant","comment":"…","comment_visibility":"friends",
 *                    "status":"tried","price_level":2,
 *                    "tags":[{"name":"Pizza","color":"#EF4444","icon":"pizza","parent":"Restaurant"}],
 *                    "created":"2026-10-13T15:10:00.000Z","updated":"2026-10-14T09:00:00.000Z"}}]}
 *
 * Only personal data (spec "No duplicates"): no OSM record. Optional
 * properties are omitted when empty or default (`kind` only for "zone",
 * `edge` only for "blurred"). The comment is present only when its
 * visibility lets this audience read it. `minor` (absent = 0) follows the
 * spec's versioning: unknown fields are an error unless the collection
 * declares a higher minor than this reader's.
 *
 * `rating` (minor 2, before 0.9.0-beta.49): a star rating. Never written any
 * more (ratings are gone from the app); a pack from an earlier version that has
 * one is still read, and the rating is ignored.
 *
 * `comment_lang` and `comment_tr` (places minor 3, lists minor 1): the
 * language of the comment (BCP-47) and the author's own versions of it in
 * other languages (`{"en":"…"}`), present only with the comment itself (same
 * visibility rule). A payload declares the minor only when one of its places
 * has them, so an older reader reads it leniently, without them. In the
 * public file they are a foreign member of the feature (public-lists.ts).
 *
 * `seen_open` (places minor 4): when the owner saw the place open on site
 * ("I saw it open", an ISO date). Only in friends' packs, declared only when
 * one of its places has it: an older reader reads the pack leniently.
 *
 * `warning` (places minor 8): `true` when the owner marked the place "Read before going" (the
 * comment is a warning: a bubble on the pin, the comment first on the card). Only in friends'
 * packs, declared only when one of its places has it: an older reader reads the pack leniently.
 *
 * `personal` (places minor 9): `true` when the owner treats the place as a personal place (a
 * home: not a public place, so no Google Maps link, no existence check on their friends' cards).
 * Only in friends' packs, declared only when one of its places has it: an older reader reads the
 * pack leniently (as before: nothing about it).
 *
 * `labels` on a tag (places minor 5): the tag's labels per language, so a
 * friend sees it in their language. Only in friends' packs (lists packs and
 * the public file are read strictly by earlier versions), declared only when
 * one of its tags has them: an older reader reads the pack leniently.
 */
import {
  assertValidGeometry,
  representativePoint,
  isLocalPlaceId,
  parseOsmPlaceId,
  saveIdFor,
  type CommentVisibility,
  type ForeignSaveInput,
  type ForeignTag,
  type PlaceGeometry,
  type PriceLevel,
  type Repository,
  MAX_COMMENT_TRANSLATIONS,
  MAX_TRANSLATION_CHARS,
  cleanCommentTr,
  cleanTagLabels,
  isPersonalPlace,
  MAX_TAG_LABELS,
  MAX_TAG_LABEL_CHARS,
  normalizeLangTag,
  type SavePlaceSnapshot,
  type SaveStatus,
} from '@triangulair/data';
import { packHash } from '@triangulair/crypto';
import { PayloadError } from './errors.ts';
import { checkTranslateShare, type TranslateShare } from './translate-share.ts';
import { parseJsonBody, utf8 } from './payload.ts';
import { MAX_PHOTOS_PER_PLACE, checkPhotoRefs, type PhotoRef } from './photos.ts';

export const PLACES_VERSION = 1;
/**
 * Minor 1 (T-111b): `photos` on a place (photos.ts). A pack declares it only when one of its places
 * has photos, so an older reader (minor 0) reads such a pack leniently, without the photos.
 */
/** Minor 2: `rating` on a place (no longer written since 0.9.0-beta.49; read and ignored). */
/**
 * Minor 3: `comment_lang` and `comment_tr` on a place (declared only when one of its places has
 * them; an older reader then reads the pack leniently, without them).
 */
/** Minor 4: `seen_open` on a place (friends' packs only; declared only when one of its places has it). */
/** Minor 5: `labels` on a tag (friends' packs only; declared only when one of its tags has them). */
/**
 * Minor 6: `triangulair.translate` (translate-share.ts), only in the one places pack with no place
 * that carries it, sealed to my full-friends audience.
 */
/**
 * Minor 7: `comment_tr_auto` on a place, the languages of `comment_tr` that the author's device
 * translated automatically (friends' packs only; declared only when one of its places has it: an
 * older reader reads the pack leniently and shows those versions as the author's own).
 */
/** Minor 8: `warning` on a place (friends' packs only; declared only when one of its places has it). */
/** Minor 9: `personal` on a place (friends' packs only; declared only when one of its places has it). */
export const PLACES_MINOR = 9;
/**
 * Reader limits (checked before projecting anything). The writer puts at
 * most `capacity` places in a pack (default 200, never more than this).
 */
export const MAX_FEATURES_PER_PACK = 1000;
const MAX_POSITIONS = 20_000;
const MAX_TAGS = 32;
/** Tag colors: `#RRGGBB` only (they reach the UI and uMap styles). */
export const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
/** Tag icons: a symbol name (lower-case letters, digits, `-` and `_`), never markup or a URL. */
export const ICON_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Dates more than this far in the future are clamped (they would pin a friend's items at the top of "recent"). */
export const MAX_FUTURE_MS = 24 * 3600 * 1000;

export interface TagOut {
  name: string;
  color?: string;
  icon?: string;
  parent?: string;
  /** Its labels per language, `{"fr":"Glaces","en":"Ice cream"}` (places minor 5; friends' packs only). */
  labels?: Record<string, string>;
}

export interface PlaceFeature {
  type: 'Feature';
  id: string;
  geometry: PlaceGeometry;
  properties: {
    name: string;
    category?: string;
    kind?: 'zone';
    edge?: 'blurred';
    comment?: string;
    comment_visibility?: 'friends' | 'public';
    /** Language of the comment, BCP-47 (places minor 3, lists minor 1). */
    comment_lang?: string;
    /** The author's versions of the comment in other languages (places minor 3, lists minor 1). */
    comment_tr?: Record<string, string>;
    /** Languages of `comment_tr` translated automatically by the author's device (minor 6; friends' packs only). */
    comment_tr_auto?: string[];
    status?: SaveStatus;
    price_level?: PriceLevel;
    /** When the owner saw it open on site, ISO date (minor 4; friends' packs only). */
    seen_open?: string;
    /** "Read before going" (minor 8; friends' packs only). */
    warning?: true;
    /** A personal place of the owner (minor 9; friends' packs only). */
    personal?: true;
    tags?: TagOut[];
    /** Personal photos (minor 1), oldest first. */
    photos?: PhotoRef[];
    created: string;
    updated: string;
  };
}

/** One of my live saves, as read for publishing. */
export interface OwnItem {
  placeId: string;
  saveId: string;
  sharing: 'private' | 'friends';
  comment: string;
  commentVisibility: CommentVisibility;
  status: SaveStatus | null;
  priceLevel: PriceLevel | null;
  /** When I saw it open on site (ms; null: never). */
  seenOpenAt: number | null;
  /** "Read before going". */
  warning?: boolean;
  /** Treated as a personal place (personal.ts `isPersonalPlace`). */
  personal?: boolean;
  /** Language of the comment (null: unknown). */
  commentLang: string | null;
  /** My versions of the comment in other languages. */
  commentTr: Record<string, string>;
  /** Languages of `commentTr` made automatically. */
  commentTrAuto?: string[];
  createdAt: number;
  updatedAt: number;
  name: string;
  category: string | null;
  kind: 'place' | 'zone';
  edge: 'sharp' | 'blurred';
  geometry: PlaceGeometry;
  lat: number;
  lon: number;
  /** OSM side status of the place (closed places leave public lists). */
  placeStatus: string;
  /** Postal address known for the place ("looks like a home", home.ts); never published. */
  address: string | null;
  tags: TagOut[];
}

/** Every live (not trashed) save of mine, with its place and tags, in one pass over SQLite. */
export function readOwnItems(repo: Repository): OwnItem[] {
  const me = repo.meId;
  const tagRows = repo.db.all<{ id: string; parent_id: string | null; name: string; color: string | null; icon: string | null; labels: string | null }>(
    `SELECT id, parent_id, name, color, icon, labels FROM tags WHERE owner_id = ? AND active = 1`,
    [me],
  );
  const tags = new Map(tagRows.map((t) => [t.id, t]));
  const tagOut = (id: string): TagOut | null => {
    const t = tags.get(id);
    if (!t) return null;
    const out: TagOut = { name: t.name };
    // Only what readers accept (R-13): another value would make the whole pack unreadable.
    if (t.color && COLOR_RE.test(t.color)) out.color = t.color;
    if (t.icon && ICON_RE.test(t.icon)) out.icon = t.icon;
    const p = t.parent_id ? tags.get(t.parent_id) : undefined;
    if (p) out.parent = p.name;
    if (t.labels) {
      try {
        const labels = cleanTagLabels(JSON.parse(t.labels));
        if (Object.keys(labels).length) out.labels = labels;
      } catch {
        // A bad value is left out.
      }
    }
    return out;
  };
  const byS = new Map<string, TagOut[]>();
  for (const r of repo.db.all<{ save_id: string; tag_id: string }>(
    `SELECT st.save_id, st.tag_id FROM save_tags st JOIN saves s ON s.id = st.save_id JOIN tags t ON t.id = st.tag_id
     WHERE s.owner_id = ? AND s.deleted_at IS NULL ORDER BY st.save_id, st.position, t.name, t.id`,
    [me],
  )) {
    const t = tagOut(r.tag_id);
    if (!t) continue;
    let l = byS.get(r.save_id);
    if (!l) byS.set(r.save_id, (l = []));
    if (l.length < MAX_TAGS) l.push(t);
  }
  // R-02: the place as MY document describes it (`saves.place_snapshot`), never the shared `places` row,
  // which a friend's save may have created. Only the identity fields that came from my own OSM cache
  // (`places.osm_fields`, written by this device's OSM fetches) take precedence, as they do in my app.
  return repo.db
    .all<{
      id: string; place_id: string; comment: string; comment_visibility: CommentVisibility; status: SaveStatus | null;
      price_level: PriceLevel | null; seen_open_at: number | null; warning: number | null; osm_absent_at: number | null; personal: number | null; comment_lang: string | null; comment_tr: string | null; comment_tr_auto: string | null; custom_name: string | null; sharing: 'private' | 'friends'; created_at: number; updated_at: number;
      snap: string | null; osm_fields: string; name: string; category: string | null; kind: 'place' | 'zone';
      edge: 'sharp' | 'blurred'; geom: string; pstatus: string; address: string | null;
    }>(
      `SELECT s.id, s.place_id, s.comment, s.comment_visibility, s.status, s.price_level, s.seen_open_at, s.warning, s.osm_absent_at, s.personal, s.comment_lang, s.comment_tr, s.comment_tr_auto, s.custom_name, s.sharing, s.created_at,
         s.updated_at, s.place_snapshot AS snap, p.osm_fields, p.name, p.category, p.kind, p.edge, p.geom, p.status AS pstatus, p.address
       FROM saves s JOIN places p ON p.id = s.place_id
       WHERE s.owner_id = ? AND s.deleted_at IS NULL ORDER BY s.place_id`,
      [me],
    )
    .flatMap((r): OwnItem[] => {
      // One unreadable save never blocks the publication: it is left out (with a warning) and the
      // others are published.
      const mine = parseJsonOrNull(r.snap) as SavePlaceSnapshot | null;
      const osm = new Set(r.osm_fields ? r.osm_fields.split(',') : []);
      const osmGeom = osm.has('geom') ? validGeometry(parseJsonOrNull(r.geom)) : null;
      const geometry = osmGeom ?? validGeometry(mine?.geometry);
      if (!mine || !geometry) {
        console.warn(`Skipped my save ${r.id} in the publication: no readable place geometry`);
        return [];
      }
      const { lat, lon } = representativePoint(geometry);
      return [{
        placeId: r.place_id,
        saveId: r.id,
        sharing: r.sharing,
        comment: r.comment,
        commentVisibility: r.comment_visibility,
        status: r.status,
        priceLevel: r.price_level,
        seenOpenAt: r.seen_open_at ?? null,
        ...(r.warning ? { warning: true } : {}),
        ...(isPersonalPlace({ osmAbsentAt: r.osm_absent_at, personal: r.personal == null ? null : r.personal === 1 }) ? { personal: true } : {}),
        commentLang: normalizeLangTag(r.comment_lang),
        commentTr: r.comment_tr ? cleanCommentTr(JSON.parse(r.comment_tr)) : {},
        commentTrAuto: autoLangs(r.comment_tr_auto),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        // My name for the place, when I gave one, is the name my friends and lists see (a plain
        // `name`: no format change, every reader shows it).
        name: r.custom_name ?? (osm.has('name') ? r.name : mine.name),
        category: osm.has('category') ? r.category : mine.category,
        kind: mine.kind,
        edge: mine.edge,
        geometry,
        lat,
        lon,
        placeStatus: r.pstatus,
        address: r.address,
        tags: byS.get(r.id) ?? [],
      }];
    });
}

function parseJsonOrNull(v: string | null | undefined): unknown {
  if (typeof v !== 'string') return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

/** The geometry when it is a valid one (`assertValidGeometry`), else null. */
function validGeometry(g: unknown): PlaceGeometry | null {
  try {
    assertValidGeometry(g as PlaceGeometry);
    return g as PlaceGeometry;
  } catch {
    return null;
  }
}

const iso = (ms: number) => new Date(ms).toISOString();
const DAY_MS = 24 * 3600 * 1000;
/** A date rounded down to its UTC day (what forwardable lists publish: review L-03). */
export const dayOf = (ms: number): string => iso(Math.floor(ms / DAY_MS) * DAY_MS);

export interface PublicFeatureOptions {
  /** Publish my tag names (and parents): only when I opted in (`ContactBook.publicTagNames`). */
  tagNames?: boolean;
  /** Photos of the save, for friends' packs only (never in public files or link-only lists). */
  photos?: readonly PhotoRef[];
}

/**
 * The feature of one of my saves for an audience: "friends" (packs) sees
 * comments marked friends or public, "public" (public lists and link-only
 * lists, which can be forwarded) only public ones. For "public", dates are
 * rounded to the day (they would show my habits) and tags are left out unless
 * I opted in to publishing their names (personal names: review L-03).
 */
export function featureFor(item: OwnItem, audience: 'friends' | 'public', opts: PublicFeatureOptions = {}): PlaceFeature {
  const props = { name: clean(item.name, 500) } as PlaceFeature['properties'];
  if (item.category) props.category = clean(item.category, 200);
  if (item.kind === 'zone') props.kind = 'zone';
  if (item.edge === 'blurred') props.edge = 'blurred';
  const visible = audience === 'public' ? item.commentVisibility === 'public' : item.commentVisibility !== 'private';
  if (visible && item.comment) {
    props.comment = clean(item.comment, 20_000, true);
    props.comment_visibility = item.commentVisibility as 'friends' | 'public';
    // The language and my versions in other languages go with the comment, under its visibility.
    if (item.commentLang) props.comment_lang = item.commentLang;
    const tr = cleanTr(item.commentTr);
    if (Object.keys(tr).length) props.comment_tr = tr;
    // Which of them my device made automatically: friends' packs only (minor 6).
    const auto = (item.commentTrAuto ?? []).filter((l) => l in tr).sort();
    if (audience === 'friends' && auto.length) props.comment_tr_auto = auto;
  }
  if (item.status) props.status = item.status;
  if (item.priceLevel) props.price_level = item.priceLevel;
  if (audience === 'friends' && item.seenOpenAt) props.seen_open = iso(item.seenOpenAt);
  if (audience === 'friends' && item.warning) props.warning = true;
  if (audience === 'friends' && item.personal) props.personal = true;
  if (item.tags.length && (audience === 'friends' || opts.tagNames)) {
    props.tags = item.tags.map((t) => {
      const { labels, ...rest } = t;
      const o: TagOut = { ...rest, name: clean(t.name, 100) };
      if (t.parent !== undefined) o.parent = clean(t.parent, 100);
      // Labels per language: friends' packs only (earlier readers of lists and public files refuse them).
      if (audience === 'friends' && labels) {
        const l: Record<string, string> = {};
        for (const [k, v] of Object.entries(cleanTagLabels(labels))) {
          const c = clean(v, MAX_TAG_LABEL_CHARS).trim();
          if (c) l[k] = c;
        }
        if (Object.keys(l).length) o.labels = l;
      }
      return o;
    });
  }
  if (audience === 'friends' && opts.photos?.length) props.photos = opts.photos.slice(0, MAX_PHOTOS_PER_PLACE).map((p) => ({ ...p }));
  props.created = audience === 'public' ? dayOf(item.createdAt) : iso(item.createdAt);
  props.updated = audience === 'public' ? dayOf(item.updatedAt) : iso(item.updatedAt);
  return { type: 'Feature', id: item.placeId, geometry: item.geometry, properties: props };
}

/** What readers accept in a string field (R-13): no controls or bidi overrides, bounded length. */
function clean(v: string, max: number, multiline = false): string {
  const out = v.replace(new RegExp(CONTROL_RE.source, 'g'), '').replace(multiline ? /(?!)/ : new RegExp(LINE_RE.source, 'g'), ' ');
  return out.length > max ? out.slice(0, max) : out;
}

function cleanTr(tr: Readonly<Record<string, string>> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(cleanCommentTr(tr))) {
    const t = clean(v, MAX_TRANSLATION_CHARS, true);
    if (t.trim()) out[k] = t;
  }
  return out;
}

function autoLangs(col: string | null): string[] {
  if (!col) return [];
  try {
    const v: unknown = JSON.parse(col);
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).map((k) => normalizeLangTag(k)).filter((k): k is string => !!k) : [];
  } catch {
    return [];
  }
}

/** Whether a feature carries a comment language or versions (places minor 3, lists minor 1). */
export const hasCommentLang = (f: PlaceFeature): boolean => f.properties.comment_lang !== undefined || f.properties.comment_tr !== undefined;

/** Short content hash of a feature (what changed between two versions of an item). */
export function featureHash(f: PlaceFeature): string {
  return packHash(utf8(JSON.stringify(f))).slice(7, 29);
}

export function placesCollection(features: PlaceFeature[], translate?: TranslateShare): Uint8Array {
  const minor = features.some((f) => f.properties.personal !== undefined)
    ? { minor: 9 }
    : features.some((f) => f.properties.warning !== undefined)
    ? { minor: 8 }
    : features.some((f) => f.properties.comment_tr_auto !== undefined)
    ? { minor: 7 }
    : features.some((f) => f.properties.tags?.some((t) => t.labels !== undefined))
    ? { minor: 5 }
    : features.some((f) => f.properties.seen_open !== undefined)
    ? { minor: 4 }
    : features.some(hasCommentLang)
    ? { minor: 3 }
    : features.some((f) => f.properties.photos?.length)
      ? { minor: 1 }
      : {};
  if (translate) {
    // The share needs minor 6; a later field (`warning`, `personal`) raises it, so an older reader
    // reads the pack leniently instead of refusing it.
    const m = Math.max(6, (minor as { minor?: number }).minor ?? 0);
    return utf8(JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'places', version: PLACES_VERSION, minor: m, translate: { url: translate.url, token: translate.token } }, features }));
  }
  return utf8(JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'places', version: PLACES_VERSION, ...minor }, features }));
}

// ------------------------------------------------------------------ reader side

const STATUSES = new Set(['to_try', 'tried', 'favorite']);
const PROPS = new Set(['name', 'category', 'kind', 'edge', 'comment', 'comment_visibility', 'comment_lang', 'comment_tr', 'comment_tr_auto', 'status', 'price_level', 'rating', 'seen_open', 'warning', 'personal', 'tags', 'photos', 'created', 'updated']);
const TAG_KEYS = new Set(['name', 'color', 'icon', 'parent', 'labels']);
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

function fail(msg: string): never {
  throw new PayloadError(`places: ${msg}`);
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
// C0 controls except tab, line feed and carriage return; DEL and C1 controls; bidi embeddings, overrides and isolates.
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
// eslint-disable-next-line no-control-regex
const LINE_RE = /[\t\n\r]/;
function str(v: unknown, max: number, what: string, multiline = false): string {
  if (typeof v !== 'string' || v.length > max) fail(`${what} must be a string of at most ${max} characters`);
  if (CONTROL_RE.test(v) || (!multiline && LINE_RE.test(v))) fail(`${what} contains control or bidirectional override characters`);
  return v;
}
function date(v: unknown, what: string): number {
  if (typeof v !== 'string' || !ISO_RE.test(v)) fail(`${what} must be an ISO-8601 UTC date`);
  const t = Date.parse(v);
  if (!Number.isFinite(t)) fail(`${what} is not a real date`);
  return t;
}
function countPositions(c: unknown, depth: number): number {
  if (!Array.isArray(c)) fail('bad coordinates');
  if (depth === 0) {
    if (c.length < 2 || c.length > 3 || !c.every((x) => typeof x === 'number' && Number.isFinite(x))) fail('bad position');
    return 1;
  }
  let n = 0;
  for (const x of c) n += countPositions(x, depth - 1);
  return n;
}
const DEPTH: Record<string, number> = { Point: 0, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };

export interface ParsedFeature {
  feature: PlaceFeature;
  hash: string;
}

/** Parses and validates a places payload body (strict; see the module comment). */
export function parsePlaces(body: Uint8Array): ParsedFeature[] {
  return parsePlacesPack(body).features;
}

/**
 * The same, with the pack's translation share (minor 6; null when absent or malformed: a malformed
 * share is ignored, never a reason to refuse the places).
 */
export function parsePlacesPack(body: Uint8Array): { features: ParsedFeature[]; translate: TranslateShare | null } {
  const doc = parseJsonBody(body);
  if (!isObj(doc) || doc.type !== 'FeatureCollection' || !isObj(doc.triangulair)) fail('not a TrianguLair FeatureCollection');
  const meta = doc.triangulair;
  if (meta.kind !== 'places') fail('wrong kind');
  if (meta.version !== PLACES_VERSION) throw new PayloadError('places: unsupported version', true);
  const minor = meta.minor === undefined ? 0 : meta.minor;
  if (typeof minor !== 'number' || !Number.isSafeInteger(minor) || minor < 1 && meta.minor !== undefined) fail('bad minor');
  const lenient = minor > PLACES_MINOR;
  for (const k of Object.keys(doc)) if (!['type', 'triangulair', 'features'].includes(k) && !lenient) fail(`unknown field ${k}`);
  for (const k of Object.keys(meta)) if (!['kind', 'version', 'minor', 'translate'].includes(k) && !lenient) fail(`unknown field triangulair.${k}`);
  if (meta.translate !== undefined && minor < 6) fail('triangulair.translate needs minor 6');
  const translate = meta.translate === undefined ? null : checkTranslateShare(meta.translate);
  return { features: parseFeatureArray(doc.features, lenient, { friendsPack: true }), translate };
}

/**
 * Validates the `features` of a places (or lists) payload: the same strict rules (see the module
 * comment). `lenient`: the document declares a higher minor than this reader's (unknown fields ignored).
 */
export function parseFeatureArray(features: unknown, lenient: boolean, opts: { friendsPack?: boolean } = {}): ParsedFeature[] {
  if (!Array.isArray(features) || features.length > MAX_FEATURES_PER_PACK) fail('features must be an array (bounded)');
  return features.map((f: unknown) => {
    if (!isObj(f) || f.type !== 'Feature') fail('feature expected');
    for (const k of Object.keys(f)) if (!['type', 'id', 'geometry', 'properties'].includes(k) && !lenient) fail(`unknown feature field ${k}`);
    const id = str(f.id, 100, 'id');
    if (!parseOsmPlaceId(id) && !isLocalPlaceId(id)) fail('id is not a place id');
    const g = f.geometry;
    if (!isObj(g) || typeof g.type !== 'string' || !(g.type in DEPTH)) fail('unsupported geometry');
    if (countPositions(g.coordinates, DEPTH[g.type]!) > MAX_POSITIONS) fail('geometry too large');
    try {
      assertValidGeometry(g as unknown as PlaceGeometry);
    } catch {
      fail('invalid geometry');
    }
    const p = f.properties;
    if (!isObj(p)) fail('properties expected');
    for (const k of Object.keys(p)) if (!PROPS.has(k) && !lenient) fail(`unknown property ${k}`);
    str(p.name, 500, 'name');
    if (p.category !== undefined) str(p.category, 200, 'category');
    if (p.kind !== undefined && p.kind !== 'zone') fail('bad kind');
    if (p.edge !== undefined && p.edge !== 'blurred') fail('bad edge');
    if (p.comment !== undefined) str(p.comment, 20_000, 'comment', true);
    if (p.comment_visibility !== undefined && p.comment_visibility !== 'friends' && p.comment_visibility !== 'public') fail('bad comment_visibility');
    if (p.comment_lang !== undefined && (typeof p.comment_lang !== 'string' || normalizeLangTag(p.comment_lang) !== p.comment_lang)) fail('bad comment_lang');
    if (p.comment_tr !== undefined) {
      const tr = p.comment_tr;
      if (!isObj(tr) || Object.keys(tr).length === 0 || Object.keys(tr).length > MAX_COMMENT_TRANSLATIONS) fail('bad comment_tr');
      for (const [k, v] of Object.entries(tr as Record<string, unknown>)) {
        if (normalizeLangTag(k) !== k) fail('bad comment_tr language');
        if (!str(v, MAX_TRANSLATION_CHARS, 'comment_tr', true).trim()) fail('empty comment_tr');
      }
    }
    if (p.comment_tr_auto !== undefined) {
      // Only friends' places packs carry it, and only languages that have a version.
      if (!opts.friendsPack) fail('comment_tr_auto is not allowed here');
      const a = p.comment_tr_auto;
      const tr = isObj(p.comment_tr) ? p.comment_tr : {};
      if (!Array.isArray(a) || a.length === 0 || a.length > MAX_COMMENT_TRANSLATIONS || a.some((l) => typeof l !== 'string' || !(l in tr)) || new Set(a).size !== a.length) fail('bad comment_tr_auto');
    }
    if (p.status !== undefined && !STATUSES.has(p.status as string)) fail('bad status');
    if (p.price_level !== undefined && ![1, 2, 3, 4].includes(p.price_level as number)) fail('bad price_level');
    // `rating` (earlier versions' star ratings, friends' packs): tolerated and ignored.
    if (p.seen_open !== undefined) {
      if (!opts.friendsPack) fail('seen_open is not allowed here');
      date(p.seen_open, 'seen_open');
    }
    if (p.warning !== undefined) {
      if (!opts.friendsPack) fail('warning is not allowed here');
      if (p.warning !== true) fail('bad warning');
    }
    if (p.personal !== undefined) {
      if (!opts.friendsPack) fail('personal is not allowed here');
      if (p.personal !== true) fail('bad personal');
    }
    if (p.tags !== undefined) {
      if (!Array.isArray(p.tags) || p.tags.length > MAX_TAGS) fail('bad tags');
      for (const t of p.tags) {
        if (!isObj(t)) fail('bad tag');
        for (const k of Object.keys(t)) if (!TAG_KEYS.has(k) && !lenient) fail(`unknown tag field ${k}`);
        str(t.name, 100, 'tag name');
        if (t.color !== undefined && (typeof t.color !== 'string' || !COLOR_RE.test(t.color))) fail('tag color must be #RRGGBB');
        if (t.icon !== undefined && (typeof t.icon !== 'string' || !ICON_RE.test(t.icon))) fail('tag icon must be a symbol name');
        if (t.parent !== undefined) str(t.parent, 100, 'tag parent');
        if (t.labels !== undefined) {
          // Only friends' places packs carry labels (lists packs and public files never do).
          if (!opts.friendsPack) fail('tag labels are not allowed here');
          const l = t.labels;
          if (!isObj(l) || Object.keys(l).length === 0 || Object.keys(l).length > MAX_TAG_LABELS) fail('bad tag labels');
          for (const [k, v] of Object.entries(l as Record<string, unknown>)) {
            if (normalizeLangTag(k) !== k) fail('bad tag label language');
            if (!str(v, MAX_TAG_LABEL_CHARS, 'tag label').trim()) fail('empty tag label');
          }
        }
      }
    }
    if (p.photos !== undefined) {
      // Only friends' places packs carry photos (lists packs and public files never do).
      if (!opts.friendsPack) fail('photos are not allowed here');
      checkPhotoRefs(p.photos, lenient);
    }
    date(p.created, 'created');
    date(p.updated, 'updated');
    const feature = f as unknown as PlaceFeature;
    return { feature, hash: featureHash(feature) };
  });
}

/**
 * A friend's feature as a foreign save for the local cache. Dates later than
 * `now` + 24 h are clamped to it (R-13).
 */
export function toForeignSave(owner: string, f: PlaceFeature, now: number = Date.now()): ForeignSaveInput {
  const latest = now + MAX_FUTURE_MS;
  const clamp = (iso: string) => Math.min(Date.parse(iso), latest);
  const osm = parseOsmPlaceId(f.id);
  const p = f.properties;
  const kind = p.kind === 'zone' ? 'zone' : 'place';
  const theirTags: ForeignTag[] = (p.tags ?? []).map((t) => ({
    name: t.name,
    ...(t.color !== undefined && { color: t.color }),
    ...(t.icon !== undefined && { icon: t.icon }),
    ...(t.parent !== undefined && { parent: t.parent }),
    ...(t.labels !== undefined && { labels: { ...t.labels } }),
  }));
  return {
    id: saveIdFor(owner, f.id),
    ownerId: owner,
    place: {
      id: f.id,
      osmType: osm?.osmType ?? null,
      osmId: osm?.osmId ?? null,
      name: p.name,
      category: p.category ?? null,
      kind,
      edge: p.edge ?? 'sharp',
      geometry: f.geometry,
    },
    comment: p.comment ?? '',
    commentVisibility: p.comment_visibility ?? 'friends',
    status: p.status ?? null,
    priceLevel: p.price_level ?? null,
    seenOpenAt: p.seen_open !== undefined ? clamp(p.seen_open) : null,
    ...(p.warning === true && { warning: true }),
    ...(p.personal === true && { personal: true }),
    commentLang: p.comment_lang ?? null,
    commentTr: p.comment_tr ?? null,
    ...(p.comment_tr_auto && { commentTrAuto: [...p.comment_tr_auto] }),
    theirTags,
    createdAt: clamp(p.created),
    updatedAt: clamp(p.updated),
  };
}

/** Z-order (Morton) key of a point: nearby places get nearby keys, so packs follow geographic zones. */
export function zOrder(lat: number, lon: number): number {
  const x = Math.max(0, Math.min(65535, Math.floor(((lon + 180) / 360) * 65536)));
  const y = Math.max(0, Math.min(65535, Math.floor(((lat + 90) / 180) * 65536)));
  let z = 0;
  for (let i = 15; i >= 0; i--) z = z * 4 + (((y >> i) & 1) << 1) + ((x >> i) & 1);
  return z;
}
