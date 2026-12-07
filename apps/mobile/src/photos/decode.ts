/**
 * How the web build decodes a picked photo (the order of the browser's decoders, the sizes it
 * scales through, what went wrong when nothing worked), kept apart from the DOM so it can be tested.
 *
 * Why (photos from an iPhone, in Safari or the Home Screen web app): iOS Safari refuses a canvas,
 * and an ImageBitmap, larger than 16.7 MP (4,096 × 4,096 px). Recent iPhones take 24 MP and 48 MP
 * photos (5,712 × 4,284, 8,064 × 6,048). For such a photo the first decoder asks `createImageBitmap`
 * for a picture already at the encoder's size (`resizeWidth`: the full-size picture is never kept),
 * then an `<img>` element (no such limit) whose picture is drawn down in steps, each canvas within
 * the limit; a smaller photo goes through `createImageBitmap` with its EXIF orientation applied,
 * then without options (a browser that refuses the option throws a TypeError), then the element.
 * Each decoder is tried with the drawing that follows it: a decoder whose picture cannot be drawn
 * (iOS gives a blank canvas, or none, when its canvas memory runs out) gives way to the next one.
 *
 * When nothing works the error names the step that failed (`PhotoStep`) and what each decoder said;
 * the card shows it under the message, with the file's type, extension, size and first bytes
 * (`diagnosticsLine`), and the technical log keeps it. No image content and no position are in it.
 */
import { MAX_PHOTO_SIDE } from '@triangulair/sync';

import { PhotoProcessError, type PhotoStep } from './pick.types';

/** iOS Safari's largest canvas (and ImageBitmap): 4,096 × 4,096 px. Kept for every browser. */
export const MAX_CANVAS_AREA = 4096 * 4096;
/** A decoder that has not answered after this long is given up (the next one is tried). */
export const DECODE_TIMEOUT_MS = 30_000;

export type DecoderName = 'bitmap-resized' | 'bitmap-oriented' | 'bitmap' | 'element';

/** The step a decoder's failure is reported as. */
export const DECODER_STEP: Readonly<Record<DecoderName, PhotoStep>> = {
  'bitmap-resized': 'createImageBitmap',
  'bitmap-oriented': 'createImageBitmap',
  bitmap: 'createImageBitmap',
  element: 'img decode',
};

/**
 * The decoders to try, in order. A photo known to be above the canvas limit is first decoded
 * straight to a reduced size, then by the `<img>` element (iOS cannot make a full-size ImageBitmap
 * that large; other browsers then still try one).
 */
export function decoderOrder(size: { width: number; height: number } | null): DecoderName[] {
  if (size && size.width * size.height > MAX_CANVAS_AREA) return ['bitmap-resized', 'element', 'bitmap-oriented', 'bitmap'];
  return ['bitmap-oriented', 'bitmap', 'element'];
}

/**
 * The width to ask `createImageBitmap` for (`resizeWidth` alone: the height follows the ratio), so
 * that the picture is at most `baseSide` a side; null when the size is unknown or the photo is long
 * and thin. Why the ratio limit: whether the width is the one before or after the EXIF rotation
 * differs between browsers; with a ratio up to 2 the other reading still gives a picture within
 * the canvas limit (the steps then scale it down).
 */
export function resizeWidthFor(size: { width: number; height: number } | null, baseSide = MAX_PHOTO_SIDE): number | null {
  if (!size || !(size.width > 0) || !(size.height > 0)) return null;
  const long = Math.max(size.width, size.height);
  const short = Math.min(size.width, size.height);
  if (long / short > 2) return null;
  const s = Math.min(1, baseSide / long);
  return Math.max(1, Math.round(size.width * s));
}

export interface Decoded<S> {
  source: S;
  width: number;
  height: number;
  /** Frees what the decoder holds (an ImageBitmap's pixels, an object URL). */
  release(): void;
}

/** What one decoder said. */
export interface Attempt {
  decoder: DecoderName;
  step: PhotoStep;
  error: string;
}

/** "TypeError: …" of anything thrown, short (error messages only: never image content). */
export function errorText(e: unknown, max = 160): string {
  let s: string;
  if (e instanceof Error) s = e.message ? `${e.name}: ${e.message}` : e.name;
  else if (e && typeof e === 'object' && 'name' in e) s = String((e as { name: unknown }).name);
  else s = String(e);
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Resolves like `p`, or rejects after `ms`; a result that comes too late is released. */
function withTimeout<S>(p: Promise<Decoded<S>>, ms: number): Promise<Decoded<S>> {
  return new Promise((resolve, reject) => {
    let late = false;
    const t = setTimeout(() => {
      late = true;
      reject(new Error(`no answer after ${Math.round(ms / 1000)} s`));
    }, ms);
    p.then(
      (d) => {
        if (late) d.release();
        else {
          clearTimeout(t);
          resolve(d);
        }
      },
      (e: unknown) => {
        clearTimeout(t);
        if (!late) reject(e);
      },
    );
  });
}

/**
 * Tries each decoder in order with what follows it (`use`: drawing the picture down); the first
 * that gives a picture of a real size that `use` accepts wins. Each decoded picture is released
 * after `use`. A decoder missing from `decoders` (not available in this browser) is skipped. When
 * none works: PhotoProcessError `heic` (a HEIC photo: the precise message) or `format`, with the
 * step of the last failure and every decoder's error.
 */
export async function decodeWith<S, T>(
  order: readonly DecoderName[],
  decoders: Partial<Record<DecoderName, () => Promise<Decoded<S>>>>,
  use: (d: Decoded<S>, via: DecoderName) => Promise<T> | T,
  opts: { heic: boolean; timeoutMs?: number },
): Promise<{ value: T; via: DecoderName; attempts: Attempt[] }> {
  const attempts: Attempt[] = [];
  for (const name of order) {
    const decode = decoders[name];
    if (!decode) continue;
    let d: Decoded<S>;
    try {
      d = await withTimeout(decode(), opts.timeoutMs ?? DECODE_TIMEOUT_MS);
    } catch (e) {
      attempts.push({ decoder: name, step: DECODER_STEP[name], error: errorText(e) });
      continue;
    }
    try {
      if (!(d.width > 0) || !(d.height > 0)) {
        attempts.push({ decoder: name, step: DECODER_STEP[name], error: 'empty picture' });
        continue;
      }
      return { value: await use(d, name), via: name, attempts };
    } catch (e) {
      attempts.push({ decoder: name, step: e instanceof PhotoProcessError ? e.step : 'canvas draw', error: errorText(e) });
    } finally {
      d.release();
    }
  }
  const last = attempts[attempts.length - 1];
  const detail = attempts.length ? attempts.map((a) => `${a.decoder}: ${a.error}`).join('; ') : 'no decoder available';
  throw new PhotoProcessError(
    opts.heic ? 'heic' : 'format',
    opts.heic ? `HEIC photos cannot be read by this browser (${detail})` : `not an image this browser can read (${detail})`,
    last?.step ?? 'createImageBitmap',
  );
}

/**
 * The canvas sizes a decoded photo goes through before it is encoded: halving steps (a single big
 * reduction looks rough in some browsers and needs the whole picture in one draw), each within
 * MAX_CANVAS_AREA, down to the base the encoder starts from (at most `baseSide` a side, never
 * enlarged). The last size is the base. Empty: the picture is already small enough.
 */
export function stepSizes(width: number, height: number, baseSide = MAX_PHOTO_SIDE, maxArea = MAX_CANVAS_AREA): { width: number; height: number }[] {
  if (!(width > 0) || !(height > 0)) throw new RangeError('bad image size');
  const fit = (w: number, h: number, side: number) => {
    const s = Math.min(1, side / Math.max(w, h));
    return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
  };
  const out: { width: number; height: number }[] = [];
  let cur = { width, height };
  if (Math.max(width, height) <= baseSide && width * height <= maxArea) return out;
  for (let i = 0; i < 32; i++) {
    let next = { width: Math.max(1, Math.round(cur.width / 2)), height: Math.max(1, Math.round(cur.height / 2)) };
    if (Math.max(next.width, next.height) <= baseSide) {
      out.push(fit(width, height, baseSide));
      return out;
    }
    if (next.width * next.height > maxArea) {
      const s = Math.sqrt(maxArea / (next.width * next.height));
      next = { width: Math.max(1, Math.floor(next.width * s)), height: Math.max(1, Math.floor(next.height * s)) };
    }
    out.push(next);
    cur = next;
  }
  out.push(fit(width, height, baseSide));
  return out;
}

/**
 * The encoder types to try, in order of preference, among those the browser really writes (a
 * browser that cannot encode a type silently gives PNG: Safari for WebP and AVIF). `probe(type)`
 * tells whether it does (a 1 px canvas's `toDataURL`). JPEG is always kept, last.
 */
export function encoderTypes(probe: (type: string) => boolean, wanted: readonly string[] = ['image/avif', 'image/webp', 'image/jpeg']): string[] {
  const out: string[] = [];
  for (const t of wanted) {
    if (t === 'image/jpeg') continue;
    try {
      if (probe(t)) out.push(t);
    } catch {
      // not this one
    }
  }
  out.push('image/jpeg');
  return out;
}

/**
 * Whether a canvas drawn from an opaque photo came out blank (every probed pixel fully
 * transparent): what iOS gives when its canvas memory is exhausted, instead of an error.
 * `alphaAt(x, y)` reads one pixel's alpha.
 */
export function looksBlank(width: number, height: number, alphaAt: (x: number, y: number) => number): boolean {
  const xs = [0.5, 0.25, 0.75, 0.1, 0.9];
  for (const fx of xs) {
    for (const fy of [0.5, 0.25, 0.75]) {
      const a = alphaAt(Math.min(width - 1, Math.floor(width * fx)), Math.min(height - 1, Math.floor(height * fy)));
      if (a !== 0) return false;
    }
  }
  return true;
}

// ------------------------------------------------------------------ diagnostics

/** What the card's "Details" line and the technical log say about a photo that failed. */
export interface PhotoDiagnostics {
  /** The MIME type the platform gave ('' when none). */
  type: string;
  /** The file name's extension, lower case ('' when none): never the name itself. */
  ext: string;
  /** Size in bytes (null: unknown). */
  size: number | null;
  /** The first 16 bytes, hex (the format's magic number). */
  magic: string;
  /** The format sniffed from those bytes. */
  sniffed?: string | null;
  /** Pixel size from the headers, when known. */
  px?: { width: number; height: number } | null;
  step: PhotoStep;
  error: string;
}

export function hexMagic(bytes: Uint8Array | null | undefined, n = 16): string {
  if (!bytes) return '';
  return Array.from(bytes.subarray(0, n), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function extensionOf(name: string | null | undefined): string {
  if (!name) return '';
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name.split(/[?#]/)[0]!);
  return m ? m[1]!.toLowerCase() : '';
}

/** One line, copyable: `type=image/heic ext=heic size=3245678 magic=… step=img decode error=…`. */
export function diagnosticsLine(d: PhotoDiagnostics): string {
  const parts = [
    `type=${d.type || '(empty)'}`,
    `ext=${d.ext || '(none)'}`,
    `size=${d.size ?? '?'}`,
    `magic=${d.magic || '?'}`,
    ...(d.sniffed !== undefined ? [`sniffed=${d.sniffed ?? 'unknown'}`] : []),
    ...(d.px ? [`px=${d.px.width}x${d.px.height}`] : []),
    `step=${d.step}`,
    `error=${d.error.replace(/\s+/g, ' ').slice(0, 400)}`,
  ];
  return parts.join(' ');
}
