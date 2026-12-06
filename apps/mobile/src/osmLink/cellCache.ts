/**
 * The OpenStreetMap places of each grid cell the bulk matching asked for, kept on this device for
 * a few days: running "Link to OpenStreetMap" again (or the review's search) asks the servers
 * nothing for cells already known. One device value per cell (`osmLink:cell:<key>`), an index of
 * the cells kept (oldest dropped past `MAX_CELLS`); only the tags the matching and a link use.
 * Pure but for `deviceCellCache` (the device values).
 */
import type { CellCache, OsmCandidate } from '@triangulair/import';

import { getSetting, removeSetting, setSetting } from '../data/deviceSettings';

export const CELL_TTL_MS = 5 * 24 * 3600_000;
export const MAX_CELLS = 400;
const INDEX_KEY = 'osmLink:cells';
const cellKey = (k: string) => `osmLink:cell:${k}`;

/** Tags kept with a cached place: its names, kind, cuisine, hours, contact and address. */
const KEPT_TAG = /^(name(:.+)?|alt_name|old_name|official_name|short_name|brand|amenity|shop|tourism|leisure|historic|craft|office|cuisine|opening_hours|website|phone|contact:(website|phone)|addr:.+|wikidata|wikimedia_commons)$/;

export function trimCandidate(c: OsmCandidate): OsmCandidate {
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(c.tags ?? {})) if (KEPT_TAG.test(k)) tags[k] = v;
  return {
    ref: c.ref,
    name: c.name,
    lat: Math.round(c.lat * 1e7) / 1e7,
    lon: Math.round(c.lon * 1e7) / 1e7,
    category: c.category,
    ...(c.address && { address: c.address }),
    ...(c.tags && { tags }),
  };
}

/** Where the cells are kept: device values in the app, a Map in the tests. */
export interface KeyValue {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** A cell cache over a key-value store; entries older than `ttlMs` are not used. */
export function cellCacheOn(kv: KeyValue, now: () => number = Date.now, ttlMs: number = CELL_TTL_MS, maxCells: number = MAX_CELLS): CellCache {
  const readIndex = (): string[] => {
    try {
      const v = JSON.parse(kv.get(INDEX_KEY) ?? '[]') as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };
  return {
    get(cell) {
      const raw = kv.get(cellKey(cell));
      if (!raw) return undefined;
      try {
        const o = JSON.parse(raw) as { at?: number; c?: OsmCandidate[] };
        if (typeof o.at !== 'number' || !Array.isArray(o.c) || now() - o.at > ttlMs) return undefined;
        return o.c;
      } catch {
        return undefined;
      }
    },
    set(cells) {
      const at = now();
      const index = readIndex().filter((k) => !cells.has(k));
      for (const [k, list] of cells) {
        kv.set(cellKey(k), JSON.stringify({ at, c: list.map(trimCandidate) }));
        index.push(k);
      }
      // The oldest written first in the index: dropped past the cap.
      while (index.length > maxCells) kv.remove(cellKey(index.shift()!));
      kv.set(INDEX_KEY, JSON.stringify(index));
    },
  };
}

export const deviceKeyValue: KeyValue = { get: getSetting, set: setSetting, remove: removeSetting };

export function deviceCellCache(): CellCache {
  return cellCacheOn(deviceKeyValue);
}
