/**
 * The bulk matching run (bulkRun.ts) for the screens: the app's OSM client, the base map's places
 * loaded on the device, the cells kept on the device; one run for the whole app. Each outcome is
 * kept on the device (lastRun.ts); what each server answered goes to the technical log.
 */
import { useCallback, useSyncExternalStore } from 'react';
import type { PlaceRecord } from '@triangulair/data';
import { osmLookupFromClient } from '@triangulair/import';

import { loadedBaseFeatures } from '../components/map/baseFeatures';
import { useData } from '../data/DataProvider';
import { osmClient } from '../osm/client';
import { basePoiFromFeature, type BasePoi } from '../places/basePoi';
import { beginNetLog, endNetLog, netLogLine } from '../osm/netLog';
import { useMaybeSync } from '../sync/SyncProvider';
import { bulkRun, cancelBulkMatch, resetBulkMatch, runListeners, startBulkMatch, type MatchRun, type RunReport } from './bulkRun';
import { withOutcomes } from './lastRun';
import { updateLastRun } from './useLastRun';
import { deviceCellCache } from './cellCache';
import type { PlaceMatch } from './match';
import { refusedOf } from './review';
import { reviewState } from './useReview';

export { dropFromRun, networkKey, updateInRun, type MatchRun, type NetState, type RunPhase } from './bulkRun';

/** The patient try's per-request timeout (the first try's is 15 s): a busy server gets time to answer. */
export const PATIENT_TIMEOUT_MS = 45_000;

/** One line of the technical log for a run: the counts, then each server's answers. */
export function runLogLine(r: RunReport, servers: string, at: number): string {
  const counts = `kept=${r.kept} asked=${r.asked} notChecked=${r.failedFirst}${r.failedAfter >= 0 ? `→${r.failedAfter} after the patient try` : ''}`;
  return `${new Date(at).toISOString()} OSM link ${r.outcome} in ${Math.round(r.ms / 1000)} s: ${counts}${servers ? ` | ${servers}` : ''}`;
}

/** The base map's named places with an OSM reference, each once (loaded now by the maps mounted). */
export async function tilePlaces(): Promise<BasePoi[]> {
  const out = new Map<string, BasePoi>();
  for (const f of await loadedBaseFeatures()) {
    const p = basePoiFromFeature(f);
    if (p?.ref) out.set(`${p.ref.type}/${p.ref.id}`, p);
  }
  return [...out.values()];
}

export function useBulkMatch(): {
  run: MatchRun;
  /** Searches these places; `previous`: results kept from an earlier run, shown and not asked again. */
  start: (places: readonly PlaceRecord[], o?: { previous?: readonly PlaceMatch[]; order?: readonly string[] }) => Promise<PlaceMatch[] | null>;
  cancel: () => void;
  reset: () => void;
} {
  const { repo } = useData();
  const sync = useMaybeSync();
  const run = useSyncExternalStore(
    (l) => {
      runListeners.add(l);
      return () => runListeners.delete(l);
    },
    bulkRun,
    bulkRun,
  );
  const start = useCallback(
    (places: readonly PlaceRecord[], o: { previous?: readonly PlaceMatch[]; order?: readonly string[] } = {}) => {
      beginNetLog();
      return startBulkMatch(places, {
        lookup: osmLookupFromClient(osmClient()),
        patient: { lookup: osmLookupFromClient(osmClient(), { timeoutMs: PATIENT_TIMEOUT_MS }) },
        ...(o.previous && { previous: o.previous }),
        ...(o.order && { order: o.order }),
        onOutcomes: (found, now) => updateLastRun((s) => withOutcomes(s, found, now)),
        onReport: (r) => sync?.note(runLogLine(r, netLogLine(endNetLog()), Date.now())),
        tiles: tilePlaces,
        cache: deviceCellCache(),
        refused: (id) => refusedOf(reviewState(), id),
        isMine: (id) => {
          const s = repo.getMySaveForPlace(id);
          return !!s && s.deletedAt === null;
        },
      });
    },
    [repo, sync],
  );
  return { run, start, cancel: cancelBulkMatch, reset: resetBulkMatch };
}
