/**
 * Where and when a photo was taken, and whether to keep it (pure; both platforms).
 *
 * The photo's own position is useful when it shows the place: it is read from the original before
 * the image is re-encoded (which writes no metadata at all), and kept as structured fields of the
 * media record (`lat`, `lon`, `takenAt`) only when it is within AT_PLACE_M of the place the photo
 * is added to. A photo taken elsewhere (at home, from a screenshot of another place) loses its
 * position, and the card says why. Device details (make, model, serial, software) and every other
 * EXIF field are never kept.
 *
 * - `readPhotoMeta(bytes)`: the GPS position and date from the EXIF of a JPEG (APP1), a HEIC / HEIF /
 *   AVIF (the `Exif` item of its `meta` box), a WebP (`EXIF` chunk) or a PNG (`eXIf` chunk). Bounded
 *   reads only; anything unexpected gives no position.
 * - `metaFromPickerExif(exif)`: the same from expo-image-picker's `exif` (iOS nests `{GPS}` and
 *   `{Exif}`; Android gives flat tags, decimal or `"48/1,51/1,3400/100"`).
 * - `decidePosition(meta, geometry)`: keep (at the place), `far` (with the distance), or `none`.
 */
import { geometryBBox, haversineM, type PlaceGeometry } from '@triangulair/data';

import type { Translator } from '../places/card';

/** A photo is "taken here" within this distance of the place (of its outline, for a zone). */
export const AT_PLACE_M = 300;

export interface PhotoMeta {
  lat?: number;
  lon?: number;
  /** When it was taken (ms since the epoch). */
  takenAt?: number;
}

export type PositionDecision =
  | { kind: 'kept'; lat: number; lon: number; takenAt?: number; distanceM: number }
  | { kind: 'far'; distanceM: number }
  | { kind: 'none' };

/** Distance from a point to a place: to the point itself, or to the box around a zone (0 inside it). */
export function distanceToPlaceM(p: { lat: number; lon: number }, g: PlaceGeometry): number {
  if (g.type === 'Point') return haversineM(p, { lon: g.coordinates[0]!, lat: g.coordinates[1]! });
  const [w, s, e, n] = geometryBBox(g);
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return haversineM(p, { lat: clamp(p.lat, s, n), lon: clamp(p.lon, w, e) });
}

const validPosition = (m: PhotoMeta | null | undefined): m is PhotoMeta & { lat: number; lon: number } =>
  !!m &&
  typeof m.lat === 'number' &&
  typeof m.lon === 'number' &&
  Number.isFinite(m.lat) &&
  Number.isFinite(m.lon) &&
  Math.abs(m.lat) <= 90 &&
  Math.abs(m.lon) <= 180 &&
  // 0,0: a camera without a fix writes it; nobody saves a place in the Gulf of Guinea.
  !(m.lat === 0 && m.lon === 0);

/** Keep the photo's position (and date) only when it was taken at the place. */
export function decidePosition(meta: PhotoMeta | null | undefined, place: PlaceGeometry | null | undefined, maxM = AT_PLACE_M): PositionDecision {
  if (!validPosition(meta) || !place) return { kind: 'none' };
  const distanceM = distanceToPlaceM(meta, place);
  if (!(distanceM <= maxM)) return { kind: 'far', distanceM };
  const ok = typeof meta.takenAt === 'number' && Number.isSafeInteger(meta.takenAt) && meta.takenAt > 0;
  return { kind: 'kept', lat: meta.lat, lon: meta.lon, ...(ok && { takenAt: meta.takenAt }), distanceM };
}

/** "Taken here · 12 Mar 2025" for a photo whose position was kept (null: none kept). */
export function takenHere(tr: Translator, it: { lat?: number | null; takenAt?: number | null }): string | null {
  if (typeof it.lat !== 'number') return null;
  if (typeof it.takenAt !== 'number') return tr.t('photos.takenHereNoDate');
  const date = new Intl.DateTimeFormat(tr.locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(it.takenAt));
  return tr.t('photos.takenHere', { date });
}

// ------------------------------------------------------------------ EXIF in image files

const MAX_IFD_ENTRIES = 512;
const ascii = (b: Uint8Array, o: number, n: number) => (o >= 0 && o + n <= b.length ? String.fromCharCode(...b.subarray(o, o + n)) : '');

/** The position and date in an image's EXIF (null: none found, or a file we do not read). Never throws. */
export function readPhotoMeta(bytes: Uint8Array): PhotoMeta | null {
  try {
    const tiff = exifTiff(bytes);
    return tiff ? parseTiff(tiff) : null;
  } catch {
    return null;
  }
}

/** The TIFF structure of the image's EXIF block (starts with `II*\0` or `MM\0*`). */
function exifTiff(b: Uint8Array): Uint8Array | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return jpegExif(b);
  if (b.length > 12 && ascii(b, 4, 4) === 'ftyp') return heifExif(b);
  if (b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return webpExif(b);
  if (b.length > 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return pngExif(b);
  return null;
}

function tiffAt(b: Uint8Array, o: number): Uint8Array | null {
  if (ascii(b, o, 6) === 'Exif\0\0') o += 6;
  const bo = ascii(b, o, 2);
  return bo === 'II' || bo === 'MM' ? b.subarray(o) : null;
}

function jpegExif(b: Uint8Array): Uint8Array | null {
  let o = 2;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) return null;
    const m = b[o + 1]!;
    if (m === 0xff) {
      o++;
      continue;
    }
    if (m === 0xd9 || m === 0xda) return null; // end of image, start of scan: metadata comes before
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      o += 2;
      continue;
    }
    const len = (b[o + 2]! << 8) | b[o + 3]!;
    if (len < 2) return null;
    if (m === 0xe1 && ascii(b, o + 4, 6) === 'Exif\0\0') return tiffAt(b.subarray(0, Math.min(b.length, o + 2 + len)), o + 4);
    o += 2 + len;
  }
  return null;
}

function webpExif(b: Uint8Array): Uint8Array | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 12;
  while (o + 8 <= b.length) {
    const size = dv.getUint32(o + 4, true);
    if (ascii(b, o, 4) === 'EXIF') return tiffAt(b.subarray(0, Math.min(b.length, o + 8 + size)), o + 8);
    o += 8 + size + (size & 1);
  }
  return null;
}

function pngExif(b: Uint8Array): Uint8Array | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 8;
  while (o + 8 <= b.length) {
    const size = dv.getUint32(o);
    const type = ascii(b, o + 4, 4);
    if (type === 'eXIf') return tiffAt(b.subarray(0, Math.min(b.length, o + 8 + size)), o + 8);
    if (type === 'IDAT' || type === 'IEND') return null;
    o += 12 + size;
  }
  return null;
}

interface Box {
  type: string;
  body: number;
  end: number;
}

function boxes(b: Uint8Array, start: number, end: number): Box[] {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Box[] = [];
  let o = start;
  while (o + 8 <= end && out.length < 4096) {
    let size = dv.getUint32(o);
    let header = 8;
    if (size === 1) {
      if (o + 16 > end) break;
      size = dv.getUint32(o + 8) * 2 ** 32 + dv.getUint32(o + 12);
      header = 16;
    } else if (size === 0) size = end - o;
    if (size < header || o + size > end) break;
    out.push({ type: ascii(b, o + 4, 4), body: o + header, end: o + size });
    o += size;
  }
  return out;
}

/** HEIF / HEIC / AVIF: the `Exif` item (iinf) located by iloc (in the file or in `idat`). */
function heifExif(b: Uint8Array): Uint8Array | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const meta = boxes(b, 0, b.length).find((x) => x.type === 'meta');
  if (!meta) return null;
  const inner = boxes(b, meta.body + 4, meta.end); // meta is a full box
  const iinf = inner.find((x) => x.type === 'iinf');
  const iloc = inner.find((x) => x.type === 'iloc');
  const idat = inner.find((x) => x.type === 'idat');
  if (!iinf || !iloc) return null;
  // The Exif item's id.
  let exifId = -1;
  const iv = b[iinf.body]!;
  for (const infe of boxes(b, iinf.body + 4 + (iv === 0 ? 2 : 4), iinf.end)) {
    if (infe.type !== 'infe') continue;
    const v = b[infe.body]!;
    if (v < 2) continue;
    const id = v === 2 ? dv.getUint16(infe.body + 4) : dv.getUint32(infe.body + 4);
    const typeAt = infe.body + 4 + (v === 2 ? 2 : 4) + 2;
    if (ascii(b, typeAt, 4) === 'Exif') {
      exifId = id;
      break;
    }
  }
  if (exifId < 0) return null;
  // Its extent(s) in iloc.
  let o = iloc.body;
  const v = b[o]!;
  o += 4;
  const sizes = (b[o]! << 8) | b[o + 1]!;
  o += 2;
  const offSize = sizes >> 12;
  const lenSize = (sizes >> 8) & 15;
  const baseSize = (sizes >> 4) & 15;
  const idxSize = v === 1 || v === 2 ? sizes & 15 : 0;
  const read = (n: number): number => {
    if (o + n > iloc.end) throw new RangeError('iloc');
    let x = 0;
    for (let i = 0; i < n; i++) x = x * 256 + b[o + i]!;
    o += n;
    return x;
  };
  const count = v < 2 ? read(2) : read(4);
  for (let i = 0; i < count && i < 4096; i++) {
    const id = v < 2 ? read(2) : read(4);
    const method = v === 1 || v === 2 ? read(2) & 15 : 0;
    read(2); // data_reference_index
    const base = read(baseSize);
    const extents = read(2);
    const parts: [number, number][] = [];
    for (let e = 0; e < extents; e++) {
      if (idxSize) read(idxSize);
      parts.push([base + read(offSize), read(lenSize)]);
    }
    if (id !== exifId) continue;
    if (parts.length !== 1) return null;
    let [start, len] = parts[0]!;
    if (method === 1) {
      if (!idat) return null;
      start += idat.body;
    } else if (method !== 0) return null;
    if (len === 0) len = b.length - start;
    if (start < 0 || start + len > b.length || len < 8) return null;
    const item = b.subarray(start, start + len);
    // The item starts with the offset of the TIFF header after these 4 bytes (often "Exif\0\0" in between).
    const skip = new DataView(item.buffer, item.byteOffset, item.byteLength).getUint32(0);
    return skip + 4 < item.length ? tiffAt(item, 4 + skip) : null;
  }
  return null;
}

interface Ifd {
  get(tag: number): { type: number; count: number; at: number } | undefined;
}

function parseTiff(t: Uint8Array): PhotoMeta | null {
  const le = t[0] === 0x49;
  const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const u16 = (o: number) => dv.getUint16(o, le);
  const u32 = (o: number) => dv.getUint32(o, le);
  if (u16(2) !== 42) return null;
  const ifd = (off: number): Ifd | null => {
    if (off < 8 || off + 2 > t.length) return null;
    const n = u16(off);
    if (n > MAX_IFD_ENTRIES || off + 2 + n * 12 > t.length) return null;
    const map = new Map<number, { type: number; count: number; at: number }>();
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      const type = u16(e + 2);
      const count = u32(e + 4);
      const unit = type === 5 || type === 10 ? 8 : type === 3 ? 2 : type === 4 || type === 9 ? 4 : 1;
      const size = unit * count;
      const at = size <= 4 ? e + 8 : u32(e + 8);
      if (size > 4096 || at + size > t.length) continue;
      map.set(u16(e), { type, count, at });
    }
    return map;
  };
  const str = (d: Ifd | null, tag: number): string | null => {
    const e = d?.get(tag);
    if (!e || e.type !== 2) return null;
    return ascii(t, e.at, e.count).replace(/\0.*$/s, '').trim() || null;
  };
  const rationals = (d: Ifd | null, tag: number, n: number): number[] | null => {
    const e = d?.get(tag);
    if (!e || e.type !== 5 || e.count < n) return null;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const den = u32(e.at + i * 8 + 4);
      if (den === 0) return null;
      out.push(u32(e.at + i * 8) / den);
    }
    return out;
  };
  const pointer = (d: Ifd | null, tag: number): number => {
    const e = d?.get(tag);
    return e && (e.type === 4 || e.type === 13) && e.count === 1 ? u32(e.at) : 0;
  };

  const ifd0 = ifd(u32(4));
  if (!ifd0) return null;
  const exif = ifd(pointer(ifd0, 0x8769));
  const gps = ifd(pointer(ifd0, 0x8825));
  const out: PhotoMeta = {};
  const lat = rationals(gps, 2, 3);
  const lon = rationals(gps, 4, 3);
  if (lat && lon) {
    const dms = (v: number[]) => v[0]! + v[1]! / 60 + v[2]! / 3600;
    out.lat = (str(gps, 1) === 'S' ? -1 : 1) * dms(lat);
    out.lon = (str(gps, 3) === 'W' ? -1 : 1) * dms(lon);
  }
  const gpsTime = rationals(gps, 7, 3);
  const takenAt = exifDate(str(exif, 0x9003) ?? str(ifd0, 0x0132), str(exif, 0x9011), str(gps, 0x1d), gpsTime);
  if (takenAt !== undefined) out.takenAt = takenAt;
  return out.lat !== undefined || out.takenAt !== undefined ? out : null;
}

/** Little helpers on a TIFF block (EXIF): its byte order, IFD0's offset, one IFD's entries. */
function tiffReader(t: Uint8Array) {
  const le = t[0] === 0x49;
  const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const u16 = (o: number) => dv.getUint16(o, le);
  const u32 = (o: number) => dv.getUint32(o, le);
  if (t.length < 8 || u16(2) !== 42) return null;
  /** Entries of the IFD at `off` (tag → type, count, value offset), and the next IFD's offset. */
  const entries = (off: number): { map: Map<number, { type: number; count: number; at: number }>; next: number } | null => {
    if (off < 8 || off + 2 > t.length) return null;
    const n = u16(off);
    if (n > MAX_IFD_ENTRIES || off + 2 + n * 12 + 4 > t.length) return null;
    const map = new Map<number, { type: number; count: number; at: number }>();
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      map.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
    }
    return { map, next: u32(off + 2 + n * 12) };
  };
  return { u16, u32, ifd0: u32(4), entries };
}

/**
 * The EXIF orientation (1 to 8) of a JPEG, HEIC / AVIF, WebP or PNG; null when it says none.
 * Never throws.
 */
export function exifOrientation(bytes: Uint8Array): number | null {
  try {
    const t = exifTiff(bytes);
    const r = t && tiffReader(t);
    const e = r?.entries(r.ifd0)?.map.get(0x0112);
    if (!r || !e || e.type !== 3 || e.count < 1) return null;
    const v = r.u16(e.at);
    return v >= 1 && v <= 8 ? v : null;
  } catch {
    return null;
  }
}

/**
 * The small preview a camera writes in a JPEG's EXIF (IFD1, JPEGInterchangeFormat), as its bytes
 * (a JPEG); null when there is none or it is not a whole JPEG. Never throws.
 */
export function exifThumbnail(bytes: Uint8Array): Uint8Array | null {
  try {
    if (!(bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8)) return null;
    const t = jpegExif(bytes);
    const r = t && tiffReader(t);
    const ifd0 = r?.entries(r.ifd0);
    const ifd1 = r && ifd0 && ifd0.next ? r.entries(ifd0.next) : null;
    const off = ifd1?.map.get(0x0201);
    const len = ifd1?.map.get(0x0202);
    if (!r || !off || !len) return null;
    const at = r.u32(off.at);
    const n = len.type === 3 ? r.u16(len.at) : r.u32(len.at);
    if (n < 4 || at + n > t!.length) return null;
    const out = t!.slice(at, at + n);
    if (out[0] !== 0xff || out[1] !== 0xd8 || out[n - 2] !== 0xff || out[n - 1] !== 0xd9) return null;
    return out;
  } catch {
    return null;
  }
}

/**
 * The date a photo was taken: DateTimeOriginal with its offset (OffsetTimeOriginal), else the GPS
 * date and time (UTC), else DateTimeOriginal as the device's local time.
 */
export function exifDate(original: string | null, offset: string | null, gpsDate: string | null, gpsTime: number[] | null): number | undefined {
  const m = original ? /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(original) : null;
  const o = offset ? /^([+-])(\d{2}):(\d{2})$/.exec(offset) : null;
  const ok = (v: number) => Number.isFinite(v) && v > 0 && v < Date.UTC(2200, 0, 1);
  if (m && o) {
    const sign = o[1] === '-' ? -1 : 1;
    const v = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!) - sign * (+o[2]! * 60 + +o[3]!) * 60_000;
    if (ok(v)) return v;
  }
  const g = gpsDate ? /^(\d{4}):(\d{2}):(\d{2})$/.exec(gpsDate) : null;
  if (g && gpsTime) {
    const v = Date.UTC(+g[1]!, +g[2]! - 1, +g[3]!, Math.floor(gpsTime[0]!), Math.floor(gpsTime[1]!), Math.floor(gpsTime[2]!));
    if (ok(v)) return v;
  }
  if (m) {
    const v = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!).getTime();
    if (ok(v)) return v;
  }
  return undefined;
}

// ------------------------------------------------------------------ expo-image-picker's exif

/** A coordinate as the platforms give it: a number, or "d/1,m/1,s/100" (Android's raw tag). */
function coord(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const parts = v.split(',').map((p) => {
    const [a, b] = p.trim().split('/');
    const n = Number(a);
    const d = b === undefined ? 1 : Number(b);
    return d ? n / d : Number.NaN;
  });
  if (parts.length === 1) return Number.isFinite(parts[0]!) ? parts[0]! : null;
  if (parts.length !== 3 || parts.some((p) => !Number.isFinite(p))) return null;
  return parts[0]! + parts[1]! / 60 + parts[2]! / 3600;
}

const signed = (v: number | null, ref: unknown, neg: string) => (v === null ? null : typeof ref === 'string' && ref.toUpperCase().startsWith(neg) ? -Math.abs(v) : v);

/** Position and date from expo-image-picker's `exif` (iOS: `{GPS}`, `{Exif}`; Android: flat tags). */
export function metaFromPickerExif(exif: Record<string, unknown> | null | undefined): PhotoMeta | null {
  if (!exif || typeof exif !== 'object') return null;
  const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  const g = obj(exif['{GPS}']);
  const e = obj(exif['{Exif}']);
  const s = (v: unknown) => (typeof v === 'string' ? v : null);
  const lat = signed(coord(g.Latitude ?? exif.GPSLatitude), g.LatitudeRef ?? exif.GPSLatitudeRef, 'S');
  const lon = signed(coord(g.Longitude ?? exif.GPSLongitude), g.LongitudeRef ?? exif.GPSLongitudeRef, 'W');
  const time = s(g.TimeStamp ?? exif.GPSTimeStamp);
  const gpsTime = time
    ? time.includes(',')
      ? time.split(',').map((p) => coord(p.trim()) ?? Number.NaN)
      : time.split(':').map(Number)
    : null;
  const takenAt = exifDate(
    s(e.DateTimeOriginal ?? exif.DateTimeOriginal),
    s(e.OffsetTimeOriginal ?? exif.OffsetTimeOriginal),
    s(g.DateStamp ?? exif.GPSDateStamp),
    gpsTime && gpsTime.length === 3 && gpsTime.every(Number.isFinite) ? gpsTime : null,
  );
  const out: PhotoMeta = {};
  if (lat !== null && lon !== null) {
    out.lat = lat;
    out.lon = lon;
  }
  if (takenAt !== undefined) out.takenAt = takenAt;
  return out.lat !== undefined || out.takenAt !== undefined ? out : null;
}

// ------------------------------------------------------------------ what the browser was given

export type SniffedFormat = 'jpeg' | 'png' | 'gif' | 'webp' | 'avif' | 'heic' | 'bmp' | 'tiff' | null;

/** The image format from its first bytes (HEIC / HEIF by their ftyp brands). */
export function sniffFormat(b: Uint8Array): SniffedFormat {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png';
  if (ascii(b, 0, 4) === 'GIF8') return 'gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (ascii(b, 0, 2) === 'BM') return 'bmp';
  if (ascii(b, 0, 4) === 'II*\0' || ascii(b, 0, 4) === 'MM\0*') return 'tiff';
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
    const size = Math.min(b.length, Math.max(16, new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0)), 64);
    const brands: string[] = [ascii(b, 8, 4)];
    for (let o = 16; o + 4 <= size; o += 4) brands.push(ascii(b, o, 4));
    if (brands.some((x) => x === 'avif' || x === 'avis')) return 'avif';
    if (brands.some((x) => ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'mif2'].includes(x))) return 'heic';
  }
  return null;
}

/** HEIC / HEIF by its bytes, its MIME type or its name (iOS may give an empty type). */
export function isHeic(bytes: Uint8Array | null, mime: string | undefined, name: string | undefined): boolean {
  if (bytes && sniffFormat(bytes) === 'heic') return true;
  if (mime && /^image\/hei[cf](-sequence)?$/i.test(mime)) return true;
  return !!name && /\.hei[cf]$/i.test(name) && !(bytes && sniffFormat(bytes));
}

/** The MIME type to give the browser's decoder for these bytes (an empty or wrong type misleads some). */
export function mimeFor(f: SniffedFormat): string | null {
  return f === 'heic' ? 'image/heic' : f ? `image/${f}` : null;
}

/** Pixel size from the headers (JPEG frame, PNG IHDR, HEIC / AVIF `ispe`: the largest), null if unknown. */
export function headerSize(b: Uint8Array): { width: number; height: number } | null {
  try {
    const f = sniffFormat(b);
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (f === 'png' && b.length >= 24) return { width: dv.getUint32(16), height: dv.getUint32(20) };
    if (f === 'jpeg') {
      let o = 2;
      while (o + 9 < b.length) {
        if (b[o] !== 0xff) return null;
        const m = b[o + 1]!;
        if (m === 0xff) {
          o++;
          continue;
        }
        if (m === 0xd9 || m === 0xda) return null;
        if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
          o += 2;
          continue;
        }
        const len = dv.getUint16(o + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: dv.getUint16(o + 5), width: dv.getUint16(o + 7) };
        o += 2 + len;
      }
      return null;
    }
    if (f === 'heic' || f === 'avif') {
      const meta = boxes(b, 0, b.length).find((x) => x.type === 'meta');
      const iprp = meta && boxes(b, meta.body + 4, meta.end).find((x) => x.type === 'iprp');
      const ipco = iprp && boxes(b, iprp.body, iprp.end).find((x) => x.type === 'ipco');
      let width = 0;
      let height = 0;
      for (const p of ipco ? boxes(b, ipco.body, ipco.end) : []) {
        if (p.type !== 'ispe' || p.end - p.body < 12) continue;
        width = Math.max(width, dv.getUint32(p.body + 4));
        height = Math.max(height, dv.getUint32(p.body + 8));
      }
      return width && height ? { width, height } : null;
    }
  } catch {
    // unknown
  }
  return null;
}
