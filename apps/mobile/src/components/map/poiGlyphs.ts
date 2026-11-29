/**
 * The tiny white category glyphs drawn inside the base map's shop and place circles, and inside the
 * drinking water badge (mapOverlays.ts). Simple shapes (no sprite: OpenFreeMap's sprite icons are
 * coloured pictograms, not white glyphs, and the app's own style has no sprite), rasterized here:
 *
 * - web: at runtime, into `map.addImage` (Map.web.tsx);
 * - native: from the PNG files of assets/map-glyphs/, written by scripts/map-glyphs.mjs from this
 *   very module (a unit test checks the files still match), given to MapLibre with <Images>.
 *
 * Pure and dependency-free (the script imports it with Node's type stripping).
 */

/** Image ids, as the overlay layers name them. */
export const GLYPH_NAMES = ['food', 'cafe', 'bar', 'shop', 'culture', 'health', 'nature', 'rail', 'drop'] as const;
export type GlyphName = (typeof GLYPH_NAMES)[number];

export const glyphImageId = (g: GlyphName): string => `tl-glyph-${g}`;

/** Pixels per side of a glyph image, drawn at GLYPH_PIXEL_RATIO (so 10 × 10 on screen). */
export const GLYPH_SIZE = 20;
export const GLYPH_PIXEL_RATIO = 2;

type Shape =
  | { k: 'rect'; x0: number; y0: number; x1: number; y1: number; r?: number }
  | { k: 'circle'; cx: number; cy: number; r: number }
  | { k: 'ring'; cx: number; cy: number; r: number; w: number; topOnly?: boolean }
  | { k: 'line'; x0: number; y0: number; x1: number; y1: number; w: number }
  | { k: 'poly'; pts: [number, number][] };

/** The shapes of each glyph, on a 20 × 20 grid. */
const SHAPES: Record<GlyphName, { add: Shape[]; cut?: Shape[] }> = {
  // Fork and knife.
  food: {
    add: [
      { k: 'line', x0: 7, y0: 3, x1: 7, y1: 17, w: 1.8 },
      { k: 'line', x0: 4.6, y0: 3, x1: 4.6, y1: 7.5, w: 1.3 },
      { k: 'line', x0: 9.4, y0: 3, x1: 9.4, y1: 7.5, w: 1.3 },
      { k: 'rect', x0: 4, y0: 7, x1: 10, y1: 9, r: 1 },
      { k: 'line', x0: 14, y0: 10, x1: 14, y1: 17, w: 1.8 },
      { k: 'rect', x0: 12.4, y0: 3, x1: 15.6, y1: 11, r: 1.6 },
    ],
  },
  // A cup on its saucer.
  cafe: {
    add: [
      { k: 'rect', x0: 3.5, y0: 6, x1: 13, y1: 14.5, r: 2.2 },
      { k: 'ring', cx: 13.6, cy: 9.6, r: 2.6, w: 1.5 },
      { k: 'line', x0: 3, y0: 17, x1: 15, y1: 17, w: 1.6 },
    ],
  },
  // A cocktail glass.
  bar: {
    add: [
      { k: 'poly', pts: [[3.5, 4], [16.5, 4], [10, 11]] },
      { k: 'line', x0: 10, y0: 10, x1: 10, y1: 16, w: 1.7 },
      { k: 'line', x0: 6.5, y0: 16.5, x1: 13.5, y1: 16.5, w: 1.7 },
    ],
  },
  // A shopping bag.
  shop: {
    add: [
      { k: 'rect', x0: 4, y0: 7, x1: 16, y1: 17, r: 1.4 },
      { k: 'ring', cx: 10, cy: 7, r: 3.3, w: 1.5, topOnly: true },
    ],
  },
  // A star.
  culture: { add: [{ k: 'poly', pts: star(10, 10.6, 7.6, 3.2) }] },
  // A plus.
  health: {
    add: [
      { k: 'rect', x0: 7.6, y0: 3.5, x1: 12.4, y1: 16.5, r: 0.8 },
      { k: 'rect', x0: 3.5, y0: 7.6, x1: 16.5, y1: 12.4, r: 0.8 },
    ],
  },
  // A tree.
  nature: {
    add: [
      { k: 'circle', cx: 10, cy: 8, r: 5.6 },
      { k: 'rect', x0: 9, y0: 11, x1: 11, y1: 17.5 },
    ],
  },
  // A train front.
  rail: {
    add: [
      { k: 'rect', x0: 5, y0: 3, x1: 15, y1: 14.5, r: 2.4 },
      { k: 'line', x0: 7.5, y0: 15.5, x1: 6, y1: 17.5, w: 1.5 },
      { k: 'line', x0: 12.5, y0: 15.5, x1: 14, y1: 17.5, w: 1.5 },
    ],
    cut: [
      { k: 'rect', x0: 6.6, y0: 4.8, x1: 13.4, y1: 9, r: 0.8 },
      { k: 'circle', cx: 7.6, cy: 12, r: 1 },
      { k: 'circle', cx: 12.4, cy: 12, r: 1 },
    ],
  },
  // A drop of water.
  drop: {
    add: [
      { k: 'circle', cx: 10, cy: 12.2, r: 5 },
      { k: 'poly', pts: [[10, 2], [5.2, 10.6], [14.8, 10.6]] },
    ],
  },
};

function star(cx: number, cy: number, outer: number, inner: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function inside(s: Shape, x: number, y: number): boolean {
  switch (s.k) {
    case 'rect': {
      if (x < s.x0 || x > s.x1 || y < s.y0 || y > s.y1) return false;
      const r = s.r ?? 0;
      if (r <= 0) return true;
      const qx = Math.max(s.x0 + r - x, 0, x - (s.x1 - r));
      const qy = Math.max(s.y0 + r - y, 0, y - (s.y1 - r));
      return qx * qx + qy * qy <= r * r;
    }
    case 'circle':
      return (x - s.cx) ** 2 + (y - s.cy) ** 2 <= s.r * s.r;
    case 'ring': {
      if (s.topOnly && y > s.cy) return false;
      const d = Math.hypot(x - s.cx, y - s.cy);
      return Math.abs(d - s.r) <= s.w / 2;
    }
    case 'line': {
      const dx = s.x1 - s.x0;
      const dy = s.y1 - s.y0;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - s.x0) * dx + (y - s.y0) * dy) / len2));
      return Math.hypot(x - (s.x0 + t * dx), y - (s.y0 + t * dy)) <= s.w / 2;
    }
    case 'poly': {
      let on = false;
      for (let i = 0, j = s.pts.length - 1; i < s.pts.length; j = i++) {
        const [xi, yi] = s.pts[i]!;
        const [xj, yj] = s.pts[j]!;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) on = !on;
      }
      return on;
    }
  }
}

/** The glyph's pixels: white, straight (not premultiplied) alpha, RGBA rows, 4 × 4 supersampled. */
export function rasterizeGlyph(g: GlyphName, size = GLYPH_SIZE): Uint8Array {
  const { add, cut = [] } = SHAPES[g];
  const out = new Uint8Array(size * size * 4);
  const n = 4;
  const scale = 20 / size;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const x = (px + (sx + 0.5) / n) * scale;
          const y = (py + (sy + 0.5) / n) * scale;
          if (add.some((s) => inside(s, x, y)) && !cut.some((s) => inside(s, x, y))) hits++;
        }
      }
      const i = (py * size + px) * 4;
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = Math.round((hits / (n * n)) * 255);
    }
  }
  return out;
}
