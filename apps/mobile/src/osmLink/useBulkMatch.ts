/**
 * Runs the bulk matching (match.ts) for the screens: the base map's places loaded on the device,
 * then the import engine on Overpass (raced servers, batched bboxes), with progress and cancel.
 * The matches found are kept for the review (review.ts).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaceRecord } from '@triangulair/data';
import { osmLookupFromClient } from '@triangulair/import';

import { loadedBaseFeatures } from '../components/map/baseFeatures';
import { useData } from '../data/DataProvider';
import { osmClient } from '../osm/client';
import { basePoiFromFeature, type BasePoi } from '../places/basePoi';
import { findMatches, type PlaceMatch } from './match';
import { withMatches } from './review';
import { updateReview } from './useReview';

export type MatchRun =
  | { status: 'idle' }
  | { status: 'running'; done: number; total: number }
  | { status: 'done'; matches: PlaceMatch[] }
  | { status: 'error' };

/** The base map's named places with an OSM reference, each once. */
async function tilePlaces(): Promise<BasePoi[]> {
  const out = new Map<string, BasePoi>();
  for (const f of await loadedBaseFeatures()) {
    const p = basePoiFromFeature(f);
    if (p?.ref) out.set(`${p.ref.type}/${p.ref.id}`, p);
  }
  return [...out.values()];
}

export function useBulkMatch(): { run: MatchRun; start: (places: readonly PlaceRecord[]) => Promise<PlaceMatch[] | null>; cancel: () => void; reset: () => void } {
  const { repo } = useData();
  const [run, setRun] = useState<MatchRun>({ status: 'idle' });
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);

  const start = useCallback(
    async (places: readonly PlaceRecord[]) => {
      ctrl.current?.abort();
      const c = new AbortController();
      ctrl.current = c;
      setRun({ status: 'running', done: 0, total: places.length });
      try {
        const tiles = await tilePlaces();
        const matches = await findMatches(places, osmLookupFromClient(osmClient()), {
          signal: c.signal,
          tiles,
          isMine: (id) => {
            const s = repo.getMySaveForPlace(id);
            return !!s && s.deletedAt === null;
          },
          onProgress: (done, total) => !c.signal.aborted && setRun({ status: 'running', done, total }),
        });
        if (c.signal.aborted) return null;
        updateReview((s) => withMatches(s, matches, Date.now()));
        setRun({ status: 'done', matches });
        return matches;
      } catch {
        if (!c.signal.aborted) setRun({ status: 'error' });
        return null;
      }
    },
    [repo],
  );
  const cancel = useCallback(() => {
    ctrl.current?.abort();
    setRun({ status: 'idle' });
  }, []);
  const reset = useCallback(() => setRun({ status: 'idle' }), []);
  return { run, start, cancel, reset };
}
