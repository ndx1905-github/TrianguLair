/**
 * Web (test build and the installable web app): a file input (`capture` on phones for the camera),
 * then a canvas. The photo is decoded by the first of the browser's decoders that can (decode.ts:
 * `createImageBitmap` with its EXIF orientation applied, or an `<img>` element for photos above iOS
 * Safari's 16.7 MP canvas limit and wherever ImageBitmap fails), drawn down in halving steps (each
 * canvas within that limit) to about 1,600 px, and encoded in AVIF when the browser can, else WebP,
 * else JPEG; the thumbnail uses the same format. Both are made to fit the format caps
 * (`encodeToFit`: smaller quality, then smaller size; never refused for their size). A canvas
 * writes no metadata; the sync package strips and checks again (`Photos.add`).
 *
 * `accept="image/*"` (and no HEIC type in it) lets iOS convert a HEIC photo of the library to JPEG
 * when it hands it over; a HEIC file that still comes (from the Files app) is read where the browser
 * can (Safari 17+), else refused with a precise message (`PhotoProcessError` code `heic`). The type
 * the browser gives may be empty: the format is sniffed from the bytes.
 *
 * Where and when the photo was taken is read from the original's EXIF (`photoMeta`) before it is
 * re-encoded; the card keeps it only when that is at the place (location.ts).
 */
import { MAX_PHOTO_BYTES, MAX_PHOTO_SIDE, MAX_THUMB_BYTES, MAX_THUMB_SIDE, type PhotoInput } from '@triangulair/sync';

import { decodeWith, decoderOrder, stepSizes, type Decoded } from './decode';
import { headerSize, isHeic, mimeFor, readPhotoMeta, sniffFormat, type PhotoMeta } from './location';
import { encodeToFit, fitSize, type QualitySpec } from './model';
import { PhotoProcessError, type Picked, type PickSource } from './pick.types';

const TYPES = ['image/avif', 'image/webp', 'image/jpeg'] as const;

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

async function bytesOf(p: Picked): Promise<Uint8Array> {
  const src = p.file ?? (await (await fetch(p.uri)).blob());
  return new Uint8Array(await src.arrayBuffer());
}

/** Where and when the picked photo was taken (its EXIF), null when it does not say. */
export async function photoMeta(p: Picked): Promise<PhotoMeta | null> {
  if (p.meta !== undefined) return p.meta;
  try {
    return readPhotoMeta(await bytesOf(p));
  } catch {
    return null;
  }
}

type Source = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

function viaBitmap(blob: Blob, oriented: boolean): () => Promise<Decoded<Source>> {
  return async () => {
    const bmp = oriented ? await createImageBitmap(blob, { imageOrientation: 'from-image' }) : await createImageBitmap(blob);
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
        img.removeAttribute('src');
        URL.revokeObjectURL(url);
      };
      const fail = () => {
        release();
        reject(new Error('the image element could not decode it'));
      };
      img.onerror = fail;
      img.onload = () => {
        // decode(): the pixels are ready before the first draw (Safari draws nothing otherwise).
        const ready = typeof img.decode === 'function' ? img.decode() : Promise.resolve();
        ready.then(
          () => resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, release }),
          fail,
        );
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

function drawInto(src: Source, width: number, height: number): HTMLCanvasElement {
  const c = canvas(width, height);
  const ctx = c.getContext('2d');
  if (!ctx) throw new PhotoProcessError('encode', 'no canvas');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, width, height);
  return c;
}

/**
 * Decodes the photo and draws it down to the base the encoder works from (at most MAX_PHOTO_SIDE a
 * side), through canvases that each stay within the canvas limit. The decoded original is freed.
 */
async function decodeToBase(p: Picked): Promise<HTMLCanvasElement> {
  const bytes = await bytesOf(p);
  const fmt = sniffFormat(bytes);
  const name = p.file instanceof File ? p.file.name : undefined;
  const heic = isHeic(bytes, p.file?.type, name);
  // An empty or generic type (iOS, a download) misleads some decoders: give the sniffed one.
  const type = mimeFor(fmt) ?? (heic ? 'image/heic' : p.file?.type || '');
  const blob = new Blob([bytes as BlobPart], type ? { type } : {});
  const d = await decodeWith(
    decoderOrder(headerSize(bytes)),
    { 'bitmap-oriented': viaBitmap(blob, true), bitmap: viaBitmap(blob, false), element: viaElement(blob) },
    { heic },
  );
  try {
    let src: Source = d.source;
    for (const size of stepSizes(d.width, d.height, MAX_PHOTO_SIDE)) {
      const next = drawInto(src, size.width, size.height);
      if (src instanceof HTMLCanvasElement) drop(src);
      src = next;
    }
    // Small already: copied to a canvas so the decoder's copy can be freed.
    return src instanceof HTMLCanvasElement ? src : drawInto(src, d.width, d.height);
  } catch (e) {
    if (e instanceof PhotoProcessError) throw e;
    throw new PhotoProcessError(heic ? 'heic' : 'format', e instanceof Error ? e.message : String(e));
  } finally {
    d.release();
  }
}

function toBlob(c: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob(resolve, type, quality));
}

async function draw(base: HTMLCanvasElement, side: number, quality: number, types: readonly string[]): Promise<{ bytes: Uint8Array; type: string; width: number; height: number }> {
  const { width, height } = fitSize(base.width, base.height, side);
  const c = drawInto(base, width, height);
  try {
    for (const type of types) {
      const blob = await toBlob(c, type, quality);
      // A browser that cannot encode a type silently falls back to PNG: check what came out.
      if (blob && blob.type === type) return { bytes: new Uint8Array(await blob.arrayBuffer()), type, width, height };
    }
  } finally {
    drop(c);
  }
  throw new PhotoProcessError('encode', 'this browser cannot encode WebP, AVIF or JPEG');
}

export async function processImage(p: Picked, q: QualitySpec): Promise<PhotoInput> {
  const base = await decodeToBase(p);
  try {
    let types: readonly string[] = TYPES;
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
  } finally {
    drop(base);
  }
}

/** A photo downloaded during an import (`Picked` from its bytes), processed like a picked one. */
export async function processDownloaded(bytes: Uint8Array, mime: string | undefined, q: QualitySpec): Promise<PhotoInput> {
  const file = new Blob([bytes as BlobPart], mime ? { type: mime } : {});
  return processImage({ uri: '', width: 0, height: 0, file }, q);
}
