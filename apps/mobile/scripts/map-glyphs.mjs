#!/usr/bin/env node
/**
 * Writes assets/map-glyphs/<id>@2x.png (drawn at pixel ratio 2): the base map's tiny white category glyphs for the phone apps
 * (MapLibre Native's <Images>), from src/components/map/poiGlyphs.ts (the web app draws the same
 * pixels at runtime). Run again after changing a glyph: `node scripts/map-glyphs.mjs`.
 * src/components/map/poiGlyphs.test.ts checks the files still match.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GLYPH_NAMES, GLYPH_SIZE, glyphImageId, rasterizeGlyph } from '../src/components/map/poiGlyphs.ts';
import { encodePng } from './png.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'map-glyphs');
mkdirSync(dir, { recursive: true });
for (const g of GLYPH_NAMES) {
  writeFileSync(join(dir, `${glyphImageId(g)}@2x.png`), encodePng(GLYPH_SIZE, GLYPH_SIZE, rasterizeGlyph(g)));
}
console.log(`map glyphs: ${GLYPH_NAMES.length} files in ${dir}`);
