/**
 * Web (test build and the installable web app): a file input (`capture` on phones for the camera),
 * then a canvas. The file is read once (`bytesOf`), its format sniffed from its bytes (iOS may give
 * an empty or a wrong type: a HEIC named .jpg, a JPEG named .heic), then decoded by the first of
 * the browser's decoders that can (decode.ts: an ImageBitmap decoded straight at the encoder's size,
 * an ImageBitmap with its EXIF orientation applied, one without options, an `<img>` element),
 * drawn down in halving steps (each canvas within iOS Safari's 16.7 MP limit) to about 1,600 px,
 * and encoded in AVIF when the browser writes it, else WebP, else JPEG (Safari: JPEG; the types are
 * probed once on a 1 px canvas, so Safari does not encode a PNG for nothing); the thumbnail uses
 * the same format. Both are made to fit the format caps (`encodeToFit`: smaller quality, then
 * smaller size; never refused for their size). A canvas writes no metadata; the sync package strips
 * and checks again (`Photos.add`).
 *
 * Hardening for iOS (the Home Screen web app has little memory): every ImageBitmap is closed, every
 * object URL revoked and every canvas emptied as soon as it is drawn from; a decoder that does not
 * answer is given up after 30 s; a canvas that comes out blank (what iOS does when its canvas memory
 * runs out) counts as a failure of that decoder, and the next one is tried; `toBlob` giving nothing
 * is retried with `toDataURL`. OffscreenCanvas is not used: the work happens on the page, where a
 * canvas element always exists (and Safari's OffscreenCanvas is recent).
 *
 * When nothing works, a JPEG or WebP photo already within the format caps is stored as it is,
 * cleaned at the byte level (asis.ts); a HEIC photo gets the precise HEIC message; anything else
 * the error, with the step that failed (`PhotoProcessError.step`, shown in the card's "Details").
 *
 * Where and when the photo was taken is read from the original's EXIF (`photoMeta`) before it is
 * re-encoded; the card keeps it only when that is at the place (location.ts). Never fatal: an EXIF
 * block this reader does not understand gives no position.
 */
import { MAX_PHOTO_BYTES, MAX_PHOTO_SIDE, MAX_THUMB_BYTES, MAX_THUMB_SIDE, type PhotoInput } from '@triangulair/sync';

import { storeAsIs } from './asis';
import { decodeWith, decoderOrder, encoderTypes, errorText, looksBlank, resizeWidthFor, stepSizes, type Decoded, type DecoderName } from './decode';
import { headerSize, isHeic, mimeFor, readPhotoMeta, sniffFormat, type PhotoMeta } from './location';
import { encodeToFit, fitSize, fromBase64, type QualitySpec } from './model';
import { PhotoProcessError, type Picked, type PickSource, type Processed } from './pick.types';

export function pickImage(from: PickSource): Promise<Picked | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (from === 'camera') input.setAttribute('capture', 'environment');
    input.style.display = 'none';
    input.setAttribute('data-testid', 'photo-file-input');
    let done = false;
    const finish = (v: Picked | null) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(v);
    };
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      finish(f ? { uri: '', width: 0, height: 0, file: f } : null);
    });
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

/** The file's bytes, read once for the EXIF reader and the decoders (a 48 MP photo is 5–15 MB). */
const read = new WeakMap<Blob, Promise<Uint8Array>>();

async function bytesOf(p: Picked): Promise<Uint8Array> {
  try {
    const src = p.file ?? (await (await fetch(p.uri)).blob());
    let r = read.get(src);
    if (!r) {
      r = src.arrayBuffer().then((b) => new Uint8Array(b));
      read.set(src, r);
    }
    return await r;
  } catch (e) {
    // iOS: a photo still in iCloud, or a file that went away (NotReadableError).
    throw new PhotoProcessError('read', errorText(e), 'read');
  }
}

/** Where and when the picked photo was taken (its EXIF), null when it does not say. Never throws. */
export async function photoMeta(p: Picked): Promise<PhotoMeta | null> {
  if (p.meta !== undefined) return p.meta;
  try {
    return readPhotoMeta(await bytesOf(p));
  } catch {
    return null;
  }
}

/** The first bytes of the picked file (the card's "Details"), null when they cannot be read. */
export async function pickedHead(p: Picked): Promise<Uint8Array | null> {
  try {
    const src = p.file;
    if (!src) return null;
    return new Uint8Array(await src.slice(0, 64).arrayBuffer());
  } catch {
    return null;
  }
}

type Source = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

const isTypeError = (e: unknown) => e instanceof TypeError || (e instanceof Error && e.name === 'TypeError');

function viaBitmap(blob: Blob, oriented: boolean): () => Promise<Decoded<Source>> {
  return async () => {
    const bmp = oriented ? await createImageBitmap(blob, { imageOrientation: 'from-image' }) : await createImageBitmap(blob);
    return { source: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close() };
  };
}

/** Decoded straight at a reduced size: the full-size picture never exists (iOS refuses it above 16.7 MP). */
function viaResizedBitmap(blob: Blob, resizeWidth: number): () => Promise<Decoded<Source>> {
  return async () => {
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(blob, { resizeWidth, resizeQuality: 'high', imageOrientation: 'from-image' });
    } catch (e) {
      // An option this browser does not know: the size alone.
      if (!isTypeError(e)) throw e;
      bmp = await createImageBitmap(blob, { resizeWidth });
    }
    return { source: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close() };
  };
}

function viaElement(blob: Blob): () => Promise<Decoded<Source>> {
  return () =>
    new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.decoding = 'async';
      const release = () => {
        img.onload = null;
        img.onerror = null;
        img.removeAttribute('src');
        URL.revokeObjectURL(url);
      };
      img.onerror = () => {
        release();
        reject(new Error('the image element could not load it'));
      };
      img.onload = () => {
        const ok = () => resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, release });
        // decode(): the pixels are ready before the first draw (Safari may draw nothing otherwise).
        // Safari's decode() can reject a very large image that did load: it is then decoded when
        // drawn (a blank result is caught there).
        if (typeof img.decode !== 'function') return ok();
        img.decode().then(ok, (e: unknown) => {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) ok();
          else {
            release();
            reject(e instanceof Error ? e : new Error('decode() failed'));
          }
        });
      };
      img.src = url;
    });
}

function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

/** Frees a canvas's memory at once (iOS counts it against a small total until it is collected). */
function drop(c: HTMLCanvasElement): void {
  c.width = 0;
  c.height = 0;
}

function drawInto(src: Source, width: number, height: number, opaque: boolean): HTMLCanvasElement {
  const c = canvas(width, height);
  try {
    const ctx = c.getContext('2d');
    // iOS gives no context once its canvas memory is used up.
    if (!ctx) throw new PhotoProcessError('encode', `no 2D context for a ${width} × ${height} canvas`, 'canvas draw');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, width, height);
    if (opaque && looksBlank(width, height, (x, y) => ctx.getImageData(x, y, 1, 1).data[3]!)) {
      throw new PhotoProcessError('encode', `the ${width} × ${height} canvas came out blank`, 'canvas draw');
    }
    return c;
  } catch (e) {
    drop(c);
    if (e instanceof PhotoProcessError) throw e;
    throw new PhotoProcessError('encode', errorText(e), 'canvas draw');
  }
}

/**
 * Decodes the photo and draws it down to the base the encoder works from (at most MAX_PHOTO_SIDE a
 * side), through canvases that each stay within the canvas limit. The decoded original is freed.
 */
async function decodeToBase(bytes: Uint8Array, p: Picked): Promise<HTMLCanvasElement> {
  const fmt = sniffFormat(bytes);
  const name = p.file instanceof File ? p.file.name : undefined;
  const heic = isHeic(bytes, p.file?.type, name);
  // An empty or generic type (iOS, a download) misleads some decoders: give the sniffed one. The
  // file itself when its type is already right (no copy of its bytes).
  const type = mimeFor(fmt) ?? (heic ? 'image/heic' : p.file?.type || '');
  const blob = p.file && p.file.type === type ? p.file : new Blob([bytes as BlobPart], type ? { type } : {});
  const size = headerSize(bytes);
  const width = resizeWidthFor(size);
  const decoders: Partial<Record<DecoderName, () => Promise<Decoded<Source>>>> = { element: viaElement(blob) };
  if (typeof createImageBitmap === 'function') {
    decoders['bitmap-oriented'] = viaBitmap(blob, true);
    decoders.bitmap = viaBitmap(blob, false);
    if (width !== null) decoders['bitmap-resized'] = viaResizedBitmap(blob, width);
  }
  // JPEG and HEIC have no transparency: a blank canvas means the draw failed.
  const opaque = fmt === 'jpeg' || fmt === 'heic';
  const { value } = await decodeWith(
    decoderOrder(size),
    decoders,
    (d) => {
      let src: Source = d.source;
      try {
        for (const s of stepSizes(d.width, d.height, MAX_PHOTO_SIDE)) {
          const next = drawInto(src, s.width, s.height, opaque);
          if (src instanceof HTMLCanvasElement) drop(src);
          src = next;
        }
        // Small already: copied to a canvas so the decoder's copy can be freed.
        return src instanceof HTMLCanvasElement ? src : drawInto(src, d.width, d.height, opaque);
      } catch (e) {
        if (src instanceof HTMLCanvasElement) drop(src);
        throw e;
      }
    },
    { heic },
  );
  return value;
}

let probed: string[] | null = null;

/** The types this browser's canvas really encodes, best first (JPEG always last). */
function typesToTry(): string[] {
  if (probed) return probed;
  const c = canvas(1, 1);
  try {
    probed = encoderTypes((t) => c.toDataURL(t).startsWith(`data:${t}`));
  } catch {
    probed = ['image/jpeg'];
  } finally {
    drop(c);
  }
  return probed;
}

/** The canvas encoded in `type`, null when the browser gives nothing in that type. */
async function encodeCanvas(c: HTMLCanvasElement, type: string, quality: number): Promise<Uint8Array | null> {
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      c.toBlob(resolve, type, quality);
    } catch {
      resolve(null);
    }
  });
  // A browser that cannot encode a type silently falls back to PNG: check what came out.
  if (blob && blob.type === type) return new Uint8Array(await blob.arrayBuffer());
  if (blob) return null;
  // toBlob gave nothing (memory pressure on iOS): the same through a data URL.
  try {
    const url = c.toDataURL(type, quality);
    const head = `data:${type};base64,`;
    return url.startsWith(head) ? fromBase64(url.slice(head.length)) : null;
  } catch {
    return null;
  }
}

async function draw(base: HTMLCanvasElement, side: number, quality: number, types: readonly string[]): Promise<{ bytes: Uint8Array; type: string; width: number; height: number }> {
  const { width, height } = fitSize(base.width, base.height, side);
  const c = drawInto(base, width, height, false);
  try {
    for (const type of types) {
      const bytes = await encodeCanvas(c, type, quality);
      if (bytes) return { bytes, type, width, height };
    }
  } finally {
    drop(c);
  }
  throw new PhotoProcessError('encode', `the canvas gave no ${types.join(', ')} image (${width} × ${height})`, 'toBlob');
}

async function encodeBoth(base: HTMLCanvasElement, q: QualitySpec): Promise<PhotoInput> {
  let types: readonly string[] = typesToTry();
  try {
    const full = await encodeToFit(
      async (side, quality) => {
        const out = await draw(base, side, quality, types);
        types = [out.type]; // the format the browser could encode, kept for the next tries and the thumbnail
        return out;
      },
      { side: q.side, quality: q.quality, maxSide: MAX_PHOTO_SIDE, maxBytes: MAX_PHOTO_BYTES },
    );
    const thumb = await encodeToFit((side, quality) => draw(base, side, quality, [full.type]), {
      side: q.thumbSide,
      quality: q.thumbQuality,
      maxSide: MAX_THUMB_SIDE,
      maxBytes: MAX_THUMB_BYTES,
    });
    return { full: full.bytes, thumb: thumb.bytes, width: full.width, height: full.height };
  } catch (e) {
    if (e instanceof PhotoProcessError) throw e;
    throw new PhotoProcessError('encode', errorText(e), 'encode');
  }
}

export async function processImage(p: Picked, q: QualitySpec): Promise<Processed> {
  const bytes = await bytesOf(p);
  try {
    const base = await decodeToBase(bytes, p);
    try {
      return await encodeBoth(base, q);
    } finally {
      drop(base);
    }
  } catch (e) {
    const err = e instanceof PhotoProcessError ? e : new PhotoProcessError('format', errorText(e), 'sniff');
    // Last resort: a JPEG or WebP within the caps is stored as it is (cleaned). Never a HEIC.
    if (err.code !== 'heic' && err.code !== 'read') {
      const kept = storeAsIs(bytes);
      if (kept) return { ...kept, fallback: { step: err.step, error: err.message } };
    }
    throw err;
  }
}

/** A photo downloaded during an import (`Picked` from its bytes), processed like a picked one. */
export async function processDownloaded(bytes: Uint8Array, mime: string | undefined, q: QualitySpec): Promise<Processed> {
  const file = new Blob([bytes as BlobPart], mime ? { type: mime } : {});
  return processImage({ uri: '', width: 0, height: 0, file }, q);
}
