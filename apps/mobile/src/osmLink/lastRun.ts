/**
 * The last bulk search's outcome for each place, kept on this device with when it was found: run
 * again ("Retry the N not checked", or opening the tool later), only the places that could not be
 * checked are asked again; the others keep their result (their candidates are in the review,
 * review.ts). A place moved or renamed since, a result too old, or a place never searched is
 * searched again too. "Re-check everything" asks for every place (the cells kept on the device,
 * cellCache.ts, still spare the servers).
 *
 * Only on this device: the outcome, my name and position for the place when searched (to tell a
 * change), never written to my document. Pure but for `loadLastRun` / `saveLastRun`.
 */
import { haversineM, type PlaceRecord } from '@triangulair/data';

import { getSetting, setSetting } from '../data/deviceSettings';
import type { MatchKind, PlaceMatch } from './match';
import type { ReviewState } from './review';

export const LAST_RUN_KEY = 'osmLink:lastRun';
/** A result older than this is searched again (OpenStreetMap changes). */
export const RESULT_MAX_AGE_MS = 30 * 24 * 3600_000;
/** A place moved farther than this since it was searched is searched again (meters). */
export const MOVED_M = 15;
/** Places remembered (the oldest dropped past it). */
const MAX_PLACES = 5000;

/** One place's outcome: its kind, and my name and position for it when searched. */
export interface RunOutcome {
  kind: MatchKind;
  name: string;
  lat: number;
  lon: number;
  /** When (ms). */
  at: number;
}

export interface LastRun {
  v: 1;
  /** When a search last wrote here (ms; 0 never). */
  at: number;
  outcomes: Record<string, RunOutcome>;
}

export const emptyLastRun = (): LastRun => ({ v: 1, at: 0, outcomes: {} });

const KINDS: readonly MatchKind[] = ['confident', 'doubtful', 'none', 'failed'];
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Reads a stored value; anything unreadable is no last run. */
export function parseLastRun(text: string | null): LastRun {
  if (!text) return emptyLastRun();
  try {
    const o = JSON.parse(text) as Partial<LastRun>;
    if (!o || o.v !== 1 || typeof o.outcomes !== 'object' || !o.outcomes) return emptyLastRun();
    const outcomes: Record<string, RunOutcome> = {};
    for (const [id, r] of Object.entries(o.outcomes)) {
      const lat = num(r?.lat);
      const lon = num(r?.lon);
      const at = num(r?.at);
      if (!r || !KINDS.includes(r.kind) || typeof r.name !== 'string' || lat === null || lon === null || at === null) continue;
      outcomes[id] = { kind: r.kind, name: r.name, lat, lon, at };
    }
    return { v: 1, at: num(o.at) ?? 0, outcomes };
  } catch {
    return emptyLastRun();
  }
}

export function loadLastRun(): LastRun {
  return parseLastRun(getSetting(LAST_RUN_KEY));
}

export function saveLastRun(r: LastRun): void {
  setSetting(LAST_RUN_KEY, JSON.stringify(r));
}

/** Records the outcomes of a search (the newest replace the older ones of the same places). */
export function withOutcomes(r: LastRun, found: readonly PlaceMatch[], now: number): LastRun {
  if (found.length === 0) return r;
  const outcomes = { ...r.outcomes };
  for (const m of found) outcomes[m.placeId] = { kind: m.kind, name: m.name, lat: m.lat, lon: m.lon, at: now };
  const ids = Object.keys(outcomes);
  if (ids.length > MAX_PLACES) {
    ids.sort((a, b) => outcomes[a]!.at - outcomes[b]!.at);
    for (const id of ids.slice(0, ids.length - MAX_PLACES)) delete outcomes[id];
  }
  return { v: 1, at: now, outcomes };
}

/** My place moved or was renamed since it was searched. */
export function changedSince(p: Pick<PlaceRecord, 'name' | 'lat' | 'lon'>, o: Pick<RunOutcome, 'name' | 'lat' | 'lon'>): boolean {
  return p.name !== o.name || haversineM(p, o) > MOVED_M;
}

/** Why a place is searched again. */
export type RecheckReason = 'failed' | 'changed' | 'old' | 'never';

/** What the last search leaves: the results kept, and the places to search again (with why). */
export interface ResumePlan {
  /** The places whose result is kept (from the review's candidates), in the order given. */
  kept: PlaceMatch[];
  /** The places to search again, in the order given. */
  recheck: PlaceRecord[];
  why: Record<string, RecheckReason>;
  /** When the results kept were found (the newest; 0 when none is kept). */
  at: number;
}

/**
 * Splits my places between the results kept from earlier searches and those to search again: a
 * place not checked last time (servers busy), moved or renamed since, whose result is older than
 * `maxAgeMs`, or never searched (or whose candidates the review no longer has). A place the review
 * has a result for but the last run does not know (found before this version, or by the review's
 * own search) keeps it.
 */
export function planResume(
  places: readonly PlaceRecord[],
  last: LastRun,
  review: Pick<ReviewState, 'matches'>,
  now: number,
  maxAgeMs: number = RESULT_MAX_AGE_MS,
): ResumePlan {
  const kept: PlaceMatch[] = [];
  const recheck: PlaceRecord[] = [];
  const why: Record<string, RecheckReason> = {};
  let at = 0;
  const again = (p: PlaceRecord, r: RecheckReason) => {
    recheck.push(p);
    why[p.id] = r;
  };
  for (const p of places) {
    const o = last.outcomes[p.id];
    const m = review.matches[p.id];
    if (o && changedSince(p, o)) again(p, 'changed');
    // Not checked last time (unless the review found it since, by its own search).
    else if (o?.kind === 'failed' && !(m && m.at > o.at)) again(p, 'failed');
    else if (!m) again(p, 'never');
    else if (now - m.at > maxAgeMs) again(p, 'old');
    else {
      kept.push({ placeId: p.id, name: p.name, lat: p.lat, lon: p.lon, kind: m.kind, candidates: m.candidates });
      at = Math.max(at, m.at);
    }
  }
  return { kept, recheck, why, at };
}

/** The plan as the tool shows it: the results kept, and the places to search again as "not checked". */
export function resumedMatches(plan: ResumePlan, order: readonly PlaceRecord[]): PlaceMatch[] {
  const byId = new Map(plan.kept.map((m) => [m.placeId, m]));
  return order.map(
    (p) => byId.get(p.id) ?? { placeId: p.id, name: p.name, lat: p.lat, lon: p.lon, kind: 'failed' as const, candidates: [] },
  );
}
