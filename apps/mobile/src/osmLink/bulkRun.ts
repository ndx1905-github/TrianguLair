/**
 * The bulk matching run (match.ts) behind the screens (useBulkMatch.ts): the base map's places loaded on the device and
 * the cells kept from earlier runs first, then the import engine (Overpass batches on three
 * servers, a Photon search by name for the places not found), with progress and cancel.
 *
 * One run for the whole app (a tiny external store, as useReview.ts): it goes on while I move
 * between the bulk tool and the review, its matches appear as they come (a few times a second at
 * most) and are written to the review as they come too, so I can work on the review meanwhile.
 * The status line says whether the servers are busy (retrying) or the device is offline.
 */
import type { PlaceRecord } from '@triangulair/data';
import type { CellCache, OsmLookup } from '@triangulair/import';

import { classifyOsmError, type OsmFailure } from '../osm/errors';
import type { BasePoi } from '../places/basePoi';
import { findMatches, type FindOptions, type PlaceMatch } from './match';
import { withMatches } from './review';
import { updateReview } from './useReview';

/** The servers as the run sees them: answering, or the last failure since the last answer. */
export type NetState = 'ok' | Exclude<OsmFailure, 'aborted'>;

/** The status line's message while matching, or for the places that could not be checked. */
export function networkKey(n: NetState, running: boolean): string | null {
  if (n === 'ok') return null;
  if (n === 'offline') return 'osmLink.netOffline';
  return running ? (n === 'busy' ? 'osmLink.netBusy' : 'osmLink.netUnreachable') : 'osmLink.netGaveUp';
}

export type MatchRun =
  | { status: 'idle' }
  | { status: 'running'; done: number; total: number; matches: PlaceMatch[]; network: NetState }
  | { status: 'done'; matches: PlaceMatch[]; network: NetState }
  | { status: 'error'; network: NetState };

/** How often the screens are told, and the review written, while matching (ms). */
const NOTIFY_MS = 250;
const REVIEW_MS = 1000;

let state: MatchRun = { status: 'idle' };
let ctrl: AbortController | null = null;
export const runListeners = new Set<() => void>();
const listeners = runListeners;
const emit = () => listeners.forEach((l) => l());

/** The current run (for the screens and the tests). */
export function bulkRun(): MatchRun {
  return state;
}

function set(next: MatchRun): void {
  state = next;
  emit();
}

export interface StartOptions {
  isMine?: (placeId: string) => boolean;
  /** The candidates I refused for a place ("Not this one"). */
  refused?: (placeId: string) => ReadonlySet<string>;
  /** The network (null: offline), the base map's places loaded (or a way to load them), the cell cache. */
  lookup: OsmLookup | null;
  tiles: readonly BasePoi[] | (() => Promise<readonly BasePoi[]>);
  cache?: CellCache;
  now?: () => number;
  batching?: FindOptions['batching'];
}

/**
 * Starts matching these places (a run already going is cancelled). Resolves with every match when
 * done, or null when cancelled or failed.
 */
export async function startBulkMatch(places: readonly PlaceRecord[], o: StartOptions): Promise<PlaceMatch[] | null> {
  ctrl?.abort();
  const c = new AbortController();
  ctrl = c;
  const now = o.now ?? Date.now;
  const known = new Map<string, PlaceMatch>();
  let done = 0;
  let total = places.length;
  let network: NetState = 'ok';
  let pending: PlaceMatch[] = [];
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  let reviewTimer: ReturnType<typeof setTimeout> | null = null;
  const order = new Map(places.map((p, i) => [p.id, i]));
  const sorted = () => [...known.values()].sort((a, b) => order.get(a.placeId)! - order.get(b.placeId)!);
  const notify = () => {
    if (notifyTimer || c.signal.aborted) return;
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      if (!c.signal.aborted && state.status === 'running') set({ status: 'running', done, total, matches: sorted(), network });
    }, NOTIFY_MS);
  };
  const flushReview = () => {
    if (reviewTimer) clearTimeout(reviewTimer);
    reviewTimer = null;
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    updateReview((s) => withMatches(s, batch, now()));
  };
  const toReview = (m: PlaceMatch) => {
    pending.push(m);
    if (!reviewTimer) reviewTimer = setTimeout(flushReview, REVIEW_MS);
  };
  set({ status: 'running', done: 0, total, matches: [], network });
  try {
    const tiles = typeof o.tiles === 'function' ? await o.tiles() : o.tiles;
    if (c.signal.aborted) return null;
    const matches = await findMatches(places, o.lookup, {
      signal: c.signal,
      tiles,
      ...(o.cache && { cache: o.cache }),
      ...(o.batching && { batching: o.batching }),
      ...(o.isMine && { isMine: o.isMine }),
      ...(o.refused && { refused: o.refused }),
      onProgress: (d, t) => {
        done = d;
        total = t;
        notify();
      },
      onMatch: (m, final) => {
        if (c.signal.aborted) return;
        known.set(m.placeId, m);
        if (final) toReview(m);
        notify();
      },
      onLookupError: (e) => {
        const f = classifyOsmError(e);
        if (f !== 'aborted') network = f;
        notify();
      },
      onLookupOk: () => {
        network = 'ok';
      },
    });
    if (c.signal.aborted) return null;
    if (notifyTimer) clearTimeout(notifyTimer);
    pending = matches;
    flushReview();
    set({ status: 'done', matches, network });
    return matches;
  } catch {
    if (notifyTimer) clearTimeout(notifyTimer);
    if (!c.signal.aborted) {
      flushReview();
      set({ status: 'error', network });
    }
    return null;
  } finally {
    if (ctrl === c) ctrl = null;
  }
}

/** Stops the run (the matches found so far stay in the review). */
export function cancelBulkMatch(): void {
  ctrl?.abort();
  ctrl = null;
  set({ status: 'idle' });
}

/** Back to "not started" (after linking the confident matches of a finished run). */
export function resetBulkMatch(): void {
  if (state.status !== 'running') set({ status: 'idle' });
}

/** These places are linked now: out of the run's matches (it may still be running). */
export function dropFromRun(placeIds: readonly string[]): void {
  if (state.status !== 'running' && state.status !== 'done') return;
  const gone = new Set(placeIds);
  set({ ...state, matches: state.matches.filter((m) => !gone.has(m.placeId)) });
}


/** A place's match changed by a decision (a candidate refused): the run shows it at once. */
export function updateInRun(placeId: string, fn: (m: PlaceMatch) => PlaceMatch): void {
  if (state.status !== 'running' && state.status !== 'done') return;
  set({ ...state, matches: state.matches.map((m) => (m.placeId === placeId ? fn(m) : m)) });
}
