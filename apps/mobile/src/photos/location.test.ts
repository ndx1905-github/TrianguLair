/**
 * Where and when a photo was taken, and the rule that keeps it (location.ts), on real files: the
 * e2e fixtures photo-here.jpg and photo-here.heic (made for these tests with Pillow and libheif; an
 * invented "Apple iPhone 15 Pro" with an invented serial, GPS about 10 m from the fixture café),
 * photo-gps.jpg (about 800 m from it) and photo-2.jpg (no EXIF).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PlaceGeometry } from '@triangulair/data';

import { AT_PLACE_M, decidePosition, distanceToPlaceM, exifDate, headerSize, isHeic, metaFromPickerExif, mimeFor, readPhotoMeta, sniffFormat, takenHere } from './location';

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, '../../e2e/fixtures', name)));
const CAFE: PlaceGeometry = { type: 'Point', coordinates: [2.3631872, 48.8596123] };
const TAKEN = Date.UTC(2025, 2, 12, 18, 30); // 19:30 at +01:00

describe('reading where and when a photo was taken', () => {
  it('JPEG: GPS (degrees, minutes, seconds, N/E) and DateTimeOriginal with its offset', () => {
    const m = readPhotoMeta(fixture('photo-here.jpg'))!;
    expect(m.lat).toBeCloseTo(48.85968, 4);
    expect(m.lon).toBeCloseTo(2.36325, 4);
    expect(m.takenAt).toBe(TAKEN);
  });

  it('HEIC: the Exif item of the meta box, found through iloc', () => {
    const b = fixture('photo-here.heic');
    expect(sniffFormat(b)).toBe('heic');
    const m = readPhotoMeta(b)!;
    expect(m.lat).toBeCloseTo(48.85968, 4);
    expect(m.lon).toBeCloseTo(2.36325, 4);
    expect(m.takenAt).toBe(TAKEN);
    // The coded size (before its crop): enough to choose the decoder.
    expect(headerSize(b)).toMatchObject({ width: 64 });
  });

  it('a photo elsewhere, a photo without EXIF, and files that are not images', () => {
    const far = readPhotoMeta(fixture('photo-gps.jpg'))!;
    expect(far.lat).toBeCloseTo(48.85944, 4);
    expect(readPhotoMeta(fixture('photo-2.jpg'))).toBeNull();
    expect(readPhotoMeta(new Uint8Array(0))).toBeNull();
    expect(readPhotoMeta(new TextEncoder().encode('not an image at all'))).toBeNull();
    // Truncated in the middle of its EXIF: nothing, no exception.
    const jpg = fixture('photo-here.jpg');
    for (const n of [4, 20, 60, 120, 200]) expect(() => readPhotoMeta(jpg.subarray(0, n))).not.toThrow();
    const heic = fixture('photo-here.heic');
    for (const n of [12, 40, 200, 600]) expect(() => readPhotoMeta(heic.subarray(0, n))).not.toThrow();
  });

  it('the date: with its offset, else the GPS time (UTC), else the local time', () => {
    expect(exifDate('2025:03:12 19:30:00', '+01:00', null, null)).toBe(TAKEN);
    expect(exifDate('2025:03:12 13:30:00', '-05:00', null, null)).toBe(TAKEN);
    expect(exifDate('2025:03:12 19:30:00', null, '2025:03:12', [18, 30, 0])).toBe(TAKEN);
    expect(exifDate('2025:03:12 19:30:00', null, null, null)).toBe(new Date(2025, 2, 12, 19, 30).getTime());
    expect(exifDate('0000:00:00 00:00:00', null, null, null)).toBeUndefined();
    expect(exifDate(null, null, null, null)).toBeUndefined();
  });

  it("expo-image-picker's exif: iOS nested dictionaries, Android flat tags (decimal or rationals)", () => {
    const ios = metaFromPickerExif({
      '{GPS}': { Latitude: 48.85968, LatitudeRef: 'N', Longitude: 2.36325, LongitudeRef: 'E', DateStamp: '2025:03:12', TimeStamp: '18:30:00' },
      '{Exif}': { DateTimeOriginal: '2025:03:12 19:30:00', OffsetTimeOriginal: '+01:00' },
      '{TIFF}': { Make: 'Apple', Model: 'iPhone 15 Pro' },
    })!;
    expect(ios).toEqual({ lat: 48.85968, lon: 2.36325, takenAt: TAKEN });
    const android = metaFromPickerExif({ GPSLatitude: '33/1,52/1,1200/100', GPSLatitudeRef: 'S', GPSLongitude: 151.2, GPSLongitudeRef: 'E', DateTimeOriginal: '2025:03:12 19:30:00', OffsetTimeOriginal: '+01:00', Make: 'Google' })!;
    expect(android.lat).toBeCloseTo(-(33 + 52 / 60 + 12 / 3600), 6);
    expect(android.lon).toBe(151.2);
    expect(android.takenAt).toBe(TAKEN);
    const west = metaFromPickerExif({ '{GPS}': { Latitude: 40.7, LatitudeRef: 'N', Longitude: 74, LongitudeRef: 'W' } })!;
    expect(west.lon).toBe(-74);
    expect(metaFromPickerExif({ Make: 'Apple' })).toBeNull();
    expect(metaFromPickerExif(null)).toBeNull();
  });
});

describe('keeping the position only when the photo was taken at the place', () => {
  it(`kept within ${AT_PLACE_M} m (with the date), dropped beyond (with the distance), none without GPS`, () => {
    const here = decidePosition(readPhotoMeta(fixture('photo-here.jpg')), CAFE);
    expect(here).toMatchObject({ kind: 'kept', takenAt: TAKEN });
    expect(here.kind === 'kept' && here.distanceM).toBeLessThan(20);
    const far = decidePosition(readPhotoMeta(fixture('photo-gps.jpg')), CAFE);
    expect(far.kind).toBe('far');
    expect(far.kind === 'far' && far.distanceM).toBeGreaterThan(600);
    expect(decidePosition(null, CAFE)).toEqual({ kind: 'none' });
    expect(decidePosition({ takenAt: TAKEN }, CAFE)).toEqual({ kind: 'none' }); // a date alone is not kept
    expect(decidePosition({ lat: 0, lon: 0 }, CAFE)).toEqual({ kind: 'none' }); // no fix
    expect(decidePosition({ lat: 48.86, lon: 2.36 }, null)).toEqual({ kind: 'none' });
    expect(decidePosition({ lat: 95, lon: 2.36 }, CAFE)).toEqual({ kind: 'none' });
  });

  it('a zone: anywhere inside its outline (box) counts, distance from its edge outside', () => {
    const park: PlaceGeometry = { type: 'Polygon', coordinates: [[[2.33, 48.84], [2.34, 48.84], [2.34, 48.85], [2.33, 48.85], [2.33, 48.84]]] };
    expect(distanceToPlaceM({ lat: 48.845, lon: 2.335 }, park)).toBe(0);
    expect(decidePosition({ lat: 48.845, lon: 2.335 }, park).kind).toBe('kept');
    expect(distanceToPlaceM({ lat: 48.852, lon: 2.335 }, park)).toBeCloseTo(222, -1);
    expect(decidePosition({ lat: 48.86, lon: 2.335 }, park).kind).toBe('far');
  });

  it('"Taken here · date" only for a photo whose position was kept', () => {
    const tr = { t: (k: string, p?: Record<string, unknown>) => (p ? `${k} ${JSON.stringify(p)}` : k), has: () => true, locale: 'en-US' };
    expect(takenHere(tr, { lat: 48.8, takenAt: TAKEN })).toBe('photos.takenHere {"date":"Mar 12, 2025"}');
    expect(takenHere(tr, { lat: 48.8, takenAt: null })).toBe('photos.takenHereNoDate');
    expect(takenHere(tr, { lat: null, takenAt: TAKEN })).toBeNull();
    expect(takenHere(tr, {})).toBeNull();
  });
});

describe('what the browser was given', () => {
  it('formats from their bytes, HEIC by bytes, type or name (iOS may give an empty type)', () => {
    expect(sniffFormat(fixture('photo-2.jpg'))).toBe('jpeg');
    expect(mimeFor('heic')).toBe('image/heic');
    expect(mimeFor('jpeg')).toBe('image/jpeg');
    expect(mimeFor(null)).toBeNull();
    expect(isHeic(fixture('photo-here.heic'), '', 'IMG_0001.HEIC')).toBe(true);
    expect(isHeic(fixture('photo-here.heic'), '', 'photo.jpg')).toBe(true);
    expect(isHeic(null, 'image/heif', undefined)).toBe(true);
    expect(isHeic(new Uint8Array(4), '', 'IMG_0001.heic')).toBe(true);
    // A JPEG named .heic (converted by iOS, name kept): its bytes win.
    expect(isHeic(fixture('photo-2.jpg'), '', 'IMG_0001.heic')).toBe(false);
    expect(headerSize(fixture('photo-here.jpg'))).toEqual({ width: 1200, height: 900 });
  });
});
