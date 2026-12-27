/**
 * Whether a place of mine still exists, as the card shows it and the "To check on site" filter
 * uses it (spec "Existence of a place"):
 *
 * - `exists`: linked to OpenStreetMap, no sign of a closure;
 * - `closed`: closed or gone, from the closed-place check (closure/glue.ts): confirmed closed, or
 *   maybe closed by a hard sign (the object deleted or not found, a lifecycle prefix `disused:`,
 *   `was:`, `abandoned:`, `demolished:`, `razed:`…, a vacant shop, an end date past);
 * - `temporarilyClosed`: closed for a while (works, renovation, hours `off`, an `opening_date`
 *   ahead), with the planned reopening date when OpenStreetMap gives one; never "to check";
 * - `unverified`: not linked, and the OpenStreetMap review I ran found nothing for it (and I did
 *   not mark it "Not on OpenStreetMap" / personal, nor keep it as my point);
 * - `notOnOsm`: not linked, and I answered "Not on OpenStreetMap" (my save's `osmAbsentAt`) for a
 *   public place (not a personal one, personal.ts `isPersonalPlace`): it may be added to
 *   OpenStreetMap; never "to check";
 * - `seen`: seen open on site on a date ("I saw it open", mine or a friend's), after any sign of
 *   a closure: it wins over the others.
 *
 * A place NOT linked to OpenStreetMap has no existence at all (null: no status line, no "I saw it
 * open", no checks) unless the review found nothing for it: a personal place (a home, a friend's
 * flat) is not a public place to check. Closure signs count only for a linked place.
 *
 * Open now by its opening hours with no strong sign of a closure, it is never `closed` (never
 * "Closed or gone" next to "Open, closes at…"): a linked place then `exists`.
 *
 * `needsVisit`: what "To check on site" lists (closed or gone but not confirmed by me, or not
 * found and not confirmed). Pure, unit-tested.
 */
import { isPersonalPlace, type PlaceRecord } from '@triangulair/data';
import type { ClosureSignal } from '@triangulair/osm';

export type Existence =
  | { kind: 'exists' }
  | { kind: 'closed'; confirmed: boolean }
  | { kind: 'temporarilyClosed'; reopening: string | null }
  | { kind: 'unverified' }
  | { kind: 'notOnOsm' }
  | { kind: 'seen'; at: number };

/** Signs of the closed-place check that say the place is gone (not only that something changed). */
const HARD = new Set<ClosureSignal['code']>(['deleted', 'not_found', 'not_found_nearby', 'lifecycle_prefix', 'lifecycle_tag', 'shop_vacant', 'end_date_past', 'user_report', 'friend_report']);

export interface ExistenceInput {
  place: Pick<PlaceRecord, 'osmType' | 'kind' | 'status' | 'osmAbsentAt' | 'personal' | 'seenOpenAt'>;
  /** The closed-place check's standing signs (closure/glue.ts `readSignals`). */
  signals?: readonly ClosureSignal[];
  /** The matching found nothing for it (this device's review). */
  notFound?: boolean;
  /** Kept as my point in the review (this device): like "Not on OpenStreetMap". */
  kept?: boolean;
  /** When friends saw it open on site (ms), the latest. */
  friendsSeenAt?: number | null;
  /** Its opening hours say it is open now (the card's "Open, closes at…"); null or absent: unknown. */
  openNow?: boolean | null;
}

/**
 * A sign strong enough to say "closed or gone" even when the opening hours say "open now": my
 * confirmation aside, a high-reliability sign (deleted, not found, `disused:` only, vacant, end
 * date past…) or a report from people.
 */
const strong = (s: ClosureSignal) => s.reliability === 'high' || s.source !== 'osm';

const since = (signals: readonly ClosureSignal[]) => {
  const t = signals.map((s) => Date.parse(s.since ?? s.observedAt)).filter(Number.isFinite);
  return t.length > 0 ? Math.max(...t) : 0;
};

/** The existence of a place (null: a zone, or a place of mine not searched on OpenStreetMap yet). */
export function existenceOf(i: ExistenceInput): Existence | null {
  const p = i.place;
  if (p.kind === 'zone') return null;
  // Not linked: nothing unless the review I ran found nothing and I did not set it aside.
  if (!p.osmType) {
    // A personal place (decided, or legacy "not on OpenStreetMap" not decided yet): nothing.
    if (isPersonalPlace(p)) return null;
    if (p.osmAbsentAt) return { kind: 'notOnOsm' };
    if (i.kept || !i.notFound) return null;
    const seenAt = Math.max(p.seenOpenAt ?? 0, i.friendsSeenAt ?? 0);
    return seenAt > 0 ? { kind: 'seen', at: seenAt } : { kind: 'unverified' };
  }
  const all = i.signals ?? [];
  // The signals that describe it: those waiting for an answer, and those I acknowledged ("Got it").
  const signals = all.filter((s) => s.acknowledged || p.status === 'maybe_closed');
  const hard = signals.some((s) => HARD.has(s.code));
  const closed = p.status === 'closed' || hard;
  const temp = signals.filter((s) => s.code === 'temporarily_closed' || s.code === 'opening_hours_off');
  const seen = Math.max(p.seenOpenAt ?? 0, i.friendsSeenAt ?? 0);
  if (seen > 0 && p.status !== 'closed' && seen >= since(signals)) return { kind: 'seen', at: seen };
  // Never "Closed or gone" next to "Open, closes at…": open now with no strong sign, not closed.
  const openAnyway = i.openNow === true && p.status !== 'closed' && !signals.some((s) => HARD.has(s.code) && strong(s));
  if (closed && !openAnyway) return { kind: 'closed', confirmed: p.status === 'closed' };
  if (temp.length > 0) return { kind: 'temporarilyClosed', reopening: temp.find((s) => s.data?.reopening)?.data?.reopening ?? null };
  return { kind: 'exists' };
}

/**
 * Whether the existence of a place is in doubt, whatever "seen open" dates say: linked and closed
 * or gone or temporarily closed, or not linked and not found by the review I ran (to check). Only
 * then does its card offer "I saw it open", "Seen on site on …" and the checks. A linked place that
 * exists, and a place with no existence (not linked, not reviewed, personal), never: before
 * beta.46, "no existence" counted as doubtful and a personal place offered "I saw it open".
 */
export function isDoubtful(i: ExistenceInput): boolean {
  if (i.place.kind === 'zone') return false;
  const base = existenceOf({ ...i, place: { ...i.place, seenOpenAt: undefined }, friendsSeenAt: 0 });
  return !!base && base.kind !== 'exists' && base.kind !== 'notOnOsm';
}

/** "To check on site": closed or gone (not confirmed), or not found and never seen open. */
export function needsVisit(e: Existence | null): boolean {
  return !!e && ((e.kind === 'closed' && !e.confirmed) || e.kind === 'unverified');
}
