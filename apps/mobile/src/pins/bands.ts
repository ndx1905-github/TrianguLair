/**
 * Color bands of a multi-tag pin: the pin body (round head) is split into up
 * to `max` horizontal bands of equal height, centered on the head and stacked
 * from the BOTTOM up in tag order: the main tag (first color) takes the bottom
 * band, which the pin extends down to its tip (the larger area). Bands are
 * returned in tag order (first = main tag = bottom). Pure logic, unit-tested.
 */
export interface Band {
  color: string;
  /** Top edge (inclusive), in pin viewBox units. */
  y0: number;
  /** Bottom edge, in pin viewBox units. */
  y1: number;
}

export interface BandOptions {
  /** Top of the pin body in viewBox units. */
  top: number;
  /** Bottom of the pin body in viewBox units. */
  bottom: number;
  /** Max number of bands (extra colors are dropped). */
  max: number;
  /** Color used when there is no color at all. */
  fallback: string;
}

/** Remove duplicate colors (two tags may share a color), keep order. */
export function uniqueColors(colors: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of colors) {
    const k = c.trim().toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(c);
    }
  }
  return out;
}

export function computeBands(colors: readonly string[], opts: BandOptions): Band[] {
  const { top, bottom, max, fallback } = opts;
  if (!(bottom > top)) throw new Error('computeBands: bottom must be > top');
  const list = uniqueColors(colors).slice(0, Math.max(1, Math.floor(max)));
  if (list.length === 0) list.push(fallback);
  const h = (bottom - top) / list.length;
  return list.map((color, i) => ({
    color,
    // The last (highest) band starts exactly on `top`, the first ends on `bottom` (no float drift).
    y0: i === list.length - 1 ? top : bottom - (i + 1) * h,
    y1: i === 0 ? bottom : bottom - i * h,
  }));
}
