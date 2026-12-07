/**
 * The web decoding plan (decode.ts) with fake decoders: the order (straight to a reduced size, then
 * an `<img>` element, for a photo above iOS Safari's 16.7 MP canvas limit), the fallbacks (a
 * browser that refuses an option, an ImageBitmap that fails on a big photo, a decoder that never
 * answers, a picture that cannot be drawn), the precise HEIC error with the failed step, the
 * halving steps, the encoder types, and the "Details" line.
 */
import { describe, expect, it } from 'vitest';

import {
  MAX_CANVAS_AREA,
  decodeWith,
  decoderOrder,
  diagnosticsLine,
  encoderTypes,
  errorText,
  extensionOf,
  hexMagic,
  looksBlank,
  resizeWidthFor,
  stepSizes,
  type Decoded,
  type DecoderName,
} from './decode';
import { PhotoProcessError } from './pick.types';

const IPHONE_48MP = { width: 8064, height: 6048 };
const IPHONE_24MP = { width: 5712, height: 4284 };
const IPHONE_12MP = { width: 4032, height: 3024 };
const ALL: DecoderName[] = ['bitmap-resized', 'bitmap-oriented', 'bitmap', 'element'];

/** Fake decoders: `fails` throw (like Safari's createImageBitmap on a 48 MP photo); the others decode. */
function fakes(fails: DecoderName[], size = IPHONE_48MP) {
  const tried: DecoderName[] = [];
  const released: DecoderName[] = [];
  const make = (name: DecoderName) => async (): Promise<Decoded<string>> => {
    tried.push(name);
    if (fails.includes(name)) throw name.startsWith('bitmap') ? new TypeError(`${name} failed`) : new Error(`${name} failed`);
    return { source: name, ...size, release: () => released.push(name) };
  };
  const decoders = Object.fromEntries(ALL.map((n) => [n, make(n)])) as Record<DecoderName, () => Promise<Decoded<string>>>;
  return { tried, released, decoders };
}
const keep = (d: Decoded<string>) => d.source;

describe('decoding a picked photo on the web', () => {
  it('above the canvas limit (24 and 48 MP iPhone photos): decoded at a reduced size first, then the <img> element', () => {
    expect(IPHONE_48MP.width * IPHONE_48MP.height).toBeGreaterThan(MAX_CANVAS_AREA);
    expect(decoderOrder(IPHONE_48MP)).toEqual(['bitmap-resized', 'element', 'bitmap-oriented', 'bitmap']);
    expect(decoderOrder(IPHONE_24MP)[0]).toBe('bitmap-resized');
    expect(decoderOrder(IPHONE_12MP)).toEqual(['bitmap-oriented', 'bitmap', 'element']);
    expect(decoderOrder(null)).toEqual(['bitmap-oriented', 'bitmap', 'element']);
  });

  it('the reduced size: at most 2,048 px a side, from the width alone; none for long thin photos or unknown sizes', () => {
    expect(resizeWidthFor(IPHONE_48MP)).toBe(2048);
    expect(resizeWidthFor({ width: 6048, height: 8064 })).toBe(1536);
    expect(resizeWidthFor({ width: 1600, height: 1200 })).toBe(1600); // never enlarged
    expect(resizeWidthFor({ width: 30000, height: 400 })).toBeNull();
    expect(resizeWidthFor(null)).toBeNull();
    // Read before or after the EXIF rotation, the picture stays within the canvas limit.
    const w = resizeWidthFor(IPHONE_48MP)!;
    expect(w * Math.round((w * IPHONE_48MP.width) / IPHONE_48MP.height)).toBeLessThanOrEqual(MAX_CANVAS_AREA);
  });

  it('falls back decoder by decoder: the orientation option refused (TypeError), ImageBitmap refused, then the element', async () => {
    const f = fakes(['bitmap-oriented', 'bitmap']);
    const d = await decodeWith(decoderOrder(null), f.decoders, keep, { heic: false });
    expect(d.via).toBe('element');
    expect(f.tried).toEqual(['bitmap-oriented', 'bitmap', 'element']);
    expect(d.attempts.map((a) => [a.decoder, a.step])).toEqual([
      ['bitmap-oriented', 'createImageBitmap'],
      ['bitmap', 'createImageBitmap'],
    ]);
    expect(d.attempts[0]!.error).toBe('TypeError: bitmap-oriented failed');
    const g = fakes(['bitmap-oriented']);
    expect((await decodeWith(decoderOrder(null), g.decoders, keep, { heic: false })).via).toBe('bitmap');
    const h = fakes([]);
    expect((await decodeWith(decoderOrder(IPHONE_48MP), h.decoders, keep, { heic: false })).via).toBe('bitmap-resized');
    expect(h.tried).toEqual(['bitmap-resized']);
    // Every decoded picture is released once used.
    expect(h.released).toEqual(['bitmap-resized']);
  });

  it('a decoder this browser does not have is skipped', async () => {
    const f = fakes([]);
    const only = { element: f.decoders.element };
    expect((await decodeWith(decoderOrder(IPHONE_48MP), only, keep, { heic: false })).via).toBe('element');
    await expect(decodeWith(['bitmap'], {}, keep, { heic: false })).rejects.toThrow(/no decoder available/);
  });

  it('a picture that cannot be drawn (blank canvas, no context) gives way to the next decoder', async () => {
    const f = fakes([]);
    const d = await decodeWith(
      decoderOrder(IPHONE_48MP),
      f.decoders,
      (x) => {
        if (x.source === 'bitmap-resized') throw new PhotoProcessError('encode', 'blank', 'canvas draw');
        return x.source;
      },
      { heic: false },
    );
    expect(d.via).toBe('element');
    expect(d.attempts).toEqual([{ decoder: 'bitmap-resized', step: 'canvas draw', error: 'PhotoProcessError: blank' }]);
    expect(f.released).toEqual(['bitmap-resized', 'element']);
  });

  it('a decoder that never answers is given up; its late picture is released', async () => {
    let late: (() => void) | null = null;
    const released: string[] = [];
    const never = () =>
      new Promise<Decoded<string>>((resolve) => {
        late = () => resolve({ source: 'late', width: 10, height: 10, release: () => released.push('late') });
      });
    const d = await decodeWith(['bitmap', 'element'], { bitmap: never, element: fakes([]).decoders.element }, keep, { heic: false, timeoutMs: 20 });
    expect(d.via).toBe('element');
    expect(d.attempts[0]).toMatchObject({ decoder: 'bitmap', error: expect.stringMatching(/no answer/) });
    late!();
    await new Promise((r) => setTimeout(r, 0));
    expect(released).toEqual(['late']);
  });

  it('a decoder that gives an empty picture is released and the next one tried', async () => {
    const f = fakes([], { width: 0, height: 0 });
    await expect(decodeWith(['bitmap-oriented', 'element'], f.decoders, keep, { heic: false })).rejects.toBeInstanceOf(PhotoProcessError);
    expect(f.released).toEqual(['bitmap-oriented', 'element']);
  });

  it('nothing can read it: "heic" for a HEIC photo (precise message), else "format"; the step and every error are given', async () => {
    const heic = await decodeWith(decoderOrder(null), fakes(ALL).decoders, keep, { heic: true }).catch((e: unknown) => e);
    expect(heic).toBeInstanceOf(PhotoProcessError);
    expect((heic as PhotoProcessError).code).toBe('heic');
    expect((heic as PhotoProcessError).step).toBe('img decode');
    expect((heic as PhotoProcessError).message).toMatch(/bitmap-oriented: TypeError: bitmap-oriented failed; bitmap: .*; element: Error: element failed/);
    const other = await decodeWith(decoderOrder(null), fakes(ALL).decoders, keep, { heic: false }).catch((e: unknown) => e);
    expect((other as PhotoProcessError).code).toBe('format');
  });
});

describe('drawing it down in steps, each canvas within the limit', () => {
  it('48 MP: halved to 4,032 × 3,024, then to the 2,048 px base', () => {
    expect(stepSizes(8064, 6048)).toEqual([
      { width: 4032, height: 3024 },
      { width: 2048, height: 1536 },
    ]);
  });

  it('every step fits the canvas limit, the last is the base, the ratio is kept', () => {
    for (const [w, h] of [[8064, 6048], [6048, 8064], [8000, 6000], [5712, 4284], [16000, 12000], [30000, 400], [4032, 3024], [3000, 2000]] as const) {
      const steps = stepSizes(w, h);
      expect(steps.length).toBeGreaterThan(0);
      for (const s of steps) expect(s.width * s.height).toBeLessThanOrEqual(MAX_CANVAS_AREA);
      const last = steps[steps.length - 1]!;
      expect(Math.max(last.width, last.height)).toBe(2048);
      expect(Math.abs(last.width / last.height - w / h)).toBeLessThan(0.05 * (w / h));
      // Each step at least halves the previous one (no step enlarges).
      let prev = Math.max(w, h);
      for (const s of steps) {
        expect(Math.max(s.width, s.height)).toBeLessThan(prev);
        prev = Math.max(s.width, s.height);
      }
    }
  });

  it('a photo already small enough is not scaled', () => {
    expect(stepSizes(1600, 1200)).toEqual([]);
    expect(stepSizes(2048, 1536)).toEqual([]);
    expect(stepSizes(3000, 2000)).toEqual([{ width: 2048, height: 1365 }]);
    expect(() => stepSizes(0, 10)).toThrow();
  });

  it('a blank canvas (iOS out of canvas memory) is told from a drawn one', () => {
    expect(looksBlank(100, 100, () => 0)).toBe(true);
    expect(looksBlank(100, 100, () => 255)).toBe(false);
    expect(looksBlank(100, 100, (x, y) => (x === 50 && y === 75 ? 255 : 0))).toBe(false);
    expect(looksBlank(1, 1, () => 0)).toBe(true);
  });
});

describe('encoder types', () => {
  it('only the types the canvas really writes (Safari: JPEG; Chrome: WebP, JPEG); JPEG always, last', () => {
    expect(encoderTypes(() => false)).toEqual(['image/jpeg']);
    expect(encoderTypes((t) => t === 'image/webp')).toEqual(['image/webp', 'image/jpeg']);
    expect(encoderTypes(() => true)).toEqual(['image/avif', 'image/webp', 'image/jpeg']);
    expect(
      encoderTypes(() => {
        throw new Error('SecurityError');
      }),
    ).toEqual(['image/jpeg']);
  });
});

describe('the "Details" line', () => {
  it('type, extension, size, magic, sniffed format, step and error, on one line; no name', () => {
    const magic = hexMagic(new Uint8Array([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0xaa, 0xbb]));
    expect(magic).toBe('0000001c667479706865696300000000');
    const line = diagnosticsLine({ type: 'image/heic', ext: extensionOf('IMG_4321.HEIC'), size: 3_245_678, magic, sniffed: 'heic', step: 'img decode', error: 'EncodingError: The source image cannot be decoded.\nmore' });
    expect(line).toBe('type=image/heic ext=heic size=3245678 magic=0000001c667479706865696300000000 sniffed=heic step=img decode error=EncodingError: The source image cannot be decoded. more');
    expect(line).not.toContain('IMG_4321');
    expect(diagnosticsLine({ type: '', ext: '', size: null, magic: '', step: 'read', error: 'NotReadableError' })).toBe('type=(empty) ext=(none) size=? magic=? step=read error=NotReadableError');
    expect(extensionOf('file:///var/mobile/x/IMG_1.jpeg?x=1')).toBe('jpeg');
    expect(extensionOf('noext')).toBe('');
  });

  it('errorText: name and message, short, for errors, DOMExceptions and anything thrown', () => {
    expect(errorText(new TypeError('bad option'))).toBe('TypeError: bad option');
    expect(errorText({ name: 'NotReadableError' })).toBe('NotReadableError');
    expect(errorText('x'.repeat(500)).length).toBe(160);
  });
});
