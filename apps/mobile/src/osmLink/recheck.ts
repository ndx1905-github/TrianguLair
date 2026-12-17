/**
 * The weekly re-check of my places not linked to OpenStreetMap (spec "Existence of a place"):
 * while the app is open and online, at most once a week per device, a small batch of them (those
 * searched longest ago first) is searched again with the bulk tool's engine (`findMatches`). A
 * place now found on OpenStreetMap (a match to link or to check, where there was none) becomes a
 * proposal: kept in the review, and listed in What's new ("May now be on OpenStreetMap"). Places I
 * marked "not on OpenStreetMap" (or kept as mine) are never searched again. Linked places now
 * closed are flagged by the monthly closed-place check (closure/run.ts), also in What's new.
 *
 * `recheckPlan` and `proposalsOf` are pure, unit-tested; `runRecheck` asks the network.
 */
import type { PlaceRecord, Repository } from '@triangulair/data';
import type { OsmLookup } from '@triangulair/import';

import { findMatches, placesInScope, type PlaceMatch } from './match';
import { refusedOf, withMatches, type ReviewState } from './review';

export const RECHECK_KEY = 'osm-recheck-last';
export const RECHECK_EVERY_MS = 7 * 24 * 3600_000;
/** Places searched again per week (a small batch: the servers' usage policies). */
export const RECHECK_BATCH = 30;

/** Is a re-check due (never run, or a week ago)? */
export function recheckDue(lastRunAt: number, now: number): boolean {
  return !Number.isFinite(lastRunAt) || lastRunAt <= 0 || now - lastRunAt >= RECHECK_EVERY_MS;
}

/**
 * The places to search again: not linked, not kept as mine (device review or "not on
 * OpenStreetMap"), nothing to choose already (no match waiting in the review); those never
 * searched or searched longest ago first, at most `max`.
 */
export function recheckPlan(places: readonly PlaceRecord[], review: ReviewState, now: number, max = RECHECK_BATCH): PlaceRecord[] {
  const kept = new Set(review.kept);
  return places
    .filter((p) => !p.osmType && !p.osmAbsentAt && !kept.has(p.id))
    .filter((p) => {
      const m = review.matches[p.id];
      return !m || m.kind === 'none' || m.kind === 'failed' || now - m.at >= RECHECK_EVERY_MS;
    })
    .map((p, i) => ({ p, i, at: review.matches[p.id]?.at ?? 0 }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .slice(0, max)
    .map((x) => x.p);
}

/** The places newly found: a match to link or to check now, where the review had none. */
export function proposalsOf(before: ReviewState, found: readonly PlaceMatch[]): PlaceMatch[] {
  return found.filter((m) => {
    if (m.kind !== 'confident' && m.kind !== 'doubtful') return false;
    const prev = before.matches[m.placeId];
    if (!prev || prev.kind === 'none' || prev.kind === 'failed') return true;
    const best = (x: { ref: { type: string; id: number } } | undefined) => (x ? `${x.ref.type}/${x.ref.id}` : '');
    return best(prev.candidates[0]) !== best(m.candidates[0]);
  });
}

export interface RecheckDeps {
  repo: Repository;
  lookup: OsmLookup;
  review: () => ReviewState;
  updateReview: (fn: (s: ReviewState) => ReviewState) => void;
  /** Records the proposals in What's new. */
  record: (found: readonly { placeId: string; name: string }[], now: number) => void;
  signal?: AbortSignal;
  now?: number;
}

/** One weekly re-check: searches the plan, keeps the matches in the review, records the proposals. */
export async function runRecheck(d: RecheckDeps): Promise<PlaceMatch[]> {
  const now = d.now ?? Date.now();
  const plan = recheckPlan(placesInScope(d.repo, null), d.review(), now);
  if (plan.length === 0) return [];
  const isMine = (id: string) => {
    const s = d.repo.getMySaveForPlace(id);
    return !!s && s.deletedAt === null;
  };
  const found = await findMatches(plan, d.lookup, { ...(d.signal && { signal: d.signal }), isMine, refused: (id) => refusedOf(d.review(), id) });
  if (d.signal?.aborted) return [];
  // Every lookup failed (offline): nothing learnt, try again next time.
  if (found.every((m) => m.kind === 'failed')) throw new Error('re-check: OpenStreetMap unreachable');
  const proposals = proposalsOf(d.review(), found);
  d.updateReview((s) => withMatches(s, found, now));
  d.record(proposals.map((m) => ({ placeId: m.placeId, name: m.name })), now);
  return proposals;
}
