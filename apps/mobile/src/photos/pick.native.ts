/**
 * Phone: the camera or the photo library (expo-image-picker), then recompression with
 * expo-image-manipulator: about 1,600 px WebP and a thumbnail, always made to fit the format caps
 * (`encodeToFit`: smaller quality, then smaller size; a photo is never refused for its size). Re-encoding writes no EXIF (no GPS,
 * no device model); the sync package strips and checks again before storing (`Photos.add`). The
 * original never leaves the picker's temporary file, and that file (a copy with its EXIF and GPS, in
 * the app's cache folder, outside the encrypted database) is deleted once processed, as are the
 * manipulator's output files (review photos F-04). AVIF: expo-image-manipulator cannot encode it,
 * so WebP is used.
 *
 * HEIC (the iPhone's default format): the picker hands over the most compatible representation
 * (`preferredAssetRepresentationMode: Compatible`, a JPEG), and the manipulator reads HEIC anyway
 * (ImageIO on iOS, Android 9+). Where and when the photo was taken comes from the picker's EXIF
 * (`exif: true`, read here only: the re-encoded image has none) and is kept by the card only when
 * that is at the place (location.ts). iOS gives no GPS for a photo just taken with the camera.
 */
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File, Paths } from 'expo-file-system';
import { MAX_PHOTO_BYTES, MAX_PHOTO_SIDE, MAX_THUMB_BYTES, MAX_THUMB_SIDE } from '@triangulair/sync';

import { metaFromPickerExif, type PhotoMeta } from './location';
import { encodeToFit, fitSize, fromBase64, type QualitySpec } from './model';
import { errorText } from './decode';
import { PhotoPermissionError, PhotoProcessError, type Picked, type PickSource, type Processed } from './pick.types';

export async function pickImage(from: PickSource): Promise<Picked | null> {
  const perm = from === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new PhotoPermissionError();
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 1,
    exif: true,
    base64: false,
    allowsEditing: false,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  };
  const res = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  const a = res.canceled ? null : res.assets[0];
  if (!a) return null;
  // Never fatal: an EXIF this reader does not understand gives no position.
  let meta: PhotoMeta | null = null;
  try {
    meta = metaFromPickerExif(a.exif);
  } catch {
    meta = null;
  }
  return { uri: a.uri, width: a.width, height: a.height, meta };
}

/** Where and when the picked photo was taken (the picker's EXIF), null when it does not say. */
export async function photoMeta(p: Picked): Promise<PhotoMeta | null> {
  return p.meta ?? null;
}

/** Deletes a temporary file of ours (only in the app's cache folder; best effort). */
function discard(uri: string | undefined): void {
  if (!uri) return;
  try {
    if (!uri.startsWith(Paths.cache.uri)) return;
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // the OS clears the cache folder eventually
  }
}

async function encode(uri: string, w: number, h: number, side: number, quality: number): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const size = fitSize(w, h, side);
  const ctx = ImageManipulator.manipulate(uri);
  ctx.resize({ width: size.width, height: size.height });
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ format: SaveFormat.WEBP, compress: quality, base64: true });
  discard(out.uri);
  if (!out.base64) throw new PhotoProcessError('encode', 'no image data', 'encode');
  return { bytes: fromBase64(out.base64), width: out.width, height: out.height };
}

/** The first bytes of the picked file (the card's "Details"): not read on the phone. */
export async function pickedHead(_p: Picked): Promise<Uint8Array | null> {
  return null;
}

export async function processImage(p: Picked, q: QualitySpec): Promise<Processed> {
  try {
    const at = (side: number, quality: number) => encode(p.uri, p.width, p.height, side, quality);
    const full = await encodeToFit(at, { side: q.side, quality: q.quality, maxSide: MAX_PHOTO_SIDE, maxBytes: MAX_PHOTO_BYTES });
    const thumb = await encodeToFit(at, { side: q.thumbSide, quality: q.thumbQuality, maxSide: MAX_THUMB_SIDE, maxBytes: MAX_THUMB_BYTES });
    return { full: full.bytes, thumb: thumb.bytes, width: full.width, height: full.height };
  } catch (e) {
    if (e instanceof PhotoProcessError) throw e;
    // The manipulator decodes and encodes in one call: reported as the decoding step.
    throw new PhotoProcessError('format', errorText(e), 'img decode');
  } finally {
    discard(p.uri);
  }
}

/**
 * A photo downloaded during an import: written to a temporary file of the app's cache folder (the
 * manipulator reads files), measured, then processed like a picked one (which deletes that file).
 */
export async function processDownloaded(bytes: Uint8Array, _mime: string | undefined, q: QualitySpec): Promise<Processed> {
  const f = new File(Paths.cache, `import-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}.img`);
  try {
    f.create();
    f.write(bytes);
    const ref = await ImageManipulator.manipulate(f.uri).renderAsync();
    return await processImage({ uri: f.uri, width: ref.width, height: ref.height }, q);
  } catch (e) {
    discard(f.uri);
    if (e instanceof PhotoProcessError) throw e;
    throw new PhotoProcessError('format', errorText(e), 'img decode');
  }
}
