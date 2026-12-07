/**
 * The bulk matching run (match.ts) behind the screens (useBulkMatch.ts): the base map's places loaded on the device and
 * the cells kept from earlier runs first, then the import engine (Overpass batches on three
 * servers, a Photon search by name for the places not found), with progress and cancel.
 *
 * One run for the whole app (a tiny external store, as useReview.ts): it goes on while I move
 * between the bulk tool and the review, its matches appear as they come (a few times a second at
 * most) and are written to the review as they come too, so I can work on the review meanwhile.
 * The status line says whether the servers are busy (retrying) or the device is offline.
 *
 * A run may resume an earlier one (lastRun.ts): the results kept are shown at once and only the
 * other places are asked. The places still not checked at the end get a second, patient try:
 * one request at a time, a few cells per request, a longer timeout, each place also searched by
 * name (Photon). Each outcome is kept on the device with when it was found.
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

/** `patient`: the second, slower try of the places not checked. */
export type RunPhase = 'first' | 'patient';

export type MatchRun =
  | { status: 'idle' }
  | { status: 'running'; done: number; total: number; matches: PlaceMatch[]; network: NetState; phase?: RunPhase }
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
  /** The results kept from an earlier run: shown at once, not asked again. */
  previous?: readonly PlaceMatch[];
  /** The order to show the places in (place ids; default: the kept ones, then the others). */
  order?: readonly string[];
  /**
   * The second, patient try of the places not checked (a lookup with a longer timeout, and its
   * batching: one request at a time, a few cells each). None: no second try.
   */
  patient?: { lookup: OsmLookup | null; batching?: FindOptions['batching'] };
  /** Each place's final outcome (lastRun.ts keeps them on the device). */
  onOutcomes?: (matches: readonly PlaceMatch[], now: number) => void;
  /** The run is over (done, failed or cancelled): what it did, for the technical log. */
  onReport?: (r: RunReport) => void;
}

/** What a run did (counts only). */
export interface RunReport {
  outcome: 'done' | 'error' | 'cancelled';
  /** Places kept from an earlier run, asked, not checked after the first try, after the patient one. */
  kept: number;
  asked: number;
  failedFirst: number;
  failedAfter: number;
  ms: number;
}

/** The patient try's batching: one request at a time, a few cells each, one search at a time. */
export const PATIENT_BATCHING: NonNullable<FindOptions['batching']> = { concurrency: 1, maxBBoxesPerRequest: 4, searchConcurrency: 1 };

/**
 * Starts matching these places (a run already going is cancelled), after the results kept from an
 * earlier run (`previous`). Resolves with every match (kept and new) when done, or null when
 * cancelled or failed.
 */
export async function startBulkMatch(places: readonly PlaceRecord[], o: StartOptions): Promise<PlaceMatch[] | null> {
  ctrl?.abort();
  const c = new AbortController();
  ctrl = c;
  const now = o.now ?? Date.now;
  const began = now();
  const asked = new Set(places.map((p) => p.id));
  const previous = (o.previous ?? []).filter((m) => !asked.has(m.placeId));
  const known = new Map<string, PlaceMatch>(previous.map((m) => [m.placeId, m]));
  const base = previous.length;
  let done = base;
  let total = base + places.length;
  let network: NetState = 'ok';
  let phase: RunPhase = 'first';
  let pending: PlaceMatch[] = [];
  let finals: PlaceMatch[] = [];
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  let reviewTimer: ReturnType<typeof setTimeout> | null = null;
  let failedFirst = 0;
  const order = new Map([...(o.order ?? []), ...previous.map((m) => m.placeId), ...places.map((p) => p.id)].map((id, i) => [id, i] as const).reverse());
  const sorted = () => [...known.values()].sort((a, b) => order.get(a.placeId)! - order.get(b.placeId)!);
  let reported = false;
  const report = (outcome: RunReport['outcome'], failedAfter: number) => {
    if (reported) return;
    reported = true;
    o.onReport?.({ outcome, kept: base, asked: places.length, failedFirst, failedAfter, ms: now() - began });
  };
  const notify = () => {
    if (notifyTimer || c.signal.aborted) return;
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      if (!c.signal.aborted && state.status === 'running') set({ status: 'running', done, total, matches: sorted(), network, phase });
    }, NOTIFY_MS);
  };
  const flushReview = () => {
    if (reviewTimer) clearTimeout(reviewTimer);
    reviewTimer = null;
    if (pending.length > 0) {
      const batch = pending;
      pending = [];
      updateReview((s) => withMatches(s, batch, now()));
    }
    if (finals.length > 0) {
      const batch = finals;
      finals = [];
      o.onOutcomes?.(batch, now());
    }
  };
  const toReview = (m: PlaceMatch) => {
    pending.push(m);
    finals.push(m);
    if (!reviewTimer) reviewTimer = setTimeout(flushReview, REVIEW_MS);
  };
  const find = (list: readonly PlaceRecord[], lookup: OsmLookup | null, tiles: readonly BasePoi[], batching: FindOptions['batching'], offset: number) =>
    findMatches(list, lookup, {
      signal: c.signal,
      tiles,
      ...(o.cache && { cache: o.cache }),
      ...(batching && { batching }),
      ...(o.isMine && { isMine: o.isMine }),
      ...(o.refused && { refused: o.refused }),
      onProgress: (d, t) => {
        done = offset + d;
        total = offset + t;
        notify();
      },
      onMatch: (m, final) => {
        if (c.signal.aborted) return;
        // The patient try only replaces a place not checked by a better outcome.
        if (phase === 'patient' && m.kind === 'failed') return;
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
  set({ status: 'running', done, total, matches: sorted(), network, phase });
  try {
    const tiles = typeof o.tiles === 'function' ? await o.tiles() : o.tiles;
    if (c.signal.aborted) return null;
    const first = await find(places, o.lookup, tiles, o.batching, base);
    if (c.signal.aborted) return null;
    for (const m of first) known.set(m.placeId, m);
    let failed = places.filter((p) => known.get(p.id)?.kind === 'failed');
    failedFirst = failed.length;
    if (failed.length > 0 && o.patient?.lookup) {
      // The second, patient try: the places not checked only, one request at a time.
      phase = 'patient';
      flushReview();
      set({ status: 'running', done: total - failed.length, total, matches: sorted(), network, phase });
      const again = await find(failed, o.patient.lookup, tiles, o.patient.batching ?? PATIENT_BATCHING, total - failed.length);
      if (c.signal.aborted) return null;
      for (const m of again) if (m.kind !== 'failed') known.set(m.placeId, m);
      failed = failed.filter((p) => known.get(p.id)?.kind === 'failed');
    }
    if (notifyTimer) clearTimeout(notifyTimer);
    const matches = sorted();
    flushReview();
    set({ status: 'done', matches, network: failed.length > 0 ? network : 'ok' });
    report('done', failed.length);
    return matches;
  } catch {
    if (notifyTimer) clearTimeout(notifyTimer);
    if (!c.signal.aborted) {
      flushReview();
      set({ status: 'error', network });
      report('error', -1);
    }
    return null;
  } finally {
    if (ctrl === c) ctrl = null;
    if (c.signal.aborted) report('cancelled', -1);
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
