/**
 * Photos of a place from Wikimedia Commons, only those explicitly tied to the
 * OSM object: a `wikimedia_commons=File:…` tag, or the image (P18) of the
 * Wikidata item its `wikidata` tag names. Nothing else: `image=` values are
 * often street-level pictures (Mapillary, Panoramax, KartaView) or the
 * business's own copyrighted photos, and the files of a Commons category may
 * show anything around the place. A place without such a tag gets no request.
 *
 * Wikimedia API etiquette: identifying User-Agent (Api-User-Agent in
 * browsers), serial requests, `origin=*` for anonymous CORS, few requests
 * (one per kind, titles batched).
 */
import { BadResponseError } from '../errors.ts';
import type { HttpClient } from '../http/client.ts';
import type { OsmTags, RequestOptions } from '../types.ts';
import { type Photo, type PhotoLicense, attributionLine, htmlToText } from './types.ts';

export interface CommonsRefs {
  /** File titles from `wikimedia_commons`, normalized ("File:Name with spaces.jpg"), in tag order. */
  files: string[];
  wikidata?: string;
}

/** Normalizes a Commons title: decoding, underscores, "File:" namespace, first letter uppercase. */
export function normalizeCommonsTitle(name: string, ns: 'File' | 'Category'): string | null {
  let s = name.trim();
  try {
    s = decodeURIComponent(s);
  } catch {
    // keep as is
  }
  s = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(File|Image|Category)\s*:\s*/i, '');
  if (!s || /[#<>[\]|{}]/.test(s)) return null;
  return `${ns}:${s[0]!.toUpperCase()}${s.slice(1)}`;
}

/**
 * The Commons references of a place: `wikimedia_commons` files (a category is
 * not a photo of the place) and the `wikidata` item. `image` is never read.
 */
export function parseCommonsRefs(tags: OsmTags): CommonsRefs {
  const files: string[] = [];
  for (const v of (tags.wikimedia_commons ?? '').split(';')) {
    const s = v.trim();
    if (!/^(File|Image):/i.test(s)) continue;
    const t = normalizeCommonsTitle(s, 'File');
    if (t && !files.includes(t)) files.push(t);
  }
  const refs: CommonsRefs = { files };
  const qid = tags.wikidata?.trim();
  if (qid && /^Q\d+$/.test(qid)) refs.wikidata = qid;
  return refs;
}

/** Whether a place has a tag that ties Commons photos to it (no tag: no request). */
export function hasCommonsRefs(tags: OsmTags): boolean {
  const r = parseCommonsRefs(tags);
  return r.files.length > 0 || !!r.wikidata;
}

// ---------------------------------------------------------------------------

interface ExtMeta {
  [k: string]: { value?: string } | undefined;
}

interface ImageInfo {
  url?: string;
  descriptionurl?: string;
  thumburl?: string;
  thumbwidth?: number;
  thumbheight?: number;
  width?: number;
  height?: number;
  mime?: string;
  extmetadata?: ExtMeta;
}

interface QueryPage {
  title: string;
  missing?: boolean;
  invalid?: boolean;
  imageinfo?: ImageInfo[];
}

interface QueryResponse {
  query?: { pages?: QueryPage[]; normalized?: { from: string; to: string }[] };
  error?: { code: string; info: string };
  continue?: Record<string, string>;
}

interface WbEntities {
  entities?: Record<
    string,
    {
      missing?: string;
      claims?: Record<string, Array<{ rank?: string; mainsnak?: { snaktype?: string; datavalue?: { value?: unknown } } }>>;
    }
  >;
}

const IMAGE_MIME = /^image\/(jpeg|png|webp|gif|tiff|svg\+xml)$/;
const EXT_FILTER = 'Artist|LicenseShortName|LicenseUrl|AttributionRequired|DateTimeOriginal|Copyrighted|UsageTerms';

export function commonsLicense(meta: ExtMeta | undefined): PhotoLicense | null {
  const name = htmlToText(meta?.LicenseShortName?.value) ?? htmlToText(meta?.UsageTerms?.value);
  if (!name) return null;
  const url = meta?.LicenseUrl?.value?.trim();
  const attr = meta?.AttributionRequired?.value;
  const pd = /public domain|^pd\b|cc0/i.test(name);
  const lic: PhotoLicense = { name, attributionRequired: attr === undefined ? !pd : attr !== 'false' };
  if (url) lic.url = url.startsWith('//') ? `https:${url}` : url;
  return lic;
}

function isoDate(v: string | undefined): string | undefined {
  const t = htmlToText(v);
  if (!t) return undefined;
  const m = /^(\d{4})[-:](\d{2})[-:](\d{2})/.exec(t);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
}

/** Converts an imageinfo page into a Photo (null without image, mime or license). */
export function photoFromCommonsPage(page: QueryPage, origin: Photo['origin'] = 'osm'): Photo | null {
  const info = page.imageinfo?.[0];
  if (page.missing || page.invalid || !info?.url || !info.descriptionurl) return null;
  if (info.mime && !IMAGE_MIME.test(info.mime)) return null;
  const license = commonsLicense(info.extmetadata);
  if (!license) return null;
  const author = htmlToText(info.extmetadata?.Artist?.value);
  const photo: Photo = {
    source: 'wikimedia_commons',
    id: page.title,
    url: info.thumburl ?? info.url,
    fullUrl: info.url,
    thumbnailUrl: info.thumburl ?? info.url,
    pageUrl: info.descriptionurl,
    license,
    attribution: attributionLine({ ...(author ? { author } : {}), license }, 'Wikimedia Commons'),
    origin,
  };
  const w = info.thumbwidth ?? info.width;
  const h = info.thumbheight ?? info.height;
  if (w) photo.width = w;
  if (h) photo.height = h;
  if (author) photo.author = author;
  const date = isoDate(info.extmetadata?.DateTimeOriginal?.value);
  if (date) photo.capturedAt = date;
  return photo;
}

export interface CommonsClientOptions {
  http: HttpClient;
  commonsApi: string;
  wikidataApi: string;
  /** Default 30 days: file metadata rarely changes. */
  ttlMs?: number;
}

export interface CommonsPhotoOptions extends RequestOptions {
  /** Maximum photos. Default 5. */
  limit?: number;
  /** Width of the display image. Default 800. */
  width?: number;
}

export class CommonsClient {
  private readonly ttlMs: number;
  constructor(private readonly o: CommonsClientOptions) {
    this.ttlMs = o.ttlMs ?? 30 * 24 * 3600_000;
  }

  private params(extra: Record<string, string>, width: number): URLSearchParams {
    return new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      origin: '*',
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: String(width),
      iiextmetadatafilter: EXT_FILTER,
      ...extra,
    });
  }

  private async query(params: URLSearchParams, opts: RequestOptions): Promise<QueryResponse> {
    const r = await this.o.http.getJson<QueryResponse>(
      { service: 'commons', url: `${this.o.commonsApi}?${params}`, ttlMs: this.ttlMs },
      opts,
    );
    if (r.error) throw new BadResponseError(`Commons API error ${r.error.code}: ${r.error.info}`);
    return r;
  }

  /** Photos for file titles, in the given order (max 50 titles per call, as the API allows). */
  async files(titles: string[], opts: CommonsPhotoOptions & { origins?: ReadonlyMap<string, Photo['origin']> } = {}): Promise<Photo[]> {
    const list = titles.slice(0, 50);
    if (list.length === 0) return [];
    const r = await this.query(this.params({ titles: list.join('|') }, opts.width ?? 800), opts);
    const byTitle = new Map((r.query?.pages ?? []).map((p) => [p.title, p]));
    const renamed = new Map((r.query?.normalized ?? []).map((n) => [n.from, n.to]));
    const out: Photo[] = [];
    for (const t of list) {
      const page = byTitle.get(renamed.get(t) ?? t);
      const photo = page ? photoFromCommonsPage(page, opts.origins?.get(t) ?? 'osm') : null;
      if (photo) out.push(photo);
    }
    return out;
  }

  /** The image(s) (P18) of a Wikidata item: a picture of the item itself. */
  async wikidataMedia(qid: string, opts: RequestOptions = {}): Promise<{ files: string[] }> {
    const params = new URLSearchParams({ action: 'wbgetentities', ids: qid, props: 'claims', format: 'json', origin: '*' });
    const r = await this.o.http.getJson<WbEntities>(
      { service: 'wikidata', url: `${this.o.wikidataApi}?${params}`, ttlMs: this.ttlMs },
      opts,
    );
    const claims = r.entities?.[qid]?.claims ?? {};
    const values = (prop: string) => {
      const list = (claims[prop] ?? []).filter((c) => c.rank !== 'deprecated' && c.mainsnak?.snaktype === 'value');
      const preferred = list.filter((c) => c.rank === 'preferred');
      return (preferred.length ? preferred : list)
        .map((c) => c.mainsnak?.datavalue?.value)
        .filter((v): v is string => typeof v === 'string');
    };
    return {
      files: values('P18')
        .map((f) => normalizeCommonsTitle(f, 'File'))
        .filter((t): t is string => !!t),
    };
  }

  /**
   * Photos of a place from its tags: its `wikimedia_commons` files first, then
   * the Wikidata item's image. A place without either gets no request.
   */
  async photosFor(tags: OsmTags, opts: CommonsPhotoOptions = {}): Promise<Photo[]> {
    const limit = opts.limit ?? 5;
    const refs = parseCommonsRefs(tags);
    const files = [...refs.files];
    const origins = new Map<string, Photo['origin']>(files.map((f) => [f, 'osm']));
    if (refs.wikidata && files.length < limit) {
      const wd = await this.wikidataMedia(refs.wikidata, opts);
      for (const f of wd.files) {
        if (files.includes(f)) continue;
        files.push(f);
        origins.set(f, 'wikidata');
      }
    }
    return this.files(files.slice(0, limit), { ...opts, origins });
  }
}
