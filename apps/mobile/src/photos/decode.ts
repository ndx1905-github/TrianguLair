/**
 * How the web build decodes a picked photo (the order of the browser's decoders, and the sizes it
 * scales through), kept apart from the DOM so it can be tested.
 *
 * Why (photos from an iPhone, in Safari or the Home Screen web app): iOS Safari refuses a canvas,
 * and an ImageBitmap, larger than 16.7 MP (4,096 × 4,096 px). Recent iPhones take 24 MP and 48 MP
 * photos (5,712 × 4,284, 8,064 × 6,048), so `createImageBitmap(file)` failed on them and the card
 * said "This image cannot be read". An `<img>` element has no such limit: it decodes the photo (with
 * its EXIF orientation), then it is drawn down in steps, each canvas within the limit. HEIC (the
 * iPhone's default format, given as is from the Files app or when iOS does not convert it) is read
 * the same way where the browser can (Safari 17 and later); elsewhere it is refused with a precise
 * message.
 */
import { MAX_PHOTO_SIDE } from '@triangulair/sync';

import { PhotoProcessError } from './pick.types';

/** iOS Safari's largest canvas (and ImageBitmap): 4,096 × 4,096 px. Kept for every browser. */
export const MAX_CANVAS_AREA = 4096 * 4096;

export type DecoderName = 'bitmap-oriented' | 'bitmap' | 'element';

/**
 * The decoders to try, in order. A photo known to be above the canvas limit goes to the `<img>`
 * element first (iOS cannot make an ImageBitmap that large; other browsers then still try one).
 */
export function decoderOrder(size: { width: number; height: number } | null): DecoderName[] {
  if (size && size.width * size.height > MAX_CANVAS_AREA) return ['element', 'bitmap-oriented', 'bitmap'];
  return ['bitmap-oriented', 'bitmap', 'element'];
}

export interface Decoded<S> {
  source: S;
  width: number;
  height: number;
  /** Frees what the decoder holds (an ImageBitmap's pixels, an object URL). */
  release(): void;
}

/** Tries each decoder in order; the first that gives a picture of a real size wins. */
export async function decodeWith<S>(
  order: readonly DecoderName[],
  decoders: Record<DecoderName, () => Promise<Decoded<S>>>,
  opts: { heic: boolean },
): Promise<Decoded<S> & { via: DecoderName }> {
  for (const name of order) {
    try {
      const d = await decoders[name]();
      if (d.width > 0 && d.height > 0) return { ...d, via: name };
      d.release();
    } catch {
      // next decoder
    }
  }
  throw new PhotoProcessError(opts.heic ? 'heic' : 'format', opts.heic ? 'HEIC photos cannot be read by this browser' : 'not an image this browser can read');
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
