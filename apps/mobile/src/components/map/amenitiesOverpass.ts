/**
 * Public toilets and drinking water for a base map whose tiles do not carry them (a custom style in
 * another schema than OpenMapTiles): amenity=toilets, and amenity=drinking_water, man_made=water_tap
 * with drinking_water=yes and amenity=fountain with drinking_water=yes, of the visible area, from
 * Overpass through the app's OSM client (its rate limits, endpoints and failover, packages/osm),
 * only from zoom 15, debounced, in zoom-15 tiles kept in memory for the session (a tile is asked
 * once, for both kinds: the map's layers pick theirs by the `kind` property).
 */
import type { FeatureCollection, Point } from 'geojson';

export const AMENITIES_FETCH_MIN_ZOOM = 15;
const TILE_ZOOM = 15;
/** Tiles asked per camera stop at most (a phone screen at zoom 15 covers about 4 to 9). */
const MAX_TILES_PER_UPDATE = 12;
/** Tiles kept in memory (oldest dropped first). */
const MAX_TILES_CACHED = 400;
/** A tile that failed is asked again after this. */
const RETRY_MS = 5 * 60_000;
const DEBOUNCE_MS = 700;

export interface TileXY {
  x: number;
  y: number;
}

export interface BBoxLike {
  south: number;
  west: number;
  north: number;
  east: number;
}

function lon2x(lon: number, z: number): number {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

function lat2y(lat: number, z: number): number {
  const r = (Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

function x2lon(x: number, z: number): number {
  return (x / 2 ** z) * 360 - 180;
}

function y2lat(y: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

/** The zoom-`z` tiles covering a bbox ([west, south, east, north]), centre first. */
export function tilesFor(bbox: [number, number, number, number], z = TILE_ZOOM): TileXY[] {
  const [w, s, e, n] = bbox;
  const max = 2 ** z - 1;
  const x0 = Math.max(0, lon2x(w, z));
  const x1 = Math.min(max, lon2x(e, z));
  const y0 = Math.max(0, lat2y(n, z));
  const y1 = Math.min(max, lat2y(s, z));
  const out: TileXY[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ x, y });
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return out.sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
}

export function tileBBox(t: TileXY, z = TILE_ZOOM): BBoxLike {
  return { west: x2lon(t.x, z), east: x2lon(t.x + 1, z), north: y2lat(t.y, z), south: y2lat(t.y + 1, z) };
}

const coord = (n: number) => n.toFixed(6);

export function buildAmenitiesQuery(b: BBoxLike, timeoutSec = 25): string {
  const bb = [b.south, b.west, b.north, b.east].map(coord).join(',');
  return (
    `[out:json][timeout:${timeoutSec}];\n(\n` +
    `nwr["amenity"="toilets"](${bb});\n` +
    `nwr["amenity"="drinking_water"](${bb});\n` +
    `nwr["man_made"="water_tap"]["drinking_water"="yes"](${bb});\n` +
    `nwr["amenity"="fountain"]["drinking_water"="yes"](${bb});\n` +
    `);\nout tags center qt 400;`
  );
}

interface OverpassElementLike {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export type AmenityKind = 'toilets' | 'drinking_water';
export type AmenityFeatures = FeatureCollection<Point, { id: string; kind: AmenityKind }>;

export function amenityKind(tags: Record<string, string> | undefined): AmenityKind | null {
  if (!tags) return null;
  if (tags.amenity === 'toilets') return 'toilets';
  if (tags.amenity === 'drinking_water') return tags.drinking_water === 'no' ? null : 'drinking_water';
  if ((tags.man_made === 'water_tap' || tags.amenity === 'fountain') && tags.drinking_water === 'yes') return 'drinking_water';
  return null;
}

export function toFeatures(elements: OverpassElementLike[]): AmenityFeatures['features'] {
  const out: AmenityFeatures['features'] = [];
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    const kind = amenityKind(el.tags);
    if (typeof lat !== 'number' || typeof lon !== 'number' || !kind) continue;
    out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { id: `${el.type}/${el.id}`, kind } });
  }
  return out;
}

export type AmenitiesQuery = (ql: string, signal: AbortSignal) => Promise<{ elements: OverpassElementLike[] }>;

export interface AmenitiesLoaderOptions {
  query: AmenitiesQuery;
  onData: (data: AmenityFeatures) => void;
  debounceMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

/** One per map. `update` after each camera stop; `dispose` when the map goes away. */
export class AmenitiesLoader {
  private readonly tiles = new Map<string, AmenityFeatures['features']>();
  private readonly failed = new Map<string, number>();
  private timer: unknown = null;
  private abort: AbortController | null = null;
  private region: { bbox: [number, number, number, number]; zoom: number } | null = null;
  private disposed = false;

  constructor(private readonly o: AmenitiesLoaderOptions) {}

  update(region: { bbox: [number, number, number, number]; zoom: number }): void {
    this.region = region;
    const clear = this.o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    const set = this.o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    if (this.timer) clear(this.timer);
    this.timer = set(() => {
      this.timer = null;
      void this.run();
    }, this.o.debounceMs ?? DEBOUNCE_MS);
  }

  dispose(): void {
    this.disposed = true;
    this.abort?.abort();
    if (this.timer) (this.o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
  }

  /** The amenities of every tile loaded so far (the map draws them from zoom 16). */
  data(): AmenityFeatures {
    const seen = new Set<string>();
    const features: AmenityFeatures['features'] = [];
    for (const list of this.tiles.values()) {
      for (const f of list) {
        if (seen.has(f.properties.id)) continue;
        seen.add(f.properties.id);
        features.push(f);
      }
    }
    return { type: 'FeatureCollection', features };
  }

  /** Loads the missing tiles of the last region, one query at a time. */
  async run(): Promise<void> {
    const r = this.region;
    if (!r || r.zoom < AMENITIES_FETCH_MIN_ZOOM || this.disposed) return;
    this.abort?.abort();
    const ctrl = new AbortController();
    this.abort = ctrl;
    const now = this.o.now ?? Date.now;
    const todo = tilesFor(r.bbox)
      .filter((t) => {
        const k = `${t.x}/${t.y}`;
        if (this.tiles.has(k)) return false;
        const f = this.failed.get(k);
        return f === undefined || now() - f > RETRY_MS;
      })
      .slice(0, MAX_TILES_PER_UPDATE);
    for (const t of todo) {
      if (ctrl.signal.aborted || this.disposed) return;
      const k = `${t.x}/${t.y}`;
      try {
        const res = await this.o.query(buildAmenitiesQuery(tileBBox(t)), ctrl.signal);
        this.tiles.set(k, toFeatures(res.elements ?? []));
        this.failed.delete(k);
        while (this.tiles.size > MAX_TILES_CACHED) this.tiles.delete(this.tiles.keys().next().value!);
        if (!this.disposed) this.o.onData(this.data());
      } catch {
        if (ctrl.signal.aborted) return;
        // Busy or offline: stop this round, ask again later.
        this.failed.set(k, now());
        return;
      }
    }
  }
}
