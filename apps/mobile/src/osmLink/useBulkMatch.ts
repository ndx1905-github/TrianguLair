/**
 * The bulk matching run (bulkRun.ts) for the screens: the app's OSM client, the base map's places
 * loaded on the device, the cells kept on the device; one run for the whole app.
 */
import { useCallback, useSyncExternalStore } from 'react';
import type { PlaceRecord } from '@triangulair/data';
import { osmLookupFromClient } from '@triangulair/import';

import { loadedBaseFeatures } from '../components/map/baseFeatures';
import { useData } from '../data/DataProvider';
import { osmClient } from '../osm/client';
import { basePoiFromFeature, type BasePoi } from '../places/basePoi';
import { bulkRun, cancelBulkMatch, resetBulkMatch, runListeners, startBulkMatch, type MatchRun } from './bulkRun';
import { deviceCellCache } from './cellCache';
import type { PlaceMatch } from './match';
import { refusedOf } from './review';
import { reviewState } from './useReview';

export { dropFromRun, networkKey, updateInRun, type MatchRun, type NetState } from './bulkRun';

/** The base map's named places with an OSM reference, each once. */
async function tilePlaces(): Promise<BasePoi[]> {
  const out = new Map<string, BasePoi>();
  for (const f of await loadedBaseFeatures()) {
    const p = basePoiFromFeature(f);
    if (p?.ref) out.set(`${p.ref.type}/${p.ref.id}`, p);
  }
  return [...out.values()];
}

export function useBulkMatch(): {
  run: MatchRun;
  start: (places: readonly PlaceRecord[]) => Promise<PlaceMatch[] | null>;
  cancel: () => void;
  reset: () => void;
} {
  const { repo } = useData();
  const run = useSyncExternalStore(
    (l) => {
      runListeners.add(l);
      return () => runListeners.delete(l);
    },
    bulkRun,
    bulkRun,
  );
  const start = useCallback(
    (places: readonly PlaceRecord[]) =>
      startBulkMatch(places, {
        lookup: osmLookupFromClient(osmClient()),
        tiles: tilePlaces,
        cache: deviceCellCache(),
        refused: (id) => refusedOf(reviewState(), id),
        isMine: (id) => {
          const s = repo.getMySaveForPlace(id);
          return !!s && s.deletedAt === null;
        },
      }),
    [repo],
  );
  return { run, start, cancel: cancelBulkMatch, reset: resetBulkMatch };
}
