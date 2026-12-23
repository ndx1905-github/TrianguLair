/**
 * Reading a public lists file for the public page (`/v#…`): the GeoJSON that the sync package
 * writes (`buildPublicLists`, packages/sync/src/public-lists.ts):
 *
 *   {"type":"FeatureCollection","attribution":"…ODbL…","license":{…},
 *    "triangulair":{"kind":"public-lists","version":1,"owner":"…","author"?:"Anna",
 *                   "lists":[{"id":"…","name":"Brunch","description"?:"…","updated":"…","count":2}]},
 *    "features":[{"type":"Feature","id":"<list id>/<place id>","geometry":{…},
 *                 "properties":{"name":"…","category"?:"amenity=cafe","kind"?:"zone","comment"?:"…",
 *                               "status"?:"tried","price_level"?:2,"tags"?:[{"name","color","icon"}],
 *                               "list":"<list id>","list_name":"Brunch","url"?:"https://www.openstreetmap.org/…",
 *                               "_umap_options":{"color":"#EF4444",…}},
 *                 "triangulair"?:{"comment_lang":"fr","comment_tr":{"en":"…"}}}]}
 *
 * The `triangulair` member of a feature (later versions) gives the public comment's language and
 * the author's versions of it in other languages; it is a foreign member so that earlier readers
 * and uMap leave it aside. A community map's page (viewer/community.ts) also puts there its
 * contributors' `reviews` (each with its `fav`, coup de cœur / to test), the counts `favs`, the
 * place's `closure` (`temp` / `closed`) and its `link` (http or https).
 *
 * The file comes from a stranger's link, so it is read defensively and leniently (a display, not
 * an import): bounded sizes, every string cleaned (no control or bidirectional override
 * characters) and cut, colours and icons only in their safe forms, invalid features skipped (and
 * counted) instead of refusing the whole file. Nothing in it is ever interpreted as markup or
 * code: the page shows text only. Another GeoJSON FeatureCollection (not written by TrianguLair)
 * is shown as one list of its features with a name.
 *
 * Since 0.9.0-beta.49 each public list has its own file (the same shape, one list, no author name
 * unless the author switched it on for that list), and `public/lists.geojson` is a manifest
 * (`"version":2`, the hashes of the per-list files in `files`): it carries a list only when the
 * author has one public list; otherwise the page says that the link is out of date (`outdated`).
 *
 * Pure, unit-tested.
 */
import { assertValidGeometry, cleanCommentTr, normalizeLangTag, representativePoint, type PlaceGeometry } from '@triangulair/data';

/** Largest file read (characters of its text); TrianguLair's own files stay far below. */
export const MAX_FILE_CHARS = 10_000_000;
export const MAX_FEATURES = 20_000;
export const MAX_LISTS = 500;
/** Positions in one geometry (a zone's outline). */
export const MAX_POSITIONS = 20_000;
const MAX_TAGS = 16;

const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const ICON_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CATEGORY_RE = /^[a-z0-9_:]{1,64}=[A-Za-z0-9_;:. -]{1,100}$/;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}/;
// C0 controls except tab / line feed / carriage return, DEL and C1 controls, bidi embeddings, overrides and isolates.
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

export interface ViewerTag {
  name: string;
  color?: string;
  icon?: string;
}

export interface ViewerPlace {
  /** Unique within its list (the place id after `<list id>/`, else the feature's position). */
  id: string;
  name: string;
  /** OSM `key=value` category. */
  category?: string;
  kind: 'place' | 'zone';
  geometry: PlaceGeometry;
  lat: number;
  lon: number;
  /** The author's public comment (never a friends-only or "Only me" one: the file has none). */
  comment?: string;
  /** Contributors' reviews (a community map's public page: their pseudonym, comment, date), newest first. */
  reviews?: ViewerReview[];
  /** Its language (BCP-47), when the file says. */
  commentLang?: string;
  /** The author's versions of the comment in other languages. */
  commentTr?: Record<string, string>;
  /** Tag names, colours and icons (only when the author publishes tag names). */
  tags: ViewerTag[];
  /** The main tag's colour from the uMap style, for files without tag names. */
  color?: string;
  status?: 'to_try' | 'tried' | 'favorite';
  priceLevel?: 1 | 2 | 3 | 4;
  /** Postal address and OSM opening hours, when a file carries them (later versions). */
  address?: string;
  hours?: string;
  /** The place's page on openstreetmap.org. */
  osmUrl?: string;
  /** A community map's place: how many contributors said coup de cœur / to test. */
  favs?: { love: number; try: number };
  /** Temporarily closed, or closed for good (a community map's place). */
  closure?: 'temp' | 'closed';
  /** A link to the place (website, Google Maps…; a community map's place), http or https. */
  link?: string;
}

export interface ViewerReview {
  name: string;
  /** Empty for a review that is only an opinion (`fav`). */
  comment: string;
  /** Their coup de cœur / to test. */
  fav?: 'love' | 'try';
  lang?: string;
  /** A suggestion without an account accepted by a moderator: `name` is the visitor's pseudonym. */
  guest?: true;
  /** ISO date. */
  at: string;
}

export interface ViewerList {
  id: string;
  /** Null: a GeoJSON file not written by TrianguLair (the page says "Places"). */
  name: string | null;
  description?: string;
  /** Last change, `YYYY-MM-DD`. */
  updated?: string;
  places: ViewerPlace[];
}

export interface ViewerFile {
  /** The name the author signs with (self-declared). */
  author?: string;
  /** Written by TrianguLair (`triangulair.kind` = "public-lists"). */
  triangulair: boolean;
  lists: ViewerList[];
  /** Features left out because they could not be read. */
  skipped: number;
  /**
   * The author's index-listed manifest (0.9.0-beta.49: one file per list) without a list: a link of
   * an earlier version, which names no list, to someone with several public lists.
   */
  outdated?: boolean;
}

export type ViewerFileProblem = 'tooLarge' | 'notJson' | 'notGeojson';

export class ViewerFileError extends Error {
  constructor(readonly problem: ViewerFileProblem) {
    super(`public file: ${problem}`);
    this.name = 'ViewerFileError';
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A shown string: cleaned, lines kept only where asked, cut to `max`; undefined when empty or not a string. */
function text(v: unknown, max: number, multiline = false): string | undefined {
  if (typeof v !== 'string') return undefined;
  let s = v.slice(0, max * 2).replace(CONTROL_RE, '');
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/[\t\n\r]+/g, ' ');
  s = s.trim();
  if (s.length > max) s = `${s.slice(0, max - 1)}…`;
  return s || undefined;
}

function countPositions(c: unknown, depth: number, budget: { left: number }): boolean {
  if (!Array.isArray(c)) return false;
  if (depth === 0) {
    budget.left -= 1;
    return budget.left >= 0;
  }
  return c.every((x) => countPositions(x, depth - 1, budget));
}

const DEPTH: Record<string, number> = { Point: 0, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };

/** A geometry the map can draw, or null (unknown type, too many positions, out of range). */
function geometry(v: unknown): PlaceGeometry | null {
  if (!isObj(v) || typeof v.type !== 'string' || !(v.type in DEPTH)) return null;
  if (!countPositions(v.coordinates, DEPTH[v.type]!, { left: MAX_POSITIONS })) return null;
  const g = { type: v.type, coordinates: v.coordinates } as PlaceGeometry;
  try {
    assertValidGeometry(g);
  } catch {
    return null;
  }
  return g;
}

function tags(v: unknown): ViewerTag[] {
  if (!Array.isArray(v)) return [];
  const out: ViewerTag[] = [];
  for (const t of v.slice(0, MAX_TAGS)) {
    if (!isObj(t)) continue;
    const name = text(t.name, 100);
    if (!name) continue;
    const tag: ViewerTag = { name };
    if (typeof t.color === 'string' && COLOR_RE.test(t.color)) tag.color = t.color.toUpperCase();
    if (typeof t.icon === 'string' && ICON_RE.test(t.icon)) tag.icon = t.icon;
    out.push(tag);
  }
  return out;
}

function osmUrl(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  return /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d{1,20}$/.test(v) ? v : undefined;
}

function place(f: Record<string, unknown>, fallbackId: string): ViewerPlace | null {
  const props = isObj(f.properties) ? f.properties : {};
  const g = geometry(f.geometry);
  if (!g) return null;
  const name = text(props.name, 300) ?? text(props.title, 300);
  if (!name) return null;
  const { lat, lon } = representativePoint(g);
  const p: ViewerPlace = { id: fallbackId, name, kind: props.kind === 'zone' && g.type !== 'Point' ? 'zone' : 'place', geometry: g, lat, lon, tags: tags(props.tags) };
  if (typeof props.category === 'string' && CATEGORY_RE.test(props.category)) p.category = props.category;
  // The public comment (`description` is its copy for uMap's popups; other files use it alone).
  const comment = text(props.comment, 5000, true) ?? text(props.description, 5000, true);
  if (comment && props.comment_visibility !== 'friends' && props.comment_visibility !== 'private') {
    p.comment = comment;
    const extra = isObj(f.triangulair) ? f.triangulair : {};
    const lang = normalizeLangTag(extra.comment_lang);
    if (lang) p.commentLang = lang;
    const tr: Record<string, string> = {};
    for (const [k, v] of Object.entries(cleanCommentTr(extra.comment_tr))) {
      const shown = text(v, 5000, true);
      if (shown) tr[k] = shown;
    }
    if (Object.keys(tr).length) p.commentTr = tr;
  }
  // Contributors' reviews (a community map's page, viewer/community.ts): a foreign member, text only.
  const extraAll = isObj(f.triangulair) ? f.triangulair : {};
  if (Array.isArray(extraAll.reviews)) {
    const reviews: ViewerReview[] = [];
    for (const r of extraAll.reviews.slice(0, 200)) {
      if (!isObj(r)) continue;
      const comment = text(r.comment, 5000, true);
      const fav = r.fav === 'love' || r.fav === 'try' ? r.fav : undefined;
      if (!comment && !fav) continue;
      const review: ViewerReview = { name: text(r.name, 60) ?? '', comment: comment ?? '', at: typeof r.at === 'string' && ISO_DAY_RE.test(r.at) ? r.at.slice(0, 30) : '' };
      if (fav) review.fav = fav;
      const lang = normalizeLangTag(r.lang);
      if (lang) review.lang = lang;
      if (r.guest === true) review.guest = true;
      reviews.push(review);
    }
    if (reviews.length) p.reviews = reviews;
  }
  const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? Math.min(v, 1_000_000) : 0);
  if (isObj(extraAll.favs) && (count(extraAll.favs.love) || count(extraAll.favs.try))) p.favs = { love: count(extraAll.favs.love), try: count(extraAll.favs.try) };
  if (extraAll.closure === 'temp' || extraAll.closure === 'closed') p.closure = extraAll.closure;
  const link = text(extraAll.link, 500);
  if (link && /^https?:\/\/[^\s]+$/i.test(link)) p.link = link;
  const umap = isObj(props._umap_options) ? props._umap_options : null;
  if (umap && typeof umap.color === 'string' && COLOR_RE.test(umap.color)) p.color = umap.color.toUpperCase();
  if (props.status === 'to_try' || props.status === 'tried' || props.status === 'favorite') p.status = props.status;
  if (props.price_level === 1 || props.price_level === 2 || props.price_level === 3 || props.price_level === 4) p.priceLevel = props.price_level;
  const address = text(props.address, 300);
  if (address) p.address = address;
  const hours = text(props.opening_hours, 300);
  if (hours) p.hours = hours;
  const url = osmUrl(props.url);
  if (url) p.osmUrl = url;
  return p;
}

/** Parses the text of a public lists file. Throws ViewerFileError when it is not a GeoJSON FeatureCollection. */
export function parseViewerFile(body: string): ViewerFile {
  if (body.length > MAX_FILE_CHARS) throw new ViewerFileError('tooLarge');
  let doc: unknown;
  try {
    doc = JSON.parse(body.charCodeAt(0) === 0xfeff ? body.slice(1) : body);
  } catch {
    throw new ViewerFileError('notJson');
  }
  if (!isObj(doc) || doc.type !== 'FeatureCollection' || !Array.isArray(doc.features)) throw new ViewerFileError('notGeojson');
  if (doc.features.length > MAX_FEATURES) throw new ViewerFileError('tooLarge');
  const meta = isObj(doc.triangulair) && doc.triangulair.kind === 'public-lists' ? doc.triangulair : null;
  const out: ViewerFile = { triangulair: !!meta, lists: [], skipped: 0 };
  const author = meta ? text(meta.author, 100) : undefined;
  if (author) out.author = author;
  if (meta && meta.version === 2 && Array.isArray(meta.files) && doc.features.length === 0 && !(Array.isArray(meta.lists) && meta.lists.length)) out.outdated = true;

  const byId = new Map<string, ViewerList>();
  const seen = new Map<string, Set<string>>();
  const addList = (id: string, name: string | null, extra: Partial<ViewerList> = {}): ViewerList | null => {
    const had = byId.get(id);
    if (had) return had;
    if (byId.size >= MAX_LISTS) return null;
    const l: ViewerList = { id, name, places: [], ...extra };
    byId.set(id, l);
    seen.set(id, new Set());
    out.lists.push(l);
    return l;
  };
  if (meta && Array.isArray(meta.lists)) {
    for (const m of meta.lists) {
      if (!isObj(m) || typeof m.id !== 'string' || !m.id || m.id.length > 64) continue;
      const extra: Partial<ViewerList> = {};
      const description = text(m.description, 4000, true);
      if (description) extra.description = description;
      if (typeof m.updated === 'string' && ISO_DAY_RE.test(m.updated)) extra.updated = m.updated.slice(0, 10);
      addList(m.id, text(m.name, 200) ?? '', extra);
    }
  }

  doc.features.forEach((raw, i) => {
    if (!isObj(raw)) {
      out.skipped++;
      return;
    }
    const props = isObj(raw.properties) ? raw.properties : {};
    const listId = typeof props.list === 'string' && props.list && props.list.length <= 64 ? props.list : '';
    const list = byId.get(listId) ?? (listId ? addList(listId, text(props.list_name, 200) ?? '') : addList('', null));
    const fid = typeof raw.id === 'string' ? raw.id : typeof raw.id === 'number' ? String(raw.id) : '';
    const own = listId && fid.startsWith(`${listId}/`) ? fid.slice(listId.length + 1) : fid;
    const p = list ? place(raw, own && own.length <= 200 ? own : `#${i}`) : null;
    if (!list || !p) {
      out.skipped++;
      return;
    }
    const ids = seen.get(list.id)!;
    if (ids.has(p.id)) p.id = `${p.id}#${i}`;
    ids.add(p.id);
    list.places.push(p);
  });
  return out;
}
