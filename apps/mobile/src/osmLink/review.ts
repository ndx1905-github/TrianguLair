/**
 * Reviewing my places not linked to OpenStreetMap, in bulk or one by one: what I decided and the
 * candidates found, kept on this device (the review resumes where I left it, without asking the
 * servers again). A place I keep as my own point ("not on OpenStreetMap") is never proposed again
 * (bulk tool, review, card); "Skip" only moves it to the end of the queue.
 *
 * Pure state functions, unit-tested; `loadReview` / `saveReview` read and write the device value.
 */
import { getSetting, setSetting } from '../data/deviceSettings';
import type { LinkCandidate, MatchKind, PlaceMatch } from './match';

export const REVIEW_KEY = 'osmLink:review';
/** Candidates kept per place (the suggestion and a few others). */
const MAX_CANDIDATES = 4;
/** Places whose candidates are kept (the oldest found are dropped past it). */
const MAX_PLACES = 2000;

/** A match as kept on the device: no OSM tags (fetched again by the card after a link). */
export interface StoredMatch {
  kind: MatchKind;
  candidates: Omit<LinkCandidate, 'tags'>[];
  /** When it was found (ms). */
  at: number;
}

export interface ReviewState {
  v: 1;
  /** Kept as my own point: not on OpenStreetMap, never proposed again. */
  kept: string[];
  /** Skipped for now: at the end of the queue. */
  skipped: string[];
  /** The last candidates found, by place id. */
  matches: Record<string, StoredMatch>;
  /** The place shown last in the one-by-one queue. */
  current: string | null;
}

export const emptyReview = (): ReviewState => ({ v: 1, kept: [], skipped: [], matches: {}, current: null });

const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);

/** Reads a stored state; anything unreadable is an empty review. */
export function parseReview(text: string | null): ReviewState {
  if (!text) return emptyReview();
  try {
    const o = JSON.parse(text) as Partial<ReviewState>;
    if (!o || o.v !== 1) return emptyReview();
    const matches: Record<string, StoredMatch> = {};
    for (const [id, m] of Object.entries(o.matches ?? {})) {
      if (!m || !Array.isArray(m.candidates) || typeof m.kind !== 'string') continue;
      matches[id] = { kind: m.kind, candidates: m.candidates.filter((c) => c && c.ref && typeof c.name === 'string'), at: Number(m.at) || 0 };
    }
    return { v: 1, kept: strings(o.kept), skipped: strings(o.skipped), matches, current: typeof o.current === 'string' ? o.current : null };
  } catch {
    return emptyReview();
  }
}

export function loadReview(): ReviewState {
  return parseReview(getSetting(REVIEW_KEY));
}

export function saveReview(s: ReviewState): void {
  setSetting(REVIEW_KEY, JSON.stringify(s));
}

/** Records the matches found (the newest replace the older ones of the same places). */
export function withMatches(s: ReviewState, found: readonly PlaceMatch[], now: number): ReviewState {
  const matches = { ...s.matches };
  for (const m of found) {
    if (m.kind === 'failed') continue;
    matches[m.placeId] = {
      kind: m.kind,
      candidates: m.candidates.slice(0, MAX_CANDIDATES).map(({ tags: _t, ...c }) => c),
      at: now,
    };
  }
  const ids = Object.keys(matches);
  if (ids.length > MAX_PLACES) {
    ids.sort((a, b) => matches[a]!.at - matches[b]!.at);
    for (const id of ids.slice(0, ids.length - MAX_PLACES)) delete matches[id];
  }
  return { ...s, matches };
}

const without = (list: readonly string[], ids: ReadonlySet<string>) => list.filter((x) => !ids.has(x));

/** Keeps these places as my own points (not on OpenStreetMap). */
export function keep(s: ReviewState, ids: readonly string[]): ReviewState {
  const set = new Set(ids);
  return { ...s, kept: [...without(s.kept, set), ...set], skipped: without(s.skipped, set) };
}

/** Moves these places to the end of the queue. */
export function skip(s: ReviewState, ids: readonly string[]): ReviewState {
  const set = new Set(ids);
  return { ...s, skipped: [...without(s.skipped, set), ...set] };
}

/** These places are proposed again (a kept place I want to link after all). */
export function reconsider(s: ReviewState, ids: readonly string[]): ReviewState {
  const set = new Set(ids);
  return { ...s, kept: without(s.kept, set), skipped: without(s.skipped, set) };
}

/** These places are linked now (or no longer mine): nothing to remember about them. */
export function forget(s: ReviewState, ids: readonly string[]): ReviewState {
  const set = new Set(ids);
  const matches = { ...s.matches };
  for (const id of set) delete matches[id];
  return {
    ...s,
    kept: without(s.kept, set),
    skipped: without(s.skipped, set),
    matches,
    current: s.current && set.has(s.current) ? null : s.current,
  };
}

/** Rank of a place in the queue: doubtful first (a choice to make), then none, then not searched yet. */
const RANK: Record<MatchKind | 'unknown', number> = { doubtful: 0, confident: 1, none: 2, failed: 3, unknown: 3 };

/**
 * The places to review, in order: not kept; the ones with candidates first; skipped ones last
 * (in the order they were skipped). `placeIds` are my places not linked to OSM now.
 */
export function reviewQueue(s: ReviewState, placeIds: readonly string[]): string[] {
  const kept = new Set(s.kept);
  const skippedAt = new Map(s.skipped.map((id, i) => [id, i]));
  const open = placeIds.filter((id) => !kept.has(id));
  const rank = (id: string) => RANK[s.matches[id]?.kind ?? 'unknown'];
  const fresh = open.filter((id) => !skippedAt.has(id));
  const later = open.filter((id) => skippedAt.has(id)).sort((a, b) => skippedAt.get(a)! - skippedAt.get(b)!);
  return [...fresh.map((id, i) => ({ id, i })).sort((a, b) => rank(a.id) - rank(b.id) || a.i - b.i).map((x) => x.id), ...later];
}

/** The place to show in the one-by-one queue: the current one if still open, else the first. */
export function currentOf(s: ReviewState, queue: readonly string[]): string | null {
  return s.current && queue.includes(s.current) ? s.current : (queue[0] ?? null);
}

/** The place after `id` in the queue (wraps to the first; null when it is the only one). */
export function nextOf(queue: readonly string[], id: string | null): string | null {
  if (queue.length === 0) return null;
  const i = id ? queue.indexOf(id) : -1;
  const next = queue[(i + 1) % queue.length]!;
  return next === id ? null : next;
}

/** Progress of the review: decided (kept) out of all places not linked. */
export function progressOf(s: ReviewState, placeIds: readonly string[]): { kept: number; open: number } {
  const kept = new Set(s.kept);
  const k = placeIds.filter((id) => kept.has(id)).length;
  return { kept: k, open: placeIds.length - k };
}
