/**
 * The places of the base map already loaded on this device (the `poi` layer of the OpenMapTiles
 * tiles the map holds now), for instant local search: "places around this spot", the map
 * screen's search, linking a place of mine to OpenStreetMap. No network.
 *
 * Each mounted map registers one query (Map.web.tsx: `querySourceFeatures` on the OpenMapTiles
 * source; Map.native.tsx: `queryRenderedFeatures` on the places layers drawn); `loadedBaseFeatures`
 * asks them all, briefly, and gives an empty list when no map is mounted (a link opened directly)
 * or none answers in time: the network sources then do the work.
 */
import type { TileFeatureLike } from './poiDuplicates';

export type { TileFeatureLike };

export type BaseFeatureQuery = () => Promise<readonly TileFeatureLike[]> | readonly TileFeatureLike[];

const queries = new Set<BaseFeatureQuery>();

/** Registers a map's query; returns its removal (on unmount). */
export function registerBaseFeatures(q: BaseFeatureQuery): () => void {
  queries.add(q);
  return () => {
    queries.delete(q);
  };
}

/** How long a map may take to answer (native queries cross the bridge). */
const ANSWER_MS = 600;

/** The base map's places loaded now, from every mounted map (errors and slow answers left out). */
export async function loadedBaseFeatures(timeoutMs = ANSWER_MS): Promise<TileFeatureLike[]> {
  const all = await Promise.all(
    [...queries].map(
      (q) =>
        new Promise<readonly TileFeatureLike[]>((resolve) => {
          const timer = setTimeout(() => resolve([]), timeoutMs);
          Promise.resolve()
            .then(q)
            .then(
              (r) => {
                clearTimeout(timer);
                resolve(r ?? []);
              },
              () => {
                clearTimeout(timer);
                resolve([]);
              },
            );
        }),
    ),
  );
  return all.flat();
}
