/**
 * Reviewing my places not linked to OpenStreetMap, in bulk or one by one: what I decided and the
 * candidates found, kept on this device (the review resumes where I left it, without asking the
 * servers again). A place I keep as my own point ("not on OpenStreetMap") is never proposed again
 * (bulk tool, review, card); "Skip" only moves it to the end of the queue; a candidate I refused
 * ("Not this one") is never proposed again for that place.
 *
 * The links made here (bulk tool, review, card, import) are remembered on this device too: my name
 * and position before the link, so a wrong link can be checked and undone later (audit.ts). Only on
 * this device: my former names and positions are not written to my document (nor shared).
 *
 * Pure state functions, unit-tested; `loadReview` / `saveReview` read and write the device value.
 */
import { isLatinName, needsLatin } from '@triangulair/data';

import { getSetting, setSetting } from '../data/deviceSettings';
import type { LinkCandidate, MatchKind, PlaceMatch } from './match';

export const REVIEW_KEY = 'osmLink:review';
/** Candidates kept per place (the suggestion and a few others). */
const MAX_CANDIDATES = 4;
/** Places whose candidates are kept (the oldest found are dropped past it). */
const MAX_PLACES = 2000;
/** Links remembered (the oldest are dropped past it). */
const MAX_LINKS = 5000;

/** A link to OpenStreetMap made on this device: what my place was before it. */
/** How long this device remembers my place before a link (for checking and undoing it). */
export const LINK_MEMORY_MS = 30 * 24 * 3600_000;

export interface LinkRecord {
  /** My place before the link: its id, my name for it, its position and category. */
  from: { id: string; name: string; lat?: number; lon?: number; category?: string | null };
  /** The OSM place's name when linked. */
  osmName: string;
  /** When (ms). */
  at: number;
  /** Linked without my choosing the candidate (a confident match linked in bulk, or by the import). */
  auto: boolean;
  via: 'bulk' | 'review' | 'card' | 'import';
  /** The localities the OSM place told when linked (its tags may not be on this device). */
  localities?: string[];
  /**
   * Linked by hand ("Link to OpenStreetMap…": picked on the map or found by another name):
   * confirmed by me, never questioned again by the check of my links.
   */
  manual?: true;
}

/**
 * What the one-by-one review shows of a candidate besides its name and address, kept from its OSM
 * tags (public OpenStreetMap data): its opening hours, website, and its Latin names when its own
 * name is in another script (to show it in the Latin alphabet).
 */
export interface CandidateInfo {
  hours?: string;
  website?: string;
  /** `name:xx`, `int_name`, `name:latin`… in the Latin alphabet (a few). */
  names?: Record<string, string>;
}

/** Latin names kept per candidate (a chain may have dozens of `name:xx`). */
const MAX_NAMES = 6;
const NAME_KEY = /^(?:int_name|name:latin|name:[a-z]{2,3}(?:-Latn(?:-[A-Za-z0-9-]+)?)?)$/;

/** The few tags the review keeps of a candidate (nothing when there is none). */
export function candidateInfo(name: string, tags: Readonly<Record<string, string>> | undefined): CandidateInfo | undefined {
  if (!tags) return undefined;
  const info: CandidateInfo = {};
  const hours = tags.opening_hours?.trim();
  if (hours) info.hours = hours.slice(0, 200);
  const website = (tags.website ?? tags['contact:website'] ?? tags.url)?.trim();
  if (website) info.website = website.slice(0, 300);
  if (needsLatin(name)) {
    const names: Record<string, string> = {};
    // The preferred ones first (latin.ts latinCandidates), then the others in a stable order.
    const keys = Object.keys(tags)
      .filter((k) => NAME_KEY.test(k))
      .sort((a, b) => rankName(a) - rankName(b) || a.localeCompare(b));
    for (const k of keys) {
      if (Object.keys(names).length >= MAX_NAMES) break;
      const v = tags[k];
      if (isLatinName(v)) names[k] = v.trim().slice(0, 120);
    }
    if (Object.keys(names).length > 0) info.names = names;
  }
  return Object.keys(info).length > 0 ? info : undefined;
}

const PREFERRED_NAMES = ['name:en', 'int_name', 'name:latin', 'name:fr'];
const rankName = (k: string) => {
  const i = PREFERRED_NAMES.indexOf(k);
  return i < 0 ? PREFERRED_NAMES.length : i;
};

/** A candidate as kept on the device: no OSM tags, only `info`. */
export type StoredCandidate = Omit<LinkCandidate, 'tags'> & { info?: CandidateInfo };

/** A match as kept on the device: no OSM tags (fetched again by the card after a link). */
export interface StoredMatch {
  kind: MatchKind;
  candidates: StoredCandidate[];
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
  /** Candidates refused ("Not this one"), by place id: OSM references `type/id`. */
  refused: Record<string, string[]>;
  /** Links made on this device, by the OSM place id my save is on now. */
  links: Record<string, LinkRecord>;
  /** Links checked and kept (audit): OSM place ids. */
  linksKept: string[];
}

export const emptyReview = (): ReviewState => ({ v: 1, kept: [], skipped: [], matches: {}, current: null, refused: {}, links: {}, linksKept: [] });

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
    const refused: Record<string, string[]> = {};
    for (const [id, refs] of Object.entries(o.refused ?? {})) {
      const list = strings(refs);
      if (list.length > 0) refused[id] = list;
    }
    const links: Record<string, LinkRecord> = {};
    const oldest = Date.now() - LINK_MEMORY_MS;
    for (const [id, l] of Object.entries(o.links ?? {})) {
      if (!l || !l.from || typeof l.from.id !== 'string' || typeof l.from.name !== 'string') continue;
      // My place before a link is remembered 30 days on this device only, then forgotten.
      if (!(Number(l.at) >= oldest)) continue;
      const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
      const lat = num(l.from.lat);
      const lon = num(l.from.lon);
      links[id] = {
        from: { id: l.from.id, name: l.from.name, ...(lat !== undefined && lon !== undefined && { lat, lon }), ...((typeof l.from.category === 'string' || l.from.category === null) && { category: l.from.category }) },
        osmName: typeof l.osmName === 'string' ? l.osmName : '',
        at: Number(l.at) || 0,
        auto: l.auto === true,
        via: (['bulk', 'review', 'card', 'import'] as const).includes(l.via) ? l.via : 'bulk',
        ...(strings(l.localities).length > 0 && { localities: strings(l.localities) }),
        ...(l.manual === true && { manual: true as const }),
      };
    }
    return {
      v: 1,
      kept: strings(o.kept),
      skipped: strings(o.skipped),
      matches,
      current: typeof o.current === 'string' ? o.current : null,
      refused,
      links,
      linksKept: strings(o.linksKept),
    };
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
      candidates: m.candidates.slice(0, MAX_CANDIDATES).map(({ tags, ...c }) => {
        const info = candidateInfo(c.name, tags);
        return info ? { ...c, info } : c;
      }),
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

/** "Not this one": this candidate is never proposed again for this place. */
export function refuse(s: ReviewState, placeId: string, ref: { type: string; id: number }): ReviewState {
  const key = `${ref.type}/${ref.id}`;
  const cur = s.refused[placeId] ?? [];
  const stored = s.matches[placeId];
  const matches = { ...s.matches };
  if (stored) {
    const candidates = stored.candidates.filter((c) => `${c.ref.type}/${c.ref.id}` !== key);
    matches[placeId] = { ...stored, candidates, kind: candidates.some((c) => !c.nearby) ? 'doubtful' : 'none' };
  }
  return { ...s, matches, refused: { ...s.refused, [placeId]: cur.includes(key) ? cur : [...cur, key] } };
}

/** The candidates refused for a place (`type/id`). */
export function refusedOf(s: ReviewState, placeId: string): ReadonlySet<string> {
  return new Set(s.refused[placeId] ?? []);
}

/** Remembers links just made (by the OSM place id my save is on now). */
export function recordLinks(s: ReviewState, links: readonly (LinkRecord & { to: string })[]): ReviewState {
  if (links.length === 0) return s;
  const all = { ...s.links };
  for (const { to, ...l } of links) all[to] = l;
  const ids = Object.keys(all);
  if (ids.length > MAX_LINKS) {
    ids.sort((a, b) => all[a]!.at - all[b]!.at);
    for (const id of ids.slice(0, ids.length - MAX_LINKS)) delete all[id];
  }
  const done = new Set(links.map((l) => l.to));
  return { ...s, links: all, linksKept: s.linksKept.filter((id) => !done.has(id)) };
}

/** These links are undone (my saves are back on their own points): nothing to remember. */
export function forgetLinks(s: ReviewState, osmPlaceIds: readonly string[]): ReviewState {
  const gone = new Set(osmPlaceIds);
  const links = { ...s.links };
  for (const id of gone) delete links[id];
  return { ...s, links, linksKept: s.linksKept.filter((id) => !gone.has(id)) };
}

/** These links were checked and are right: not listed as suspicious again. */
export function keepLinks(s: ReviewState, osmPlaceIds: readonly string[]): ReviewState {
  return { ...s, linksKept: [...new Set([...s.linksKept, ...osmPlaceIds])] };
}

/**
 * A link made by hand: remembered as the others (so "Unlink" and the check of my links find my
 * place before it), and marked as checked and kept at once (I chose it: never questioned again).
 * When my save was already on another OSM place (a link changed), what this device remembered of
 * my place before the first link is kept, and the former link forgotten.
 */
export function recordManualLink(s: ReviewState, link: LinkRecord & { to: string }, formerOsmPlaceId?: string): ReviewState {
  const former = formerOsmPlaceId ? s.links[formerOsmPlaceId] : undefined;
  const rec: LinkRecord & { to: string } = { ...link, ...(former && { from: former.from }), auto: false, manual: true };
  const base = formerOsmPlaceId && formerOsmPlaceId !== link.to ? forgetLinks(s, [formerOsmPlaceId]) : s;
  return keepLinks(recordLinks(base, [rec]), [link.to]);
}
