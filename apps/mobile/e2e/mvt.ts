/**
 * A tiny Mapbox Vector Tile encoder for the end-to-end tests: mocked OpenMapTiles tiles holding a
 * few made-up features (points and lines with string or integer properties and an optional id),
 * placed in whichever tile of a request covers them.
 */
export interface MockFeature {
  layer: string;
  id?: number;
  /** [lon, lat] for a point, a list of them for a line. */
  point?: [number, number];
  line?: [number, number][];
  properties: Record<string, string | number>;
}

const EXTENT = 4096;
const BUFFER = 128;

class Writer {
  bytes: number[] = [];
  varint(n: number): this {
    let v = n;
    while (v >= 0x80) {
      this.bytes.push((v % 0x80) | 0x80);
      v = Math.floor(v / 0x80);
    }
    this.bytes.push(v);
    return this;
  }
  tag(field: number, wire: number): this {
    return this.varint(field * 8 + wire);
  }
  message(field: number, w: Writer): this {
    this.tag(field, 2).varint(w.bytes.length);
    this.bytes.push(...w.bytes);
    return this;
  }
  string(field: number, s: string): this {
    const b = Buffer.from(s, 'utf8');
    this.tag(field, 2).varint(b.length);
    this.bytes.push(...b);
    return this;
  }
  packed(field: number, values: number[]): this {
    const w = new Writer();
    for (const v of values) w.varint(v);
    return this.message(field, w);
  }
}

const zigzag = (n: number) => (n << 1) ^ (n >> 31);

function tileXY(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const r = (lat * Math.PI) / 180;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n];
}

function geometry(points: [number, number][], z: number, x: number, y: number): { cmds: number[]; inside: boolean } {
  let cx = 0;
  let cy = 0;
  let inside = false;
  const cmds: number[] = [];
  points.forEach(([lon, lat], i) => {
    const [tx, ty] = tileXY(lon, lat, z);
    const px = Math.round((tx - x) * EXTENT);
    const py = Math.round((ty - y) * EXTENT);
    if (px >= -BUFFER && px <= EXTENT + BUFFER && py >= -BUFFER && py <= EXTENT + BUFFER) inside = true;
    if (i === 0) cmds.push(1 | (1 << 3));
    else if (i === 1) cmds.push(2 | ((points.length - 1) << 3));
    cmds.push(zigzag(px - cx), zigzag(py - cy));
    cx = px;
    cy = py;
  });
  return { cmds, inside };
}

/** The tile z/x/y of a set of features (empty layers left out). */
export function encodeTile(features: MockFeature[], z: number, x: number, y: number): Buffer {
  const tile = new Writer();
  const layers = [...new Set(features.map((f) => f.layer))];
  for (const name of layers) {
    const keys: string[] = [];
    const values: (string | number)[] = [];
    const layer = new Writer().tag(15, 0).varint(2).string(1, name);
    let count = 0;
    for (const f of features.filter((x) => x.layer === name)) {
      const pts = f.point ? [f.point] : (f.line ?? []);
      const g = geometry(pts, z, x, y);
      if (!g.inside) continue;
      const tags: number[] = [];
      for (const [k, v] of Object.entries(f.properties)) {
        let ki = keys.indexOf(k);
        if (ki < 0) ki = keys.push(k) - 1;
        let vi = values.indexOf(v);
        if (vi < 0) vi = values.push(v) - 1;
        tags.push(ki, vi);
      }
      const feature = new Writer();
      if (f.id !== undefined) feature.tag(1, 0).varint(f.id);
      feature.packed(2, tags).tag(3, 0).varint(f.point ? 1 : 2).packed(4, g.cmds);
      layer.message(2, feature);
      count++;
    }
    if (!count) continue;
    for (const k of keys) layer.string(3, k);
    for (const v of values) {
      const val = new Writer();
      if (typeof v === 'string') val.string(1, v);
      else val.tag(5, 0).varint(v); // uint_value
      layer.message(4, val);
    }
    layer.tag(5, 0).varint(EXTENT);
    tile.message(3, layer);
  }
  return Buffer.from(tile.bytes);
}
