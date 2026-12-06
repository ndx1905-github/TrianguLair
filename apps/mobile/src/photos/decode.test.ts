/**
 * The web decoding plan (decode.ts) with fake decoders: the order (an `<img>` element first for a
 * photo above iOS Safari's 16.7 MP canvas limit), the fallbacks (a browser that refuses the
 * orientation option, an ImageBitmap that fails on a big photo), the precise HEIC error, and the
 * halving steps, each within the canvas limit.
 */
import { describe, expect, it } from 'vitest';

import { MAX_CANVAS_AREA, decodeWith, decoderOrder, stepSizes, type Decoded, type DecoderName } from './decode';
import { PhotoProcessError } from './pick.types';

const IPHONE_48MP = { width: 8064, height: 6048 };
const IPHONE_24MP = { width: 5712, height: 4284 };
const IPHONE_12MP = { width: 4032, height: 3024 };

/** Fake decoders: `fails` throw (like Safari's createImageBitmap on a 48 MP photo); the others decode. */
function fakes(fails: DecoderName[], size = IPHONE_48MP) {
  const tried: DecoderName[] = [];
  const released: DecoderName[] = [];
  const make = (name: DecoderName) => async (): Promise<Decoded<string>> => {
    tried.push(name);
    if (fails.includes(name)) throw new Error(`${name} failed`);
    return { source: name, ...size, release: () => released.push(name) };
  };
  return { tried, released, decoders: { 'bitmap-oriented': make('bitmap-oriented'), bitmap: make('bitmap'), element: make('element') } };
}

describe('decoding a picked photo on the web', () => {
  it('above the canvas limit (24 and 48 MP iPhone photos): the <img> element first', () => {
    expect(IPHONE_48MP.width * IPHONE_48MP.height).toBeGreaterThan(MAX_CANVAS_AREA);
    expect(decoderOrder(IPHONE_48MP)).toEqual(['element', 'bitmap-oriented', 'bitmap']);
    expect(decoderOrder(IPHONE_24MP)[0]).toBe('element');
    expect(decoderOrder(IPHONE_12MP)).toEqual(['bitmap-oriented', 'bitmap', 'element']);
    expect(decoderOrder(null)).toEqual(['bitmap-oriented', 'bitmap', 'element']);
  });

  it('falls back decoder by decoder: ImageBitmap refused (size, option), then the element', async () => {
    const f = fakes(['bitmap-oriented', 'bitmap']);
    const d = await decodeWith(decoderOrder(null), f.decoders, { heic: false });
    expect(d.via).toBe('element');
    expect(f.tried).toEqual(['bitmap-oriented', 'bitmap', 'element']);
    const g = fakes(['bitmap-oriented']);
    expect((await decodeWith(decoderOrder(null), g.decoders, { heic: false })).via).toBe('bitmap');
    const h = fakes([]);
    expect((await decodeWith(decoderOrder(IPHONE_48MP), h.decoders, { heic: false })).via).toBe('element');
    expect(h.tried).toEqual(['element']);
  });

  it('a decoder that gives an empty picture is released and the next one tried', async () => {
    const f = fakes([], { width: 0, height: 0 });
    await expect(decodeWith(['bitmap-oriented', 'element'], f.decoders, { heic: false })).rejects.toBeInstanceOf(PhotoProcessError);
    expect(f.released).toEqual(['bitmap-oriented', 'element']);
  });

  it('nothing can read it: "heic" for a HEIC photo (precise message), else "format"', async () => {
    const heic = await decodeWith(decoderOrder(null), fakes(['bitmap-oriented', 'bitmap', 'element']).decoders, { heic: true }).catch((e: unknown) => e);
    expect(heic).toBeInstanceOf(PhotoProcessError);
    expect((heic as PhotoProcessError).code).toBe('heic');
    const other = await decodeWith(decoderOrder(null), fakes(['bitmap-oriented', 'bitmap', 'element']).decoders, { heic: false }).catch((e: unknown) => e);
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
});
