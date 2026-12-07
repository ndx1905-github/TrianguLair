/**
 * The web photo pipeline (pick.web.ts) in a fake browser: each fallback with the failure that
 * triggers it (createImageBitmap refusing its options with a TypeError, toBlob giving nothing for
 * WebP or at all, an EXIF reader that throws, a 48 MP photo, a blank canvas, a file that cannot be
 * read, every decoder failing), the last resort that stores a JPEG as it is (asis.ts: metadata
 * removed at the byte level, orientation kept), and the card's messages and "Details" (addError.ts).
 *
 * The JPEGs are built here, byte by byte (no image content is needed: only headers are read).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhotoError, imageMetadata, jpegOrientationSegment } from '@triangulair/sync';

import { classifyAddError, describeFailure, photoLogLine } from './addError';
import { cleanJpegKeepOrientation, storeAsIs } from './asis';
import { diagnosticsLine, MAX_CANVAS_AREA } from './decode';
import { exifOrientation, exifThumbnail, readPhotoMeta } from './location';
import { QUALITY } from './model';
import { PhotoProcessError, type Picked } from './pick.types';

// ------------------------------------------------------------------ JPEG builder

const enc = new TextEncoder();
const seg = (m: number, data: Uint8Array | number[]) => [0xff, m, ((data.length + 2) >> 8) & 0xff, (data.length + 2) & 0xff, ...data];

/** A JPEG of the given size: JFIF, optionally an Exif block (orientation, a camera model, a preview in IFD1), a scan. */
function jpeg(o: { width: number; height: number; orientation?: number; model?: string; preview?: Uint8Array; trailer?: boolean; scan?: number }): Uint8Array {
  const out: number[] = [0xff, 0xd8, ...seg(0xe0, enc.encode('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'))];
  if (o.orientation || o.model || o.preview) {
    const t: number[] = [];
    const u16 = (v: number) => t.push((v >> 8) & 255, v & 255);
    const u32 = (v: number) => t.push((v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255);
    const model = enc.encode(`${o.model ?? 'X'}\0`);
    const n0 = 2;
    const ifd0 = 8;
    const modelAt = ifd0 + 2 + n0 * 12 + 4;
    const ifd1 = modelAt + model.length;
    const previewAt = ifd1 + 2 + 2 * 12 + 4;
    t.push(0x4d, 0x4d, 0, 42);
    u32(ifd0);
    u16(n0);
    u16(0x0112), u16(3), u32(1), u16(o.orientation ?? 1), u16(0);
    u16(0x0110), u16(2), u32(model.length), u32(modelAt);
    u32(o.preview ? ifd1 : 0);
    t.push(...model);
    if (o.preview) {
      u16(2);
      u16(0x0201), u16(4), u32(1), u32(previewAt);
      u16(0x0202), u16(4), u32(1), u32(o.preview.length);
      u32(0);
      t.push(...o.preview);
    }
    out.push(...seg(0xe1, [...enc.encode('Exif\0\0'), ...t]));
  }
  out.push(...seg(0xfe, enc.encode('a comment')));
  out.push(...seg(0xdb, new Array(65).fill(1)));
  out.push(...seg(0xc0, [8, o.height >> 8, o.height & 255, o.width >> 8, o.width & 255, 1, 1, 0x11, 0]));
  out.push(...seg(0xda, [1, 1, 0, 0, 0x3f, 0]));
  for (let i = 0; i < (o.scan ?? 200); i++) out.push((i * 7) % 250);
  out.push(0xff, 0xd9);
  if (o.trailer) out.push(0xff, 0xd8, 0xff, 0xd9);
  return new Uint8Array(out);
}
const has = (hay: Uint8Array, needle: string) => Buffer.from(hay).includes(Buffer.from(needle));

// ------------------------------------------------------------------ fake browser

interface Env {
  /** createImageBitmap's answer for these options (undefined: none given). */
  bitmap?: (opts: ImageBitmapOptions | undefined) => { width: number; height: number } | Error;
  /** The <img> element: its picture size, or an error. */
  element?: { width: number; height: number } | Error;
  /** img.decode() rejects (the picture loaded). */
  decodeRejects?: boolean;
  /** toBlob's answer for a type: the bytes (with that type), 'png' (the browser's fallback), or null. */
  toBlob?: (type: string) => Uint8Array | 'png' | null;
  /** Types toDataURL really writes. */
  dataUrl?: string[];
  /** Types toDataURL writes on the 1 px probe canvas (default: `dataUrl`). */
  probe?: string[];
  blank?: boolean;
  noContext?: boolean;
}

const calls = { bitmap: [] as (ImageBitmapOptions | undefined)[], closed: 0, urls: 0, revoked: 0, canvases: [] as { width: number; height: number }[], drawn: [] as { width: number; height: number }[] };

function install(env: Env) {
  calls.bitmap = [];
  calls.closed = 0;
  calls.urls = 0;
  calls.revoked = 0;
  calls.canvases = [];
  calls.drawn = [];
  class FakeCanvas {
    private w = 0;
    private h = 0;
    get width() {
      return this.w;
    }
    set width(v: number) {
      this.w = v;
    }
    get height() {
      return this.h;
    }
    set height(v: number) {
      this.h = v;
      if (v > 0) calls.canvases.push({ width: this.w, height: v });
    }
    getContext() {
      if (env.noContext) return null;
      return {
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        drawImage: (_s: unknown, _x: number, _y: number, w: number, h: number) => calls.drawn.push({ width: w, height: h }),
        getImageData: () => ({ data: [0, 0, 0, env.blank ? 0 : 255] }),
      };
    }
    toBlob(cb: (b: Blob | null) => void, type: string) {
      const r = env.toBlob ? env.toBlob(type) : new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
      setTimeout(() => cb(r === null ? null : r === 'png' ? new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' }) : new Blob([r as BlobPart], { type })), 0);
    }
    toDataURL(type: string) {
      const types = this.w === 1 && this.h === 1 && env.probe ? env.probe : (env.dataUrl ?? ['image/jpeg']);
      return types.includes(type) ? `data:${type};base64,/9j/AQID` : 'data:image/png;base64,iVBO';
    }
  }
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    decoding = 'auto';
    naturalWidth = 0;
    naturalHeight = 0;
    set src(_v: string) {
      setTimeout(() => {
        const e = env.element ?? new Error('no decoder');
        if (e instanceof Error) this.onerror?.();
        else {
          this.naturalWidth = e.width;
          this.naturalHeight = e.height;
          this.onload?.();
        }
      }, 0);
    }
    removeAttribute() {}
    decode() {
      return env.decodeRejects ? Promise.reject(new Error('EncodingError')) : Promise.resolve();
    }
  }
  vi.stubGlobal('HTMLCanvasElement', FakeCanvas);
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal('document', { createElement: (tag: string) => (tag === 'canvas' ? new FakeCanvas() : {}), body: { appendChild() {} } });
  vi.stubGlobal('createImageBitmap', (_b: Blob, opts?: ImageBitmapOptions) => {
    calls.bitmap.push(opts);
    const r = env.bitmap ? env.bitmap(opts) : new Error('InvalidStateError');
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve({ ...r, close: () => calls.closed++ });
  });
  URL.createObjectURL = () => {
    calls.urls++;
    return 'blob:fake';
  };
  URL.revokeObjectURL = () => {
    calls.revoked++;
  };
}

/** A fresh pick.web module (its probe of the encoder types is cached per module). */
async function web() {
  vi.resetModules();
  return import('./pick.web');
}
const picked = (bytes: Uint8Array, name = 'IMG_0001.JPG', type = 'image/jpeg'): Picked => ({ uri: '', width: 0, height: 0, file: new File([bytes as BlobPart], name, { type }) });
const Q = QUALITY.standard;

beforeEach(() => install({}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('./location');
});

describe('web pipeline: each fallback', () => {
  it('createImageBitmap refuses its options (TypeError): retried without them', async () => {
    install({ bitmap: (o) => (o ? new TypeError("The provided value 'from-image' is not a valid enum value") : { width: 1600, height: 1200 }) });
    const { processImage } = await web();
    const out = await processImage(picked(jpeg({ width: 1600, height: 1200 })), Q);
    expect(out.fallback).toBeUndefined();
    expect(calls.bitmap).toEqual([{ imageOrientation: 'from-image' }, undefined]);
    expect(out).toMatchObject({ width: 1600, height: 1200 });
    expect(calls.closed).toBe(1); // the bitmap is freed
  });

  it('a 48 MP photo: decoded straight at 2,048 px (never at full size); options refused there too: the size alone', async () => {
    install({ bitmap: (o) => (o?.resizeWidth ? (o.resizeQuality ? new TypeError('resizeQuality') : { width: 2048, height: 1536 }) : new Error('InvalidStateError: too large')) });
    const { processImage } = await web();
    const out = await processImage(picked(jpeg({ width: 8064, height: 6048 })), Q);
    expect(calls.bitmap).toEqual([{ resizeWidth: 2048, resizeQuality: 'high', imageOrientation: 'from-image' }, { resizeWidth: 2048 }]);
    expect(out).toMatchObject({ width: 1600, height: 1200 });
    for (const c of calls.canvases) expect(c.width * c.height).toBeLessThanOrEqual(MAX_CANVAS_AREA);
  });

  it('a 48 MP photo no ImageBitmap can hold: the <img> element, drawn down in steps within the canvas limit; its URL revoked', async () => {
    install({ element: { width: 8064, height: 6048 }, decodeRejects: true });
    const { processImage } = await web();
    const out = await processImage(picked(jpeg({ width: 8064, height: 6048 })), Q);
    expect(out).toMatchObject({ width: 1600, height: 1200 });
    expect(calls.drawn.slice(0, 2)).toEqual([
      { width: 4032, height: 3024 },
      { width: 2048, height: 1536 },
    ]);
    for (const c of calls.canvases) expect(c.width * c.height).toBeLessThanOrEqual(MAX_CANVAS_AREA);
    expect(calls.urls).toBe(1);
    expect(calls.revoked).toBe(1);
  });

  it('toBlob gives PNG for WebP (Safari) or nothing: WebP is not tried when the canvas cannot write it; JPEG through toDataURL', async () => {
    install({ bitmap: () => ({ width: 1600, height: 1200 }), toBlob: (t) => (t === 'image/webp' ? 'png' : null), dataUrl: ['image/jpeg'] });
    const { processImage } = await web();
    const out = await processImage(picked(jpeg({ width: 1600, height: 1200 })), Q);
    // From the data URL: "/9j/AQID" is ff d8 ff 01 02 03.
    expect([...out.full]).toEqual([0xff, 0xd8, 0xff, 1, 2, 3]);
  });

  it('toBlob gives null for WebP though the canvas says it writes it: JPEG next', async () => {
    let tried: string[] = [];
    install({
      bitmap: () => ({ width: 1600, height: 1200 }),
      dataUrl: ['image/jpeg'],
      probe: ['image/webp', 'image/jpeg'],
      toBlob: (t) => {
        tried.push(t);
        return t === 'image/jpeg' ? new Uint8Array([0xff, 0xd8, 0xff, 9]) : null;
      },
    });
    // The probe claims WebP; toBlob then gives nothing for it (and toDataURL gives PNG).
    const { processImage } = await web();
    tried = [];
    const out = await processImage(picked(jpeg({ width: 1600, height: 1200 })), Q);
    expect(tried.slice(0, 2)).toEqual(['image/webp', 'image/jpeg']);
    expect(out.full[3]).toBe(9);
  });

  it('a blank canvas (iOS out of canvas memory): the next decoder; all blank: the error names "canvas draw"', async () => {
    install({ bitmap: () => ({ width: 1600, height: 1200 }), element: { width: 1600, height: 1200 }, blank: true });
    const { processImage } = await web();
    const big = jpeg({ width: 3000, height: 3000, scan: 2_000_000 }); // over the 1.5 MiB cap: no last resort
    const e = await processImage(picked(big), Q).catch((x: unknown) => x);
    expect(e).toMatchObject({ name: 'PhotoProcessError', code: 'format', step: 'canvas draw' });
    expect((e as PhotoProcessError).message).toMatch(/blank/);
    expect(calls.closed).toBe(2); // both bitmaps freed
  });

  it('no 2D context (iOS): "canvas draw"', async () => {
    install({ bitmap: () => ({ width: 1600, height: 1200 }), element: { width: 1600, height: 1200 }, noContext: true });
    const { processImage } = await web();
    const e = await processImage(picked(jpeg({ width: 3000, height: 3000, scan: 2_000_000 })), Q).catch((x: unknown) => x);
    expect((e as PhotoProcessError).step).toBe('canvas draw');
  });

  it('a file that cannot be read (iCloud): code "read", step "read"', async () => {
    const { processImage } = await web();
    const f = new File([new Uint8Array(4)], 'IMG_1.HEIC', { type: 'image/heic' });
    Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.reject(Object.assign(new Error('The I/O read operation failed.'), { name: 'NotReadableError' })) });
    const e = await processImage({ uri: '', width: 0, height: 0, file: f }, Q).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'read', step: 'read', message: 'NotReadableError: The I/O read operation failed.' });
  });

  it('a HEIC no decoder reads: the precise HEIC error, never stored as is', async () => {
    const { processImage } = await web();
    const heic = new Uint8Array([0, 0, 0, 0x18, ...enc.encode('ftypheic'), 0, 0, 0, 0, ...enc.encode('mif1heic'), ...new Array(100).fill(0)]);
    const e = await processImage(picked(heic, 'IMG_2.HEIC', 'image/heic'), Q).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'heic' });
  });

  it('the EXIF reader throwing never stops a photo: no position', async () => {
    vi.doMock('./location', async (orig) => ({
      ...(await orig<typeof import('./location')>()),
      readPhotoMeta: () => {
        throw new RangeError('Offset is outside the bounds of the DataView');
      },
    }));
    install({ bitmap: () => ({ width: 1600, height: 1200 }) });
    const { photoMeta, processImage } = await web();
    const p = picked(jpeg({ width: 1600, height: 1200, orientation: 6 }));
    await expect(photoMeta(p)).resolves.toBeNull();
    await expect(processImage(p, Q)).resolves.toMatchObject({ width: 1600 });
  });
});

describe('last resort: stored as it is', () => {
  it('every decoder fails on a JPEG within the caps: stored cleaned (no Exif but the orientation), the camera preview as thumbnail', async () => {
    const preview = jpeg({ width: 160, height: 120, scan: 50 });
    const bytes = jpeg({ width: 1200, height: 900, orientation: 6, model: 'iPhone 15 Pro', preview, trailer: true });
    expect(exifOrientation(bytes)).toBe(6);
    expect(exifThumbnail(bytes)).toEqual(preview);
    const { processImage } = await web();
    const out = await processImage(picked(bytes), Q);
    expect(out.fallback).toMatchObject({ step: 'img decode' });
    expect(has(out.full, 'iPhone')).toBe(false);
    expect(has(out.full, 'a comment')).toBe(false);
    expect(imageMetadata(out.full)).toEqual([]);
    expect(exifOrientation(out.full)).toBe(6);
    expect(has(out.full, String.fromCharCode(...jpegOrientationSegment(6).subarray(4, 10)))).toBe(true);
    // Shown rotated: 900 × 1200.
    expect(out).toMatchObject({ width: 900, height: 1200 });
    expect(exifOrientation(out.thumb)).toBe(6);
    expect(imageMetadata(out.thumb)).toEqual([]);
    expect(readPhotoMeta(out.full)).toBeNull();
  });

  it('not when too large, a PNG, or a JPEG over 512 px without a preview', () => {
    expect(storeAsIs(jpeg({ width: 4032, height: 3024 }))).toBeNull();
    expect(storeAsIs(jpeg({ width: 1200, height: 900 }))).toBeNull();
    expect(storeAsIs(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBeNull();
    expect(storeAsIs(new Uint8Array(0))).toBeNull();
    // Small: its own thumbnail.
    const small = storeAsIs(jpeg({ width: 400, height: 300 }))!;
    expect(small.thumb).toEqual(small.full);
    expect(small).toMatchObject({ width: 400, height: 300 });
  });

  it('cleanJpegKeepOrientation: orientation 1 writes no Exif at all; a broken JPEG throws (the caller then refuses)', () => {
    const out = cleanJpegKeepOrientation(jpeg({ width: 100, height: 100, orientation: 1, model: 'Pixel' }));
    expect(has(out, 'Exif')).toBe(false);
    expect(() => cleanJpegKeepOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff]))).toThrow();
  });
});

describe('the card: messages and details', () => {
  it('each step its own message; storing problems are never "cannot be read"', () => {
    expect(classifyAddError(new PhotoProcessError('heic', 'x', 'img decode'), 'process')).toMatchObject({ key: 'photos.error.heic', step: 'img decode' });
    expect(classifyAddError(new PhotoProcessError('read', 'x'), 'process')).toMatchObject({ key: 'photos.error.read', step: 'read' });
    expect(classifyAddError(new PhotoProcessError('encode', 'x', 'toBlob'), 'process')).toMatchObject({ key: 'photos.error.encode', step: 'toBlob' });
    expect(classifyAddError(new PhotoProcessError('format', 'x', 'canvas draw'), 'process')).toMatchObject({ key: 'photos.error.format', step: 'canvas draw' });
    expect(classifyAddError(new PhotoError('metadata', 'x'), 'save')).toMatchObject({ key: 'photos.error.encode', step: 'encode' });
    expect(classifyAddError(new PhotoError('no-save', 'x'), 'save')).toMatchObject({ key: 'photos.saveFirst' });
    expect(classifyAddError(new Error('QuotaExceededError: disk full'), 'save')).toMatchObject({ key: 'photos.error.save', step: 'storage' });
    expect(classifyAddError(new Error('sqlcipher: bad key'), 'save')).toMatchObject({ key: 'photos.error.save', step: 'encryption' });
    expect(classifyAddError(new Error('?'), 'process')).toMatchObject({ key: 'photos.error.other' });
  });

  it('details and log line: type, extension, size, magic, step, error; no name, no position', () => {
    const bytes = jpeg({ width: 10, height: 10, orientation: 3, model: 'iPhone' });
    const p = picked(bytes, 'IMG_9876.HEIC', 'image/heic');
    const d = describeFailure(p, bytes.subarray(0, 64), { step: 'img decode', error: 'EncodingError: x' });
    expect(diagnosticsLine(d)).toBe(`type=image/heic ext=heic size=${bytes.length} magic=ffd8ffe000104a464946000101000001 sniffed=jpeg step=img decode error=EncodingError: x`);
    const line = photoLogLine('not added', d, Date.UTC(2026, 11, 7, 10));
    expect(line).toMatch(/^2026-12-07T10:00:00.000Z photo not added: type=image\/heic /);
    expect(line).not.toContain('IMG_9876');
    expect(describeFailure({ uri: 'file:///x/y.jpg', width: 1, height: 1 }, null, { step: 'img decode', error: 'e' })).toMatchObject({ ext: 'jpg', size: null, magic: '' });
  });
});
