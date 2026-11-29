import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { GLYPH_NAMES, GLYPH_SIZE, glyphImageId, rasterizeGlyph } from './poiGlyphs';

const { decodePng } = createRequire(import.meta.url)('../../../scripts/png.mjs') as {
  decodePng(file: Uint8Array): { width: number; height: number; rgba: Uint8Array };
};
const DIR = join(__dirname, '..', '..', '..', 'assets', 'map-glyphs');

describe('map glyphs (the tiny white symbols in the base map’s circles)', () => {
  it('white, partly transparent, not empty, not full', () => {
    for (const g of GLYPH_NAMES) {
      const px = rasterizeGlyph(g);
      expect(px.length).toBe(GLYPH_SIZE * GLYPH_SIZE * 4);
      let covered = 0;
      for (let i = 0; i < px.length; i += 4) {
        expect([px[i], px[i + 1], px[i + 2]]).toEqual([255, 255, 255]);
        covered += px[i + 3]! / 255;
      }
      const share = covered / (GLYPH_SIZE * GLYPH_SIZE);
      expect(share, g).toBeGreaterThan(0.08);
      expect(share, g).toBeLessThan(0.6);
    }
  });

  it('the phone apps’ PNG files match (run `node scripts/map-glyphs.mjs` after changing a glyph)', () => {
    for (const g of GLYPH_NAMES) {
      const png = decodePng(readFileSync(join(DIR, `${glyphImageId(g)}@2x.png`)));
      expect([png.width, png.height]).toEqual([GLYPH_SIZE, GLYPH_SIZE]);
      expect(Buffer.from(png.rgba).equals(Buffer.from(rasterizeGlyph(g))), g).toBe(true);
    }
  });
});
