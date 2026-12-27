/**
 * "May no longer exist according to OpenStreetMap" in What's new: the places the closed-place
 * check (T-113: the monthly run while the app is open, or a card opened) or an import newly flags
 * "maybe closed", dated when detected. Kept on this device, in the local database (the sync state
 * table, next to the friends' What's new log), and a remote wipe erases it with the rest; only
 * "Ignore" and "handled" go to my document, as marks of the entry's key (sync/whatsNew.ts). Once I answer the flag (on any of my devices: my answers
 * are in my document), its entries are marked answered: kept in the history, no longer unread
 * (`markAnswered`).
 *
 * A place gets one entry per flag: it is flagged again (a new entry) only after I answered
 * "Still open" on its card and the OSM data changed since; never while its closure is confirmed
 * (until "It reopened"). Entries of places that need nothing any more leave "To handle". The log keeps its newest entries only, like the friends' one.
 *
 * Pure apart from the small key-value store it is given; unit-tested.
 */
import type { ClosureSignal, UserResolution } from '@triangulair/osm';

import type { WhatsNewEntry } from '../sync/whatsNew';

export const CLOSURE_LOG_KEY = 'app:whatsnew:closures';
export const CLOSURE_FLAGGED_KEY = 'app:whatsnew:closures:flagged';
export const MAX_CLOSURE_ENTRIES = 200;
/** Places remembered as flagged (oldest forgotten first). */
const MAX_FLAGGED = 5000;
/** Places listed in a grouped (import) entry. */
const MAX_IDS = 500;
/** Owner of my own entries: not a person, so never a friend chip. */
export const OWN_ENTRY_OWNER = '';

export interface Kv {
  get<T>(key: string): T | undefined;
  set(key: string, value: unknown): void;
}

/** A place a check or an import found "maybe closed". */
export interface Detection {
  placeId: string;
  /** My save of it, when known: What's new opens my card by it. */
  saveId?: string;
  name: string;
  signals: readonly ClosureSignal[];
}

type Flagged = Record<string, number>;

const RANK = { high: 3, medium: 2, low: 1 } as const;

/** The signal shown as the reason: the most reliable, then the oldest evidence. */
export function mainSignal(signals: readonly ClosureSignal[]): ClosureSignal | undefined {
  return [...signals].sort((a, b) => (RANK[b.reliability] ?? 0) - (RANK[a.reliability] ?? 0) || (a.since ?? a.observedAt).localeCompare(b.since ?? b.observedAt))[0];
}

/**
 * A new entry unless the place's closure is confirmed (until "It reopened", a newer answer), or it
 * is already flagged and I have not said "Still open" since.
 */
export function isNewFlag(flaggedAt: number | undefined, resolution: UserResolution | undefined): boolean {
  if (resolution?.decision === 'closed' || resolution?.decision === 'moved') return false;
  if (flaggedAt === undefined) return true;
  if (resolution?.decision !== 'still_open' && resolution?.decision !== 'acknowledged') return false;
  const decided = Date.parse(resolution.decidedAt);
  return Number.isFinite(decided) && decided > flaggedAt;
}

const listeners = new Set<() => void>();
/** Called after new entries were recorded (What's new and its badge redraw). */
export function onClosureEvents(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export class ClosureEventLog {
  constructor(private readonly kv: Kv) {}

  entries(): WhatsNewEntry[] {
    const v = this.kv.get<WhatsNewEntry[]>(CLOSURE_LOG_KEY);
    return Array.isArray(v) ? v.filter((e) => !!e && typeof e === 'object' && typeof e.at === 'number' && (e.kind === 'closure' || e.kind === 'closureImport' || e.kind === 'osmFound')) : [];
  }

  flagged(): Flagged {
    const v = this.kv.get<Flagged>(CLOSURE_FLAGGED_KEY);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }

  /** The new flags among `found` (see `isNewFlag`), remembered as flagged at `now`. */
  private takeNew(found: readonly Detection[], resolutions: Readonly<Record<string, UserResolution>>, now: number): Detection[] {
    const flagged = this.flagged();
    const fresh: Detection[] = [];
    const seen = new Set<string>();
    for (const d of found) {
      if (d.signals.length === 0 || seen.has(d.placeId)) continue;
      seen.add(d.placeId);
      if (!isNewFlag(flagged[d.placeId], resolutions[d.placeId])) continue;
      fresh.push(d);
      flagged[d.placeId] = now;
    }
    if (fresh.length > 0) {
      const kept = Object.entries(flagged).sort((a, b) => b[1] - a[1]).slice(0, MAX_FLAGGED);
      this.kv.set(CLOSURE_FLAGGED_KEY, Object.fromEntries(kept));
    }
    return fresh;
  }

  private add(fresh: WhatsNewEntry[]): void {
    if (fresh.length === 0) return;
    this.kv.set(CLOSURE_LOG_KEY, [...fresh, ...this.entries()].slice(0, MAX_CLOSURE_ENTRIES));
    for (const l of listeners) l();
  }

  /** A check (monthly run or card opened): one entry per newly flagged place. */
  recordChecks(found: readonly Detection[], resolutions: Readonly<Record<string, UserResolution>>, now: number): WhatsNewEntry[] {
    const fresh = this.takeNew(found, resolutions, now).map((d, i) => entryOf(d, now, i));
    this.add([...fresh].reverse());
    return fresh;
  }

  /**
   * The weekly re-check of my places not on OpenStreetMap (osmLink/recheck.ts): those it may now
   * find there, as one entry ("May now be on OpenStreetMap: …"); none when there is none.
   */
  recordOsmFound(found: readonly { placeId: string; name: string }[], now: number): WhatsNewEntry | null {
    if (found.length === 0) return null;
    const entry: WhatsNewEntry = {
      id: `${now.toString(36)}-0-osmFound`,
      owner: OWN_ENTRY_OWNER,
      kind: 'osmFound',
      at: now,
      count: found.length,
      placeIds: found.slice(0, MAX_IDS).map((f) => f.placeId),
      name: found.slice(0, 3).map((f) => f.name).join(', '),
    };
    this.add([entry]);
    return entry;
  }

  /**
   * Removes the closure entries of places that are no longer flagged (a false flag cleared, see
   * glue.ts `falseFlagPatch`): their own entries, and their ids in grouped import entries; they
   * are forgotten as flagged too, so a real closure later gets its own entry. Returns the number
   * of entries removed.
   */
  removePlaces(placeIds: readonly string[]): number {
    if (placeIds.length === 0) return 0;
    const ids = new Set(placeIds);
    const before = this.entries();
    const after: WhatsNewEntry[] = [];
    for (const e of before) {
      if (e.kind === 'closure' && e.placeId && ids.has(e.placeId)) continue;
      if (e.kind === 'closureImport' && Array.isArray(e.placeIds) && e.placeIds.some((id) => ids.has(id))) {
        const left = e.placeIds.filter((id) => !ids.has(id));
        if (left.length === 0) continue;
        const removed = e.placeIds.length - left.length;
        after.push({ ...e, placeIds: left, count: Math.max(left.length, (e.count ?? e.placeIds.length) - removed) });
        continue;
      }
      after.push(e);
    }
    const flagged = this.flagged();
    const forgot = placeIds.filter((id) => id in flagged);
    for (const id of forgot) delete flagged[id];
    if (forgot.length > 0) this.kv.set(CLOSURE_FLAGGED_KEY, flagged);
    const changed = after.length !== before.length || after.some((e, i) => e !== before[i]);
    if (changed) {
      this.kv.set(CLOSURE_LOG_KEY, after);
      for (const l of listeners) l();
    }
    return before.length - after.length;
  }

  /**
   * Marks answered the closure entries of the places I answered since they were flagged (on this
   * device or another one of mine), of the places whose closure I confirmed (whenever the entry was
   * recorded: a check on a device that did not have my answer yet records it after the answer),
   * and of the places `settled` says need nothing any more (glue.ts `isFlagSettled`: the place
   * cache, where every device applies my answers). They stay in the history but no longer count as
   * unread or to handle. A grouped import entry, once all its places are answered. `onMarked` gets
   * them (marked handled for all my devices, sync/whatsNew.ts). Returns how many were marked.
   */
  markAnswered(resolutions: Readonly<Record<string, UserResolution>>, settled: (placeId: string) => boolean = () => false, onMarked?: (entries: WhatsNewEntry[]) => void): number {
    const handled = (id: string | undefined, at: number): boolean => {
      if (!id) return false;
      const r = resolutions[id];
      if (r?.decision === 'closed' || r?.decision === 'moved') return true;
      const t = r ? Date.parse(r.decidedAt) : NaN;
      return (Number.isFinite(t) && t >= at) || settled(id);
    };
    const marked: WhatsNewEntry[] = [];
    const after = this.entries().map((e) => {
      if (e.answered) return e;
      const done =
        (e.kind === 'closure' && handled(e.placeId, e.at)) ||
        (e.kind === 'closureImport' && Array.isArray(e.placeIds) && e.placeIds.length > 0 && e.placeIds.every((id) => handled(id, e.at)));
      if (!done) return e;
      marked.push(e);
      return { ...e, answered: true };
    });
    if (marked.length > 0) {
      this.kv.set(CLOSURE_LOG_KEY, after);
      onMarked?.(marked);
      for (const l of listeners) l();
    }
    return marked.length;
  }

  /** An import: one grouped entry ("N imported places…"), or a single place's own entry. */
  recordImport(found: readonly Detection[], resolutions: Readonly<Record<string, UserResolution>>, now: number): WhatsNewEntry | null {
    const fresh = this.takeNew(found, resolutions, now);
    if (fresh.length === 0) return null;
    const entry: WhatsNewEntry =
      fresh.length === 1
        ? entryOf(fresh[0]!, now, 0)
        : {
            id: `${now.toString(36)}-0-closureImport`,
            owner: OWN_ENTRY_OWNER,
            kind: 'closureImport',
            at: now,
            count: fresh.length,
            placeIds: fresh.slice(0, MAX_IDS).map((d) => d.placeId),
          };
    this.add([entry]);
    return entry;
  }
}

function entryOf(d: Detection, now: number, i: number): WhatsNewEntry {
  const signal = mainSignal(d.signals);
  return {
    id: `${now.toString(36)}-${i.toString(36)}-closure`,
    owner: OWN_ENTRY_OWNER,
    kind: 'closure',
    at: now,
    placeId: d.placeId,
    ...(d.saveId && { saveId: d.saveId }),
    name: d.name,
    ...(signal && { signal }),
  };
}
