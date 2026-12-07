/**
 * Last resort when the browser can decode or re-encode nothing (pure; tested on bytes): a photo that
 * is already within the format caps is stored as it is, rather than refused.
 *
 * - JPEG: its metadata is removed at the byte level (every APPn segment but the JFIF header and an
 *   ICC colour profile, comments, what follows the end of the image: `stripImageMetadata`), and its
 *   EXIF orientation is written back as a bare orientation block (`jpegOrientationSegment`, the
 *   only Exif the sync layer keeps), so it is shown the right way up. The thumbnail is the image
 *   itself when it is small enough, else the preview the camera wrote in its EXIF (cleaned the same
 *   way).
 * - WebP: its EXIF and XMP chunks are removed; only without a rotation (WebP has no other way to
 *   keep one), and when it is small enough to be its own thumbnail.
 * - PNG and anything else: never (friends' apps accept WebP, AVIF and JPEG only). HEIC: never (the
 *   card gives the precise HEIC message).
 *
 * "Within the caps": at most MAX_PHOTO_SIDE px a side and MAX_PHOTO_BYTES once cleaned (the
 * thumbnail: MAX_THUMB_SIDE, MAX_THUMB_BYTES), the sizes friends' apps accept.
 */
import {
  MAX_PHOTO_BYTES,
  MAX_PHOTO_SIDE,
  MAX_THUMB_BYTES,
  MAX_THUMB_SIDE,
  checkImage,
  jpegOrientationSegment,
  sniffImage,
  stripImageMetadata,
  type PhotoInput,
} from '@triangulair/sync';

import { exifOrientation, exifThumbnail } from './location';

/** The JPEG with a bare orientation block after its JFIF header (none for orientation 1). */
export function withOrientation(jpeg: Uint8Array, orientation: number | null): Uint8Array {
  if (!orientation || orientation === 1) return jpeg;
  const seg = jpegOrientationSegment(orientation);
  // After SOI, and after an APP0 (JFIF) right there.
  let at = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 4 + ((jpeg[4]! << 8) | jpeg[5]!);
  const out = new Uint8Array(jpeg.length + seg.length);
  out.set(jpeg.subarray(0, at));
  out.set(seg, at);
  out.set(jpeg.subarray(at), at + seg.length);
  return out;
}

/** A JPEG without its metadata but with its orientation (byte level; throws on a broken file). */
export function cleanJpegKeepOrientation(jpeg: Uint8Array, orientation = exifOrientation(jpeg)): Uint8Array {
  return withOrientation(stripImageMetadata(jpeg), orientation);
}

const within = (img: Uint8Array, which: 'full' | 'thumb'): { width: number; height: number } | null => {
  try {
    const { width, height } = checkImage(img, which);
    const side = which === 'full' ? MAX_PHOTO_SIDE : MAX_THUMB_SIDE;
    const bytes = which === 'full' ? MAX_PHOTO_BYTES : MAX_THUMB_BYTES;
    return Math.max(width, height) <= side && img.length <= bytes ? { width, height } : null;
  } catch {
    return null;
  }
};

/**
 * The photo as it is (cleaned), with a thumbnail, when it can be stored without the browser's
 * help; null when it cannot (the original error is then shown). Never throws.
 */
export function storeAsIs(bytes: Uint8Array): PhotoInput | null {
  try {
    const fmt = sniffImage(bytes);
    if (fmt === 'image/jpeg') {
      const o = exifOrientation(bytes);
      const full = cleanJpegKeepOrientation(bytes, o);
      const size = within(full, 'full');
      if (!size) return null;
      let thumb: Uint8Array | null = within(full, 'thumb') ? full : null;
      if (!thumb) {
        const preview = exifThumbnail(bytes);
        if (preview) {
          const t = cleanJpegKeepOrientation(preview, o);
          if (within(t, 'thumb')) thumb = t;
        }
      }
      if (!thumb) return null;
      // Shown rotated by 90° (orientations 5 to 8): its displayed size is the other way round.
      const swap = o !== null && o >= 5;
      return { full, thumb, width: swap ? size.height : size.width, height: swap ? size.width : size.height };
    }
    if (fmt === 'image/webp') {
      const o = exifOrientation(bytes);
      if (o !== null && o !== 1) return null;
      const full = stripImageMetadata(bytes);
      const size = within(full, 'thumb');
      if (!size) return null;
      return { full, thumb: full, width: size.width, height: size.height };
    }
    return null;
  } catch {
    return null;
  }
}
