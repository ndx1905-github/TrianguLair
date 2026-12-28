/**
 * Closed-place check in the app (T-113), pure glue between the data package
 * (place cache) and the osm package (ClosureChecker, monthly schedule).
 * Unit-tested; the runner is `closure/run.ts`, the hook `useClosureCheck.ts`.
 *
 * - The last check of a place is its `osmSyncedAt`: every OSM refresh of a
 *   saved place goes through the checker, so the card is refreshed "at the
 *   same time as the monthly closure check".
 * - The previous snapshot (to detect a new name or category) is read from
 *   the cached OSM tags, i.e. what the last check saw.
 * - The status and the standing signals are written to the place cache
 *   (`status`, `closedSignals`): the map, the list and public lists see it.
 * - Nothing is ever marked closed without the user: "Confirm closed" and
 *   "Still open" are kept in my document (DataStore `closureAnswers`, the same
 *   on all my devices; `ResolutionMap`) and fed back into `assessClosure`, so
 *   a dismissed signal does not come back next month, on any device. Older
 *   versions kept them per device (`RESOLUTIONS_KEY`): moved once (run.ts).
 */
import { parseOsmPlaceId, type PlaceOsmData, type PlaceRecord } from '@triangulair/data';
import {
  assessClosure,
  closureTagsHash,
  hasActiveFeature,
  isCheckDue,
  placesDueForCheck,
  shouldShowClosureNotice,
  snapshotOf,
  type CheckInput,
  type CheckResult,
  type ClosureAssessment,
  type ClosureSignal,
  type OsmRef,
  type UserResolution,
} from '@triangulair/osm';

export type ResolutionMap = Record<string, UserResolution>;

export const RESOLUTIONS_KEY = 'closure-resolutions';
export const LAST_NOTICE_KEY = 'closure-last-notice';
/** Places checked per run (one Overpass batch) and runs per app session. */
export const RUN_BATCH = 50;
export const MAX_BATCHES_PER_RUN = 3;
/** A new run when the app comes back to the foreground, at most this often. */
export const RUN_EVERY_MS = 6 * 3600_000;

export function refOf(place: Pick<PlaceRecord, 'id' | 'osmType' | 'osmId'>): OsmRef | null {
  if (place.osmType && place.osmId != null) return { type: place.osmType, id: place.osmId };
  const p = parseOsmPlaceId(place.id);
  return p ? { type: p.osmType, id: p.osmId } : null;
}

export interface CheckCandidate {
  placeId: string;
  ref: OsmRef | null;
  lastCheckedAt: string | null;
  status: PlaceRecord['status'];
}

export function candidateOf(place: Pick<PlaceRecord, 'id' | 'osmType' | 'osmId' | 'osmSyncedAt' | 'status'> & Partial<Pick<PlaceRecord, 'closedSignals'>>): CheckCandidate {
  return {
    placeId: place.id,
    ref: refOf(place),
    // An unconfirmed "not found" of an older version: checked again first, at once.
    lastCheckedAt: place.osmSyncedAt && !hasUnconfirmedAbsence(place) ? new Date(place.osmSyncedAt).toISOString() : null,
    status: place.status,
  };
}

/**
 * The place carries the "Not found in OpenStreetMap" flag of an older version (before
 * 0.9.0-beta.66): raised when the element was missing from an Overpass answer (an empty, partial or
 * lagging answer) and the OSM API did not confirm a deletion. It was never evidence: the place is
 * checked again at once, and the flag goes when OpenStreetMap answers it is there. A closure I
 * confirmed is never checked (my answer stays).
 */
export function hasUnconfirmedAbsence(place: Partial<Pick<PlaceRecord, 'closedSignals' | 'status'>>): boolean {
  if (place.status === 'closed') return false;
  return storedSignals({ closedSignals: place.closedSignals ?? [] }).some((s) => s.code === 'not_found');
}

/** My saved OSM places due for a check, never-checked first (at most `max`). */
export function dueCandidates(places: readonly (Pick<PlaceRecord, 'id' | 'osmType' | 'osmId' | 'osmSyncedAt' | 'status'> & Partial<Pick<PlaceRecord, 'closedSignals'>>)[], now: Date, max = RUN_BATCH): CheckCandidate[] {
  return placesDueForCheck(places.map(candidateOf), now, { maxBatch: max });
}

/** Card opened: check now when the last check is more than a month old. */
export function isDueOnCardOpen(place: Pick<PlaceRecord, 'id' | 'osmType' | 'osmId' | 'osmSyncedAt' | 'status'> & Partial<Pick<PlaceRecord, 'closedSignals'>>, now: Date): boolean {
  return isCheckDue(candidateOf(place), now);
}

export function checkInputOf(place: PlaceRecord, resolution: UserResolution | undefined): CheckInput | null {
  const ref = refOf(place);
  if (!ref) return null;
  const input: CheckInput = { ref };
  if (place.osmTags) {
    const previous = snapshotOf({ type: ref.type, id: ref.id, lat: place.lat, lon: place.lon, tags: { name: place.name, ...place.osmTags } });
    input.previous = previous;
  }
  if (resolution) input.resolution = resolution;
  return input;
}

/**
 * A check's assessment with my answer as it is when the result is written (`latest`): the answer
 * read before the request may be older (I answered on the card, or my other device's answer
 * arrived, while OpenStreetMap was being asked), and a confirmed closure must not come back as
 * "maybe closed".
 */
export function assessmentWith(result: Pick<CheckResult, 'assessment' | 'signals' | 'tagsHash'>, latest: UserResolution | undefined): ClosureAssessment {
  if (!latest) return result.assessment;
  return assessClosure([...result.signals], latest, { tagsHash: result.tagsHash });
}

/** A confirmed closure (`closed`, or `moved`): it settles every flag of the place until a newer answer ("It reopened"). */
export function isSettledAnswer(answer: UserResolution | undefined): boolean {
  return answer?.decision === 'closed' || answer?.decision === 'moved';
}

/** What to write to the place cache after a check (`assessment`: see `assessmentWith`). */
export function patchFromResult(result: CheckResult, assessment: ClosureAssessment = result.assessment): PlaceOsmData & { name?: string } {
  const patch: PlaceOsmData & { name?: string } = {
    status: assessment.status,
    closedSignals: assessment.signals,
    osmSyncedAt: Date.parse(result.checkedAt),
  };
  const p = result.place;
  if (p) {
    patch.osmTags = p.tags;
    patch.openingHours = p.openingHours ?? null;
    if (p.address.formatted) patch.address = p.address.formatted;
    patch.website = p.contact.website ?? null;
    patch.phone = p.contact.phones[0] ?? null;
    // A renamed place keeps my snapshot name until I see it; the new name is a closure signal.
  }
  return patch;
}

/**
 * After the user's answer on the card. "Got it" (`acknowledged`) keeps the signals, marked, to
 * describe the place ("Temporarily closed", "Closed or gone") without the warning; "Still open"
 * and "I saw it open" clear them.
 */
export function patchFromResolution(decision: UserResolution['decision'], signals: ClosureSignal[]): PlaceOsmData {
  if (decision === 'closed') return { status: 'closed', closedSignals: signals };
  if (decision === 'acknowledged') return { status: 'open', closedSignals: signals.map((s) => ({ ...s, acknowledged: true })) };
  return { status: 'open', closedSignals: [] };
}

/**
 * The fingerprint of the OSM tags the place's signals were read from (`closureTagsHash`), stored
 * with my answer; undefined when this device never fetched them (the answer then works by date).
 */
export function tagsHashOf(place: Pick<PlaceRecord, 'osmTags' | 'closedSignals'>): string | undefined {
  if (readSignals(place).some((s) => s.code === 'deleted' || s.code === 'not_found' || s.code === 'remapped')) return closureTagsHash(null);
  return place.osmTags ? closureTagsHash(place.osmTags) : undefined;
}

/** The signals of a place that still call for an answer (not acknowledged). */
export function openSignals(place: Pick<PlaceRecord, 'closedSignals'>): ClosureSignal[] {
  return readSignals(place).filter((s) => !s.acknowledged);
}

/**
 * Whether the card shows the doubtful-place box (ClosureSection: the question, its answers and the
 * checks); the existence section then repeats none of it.
 */
export function closureCardShown(place: Pick<PlaceRecord, 'status' | 'closedSignals'> & Partial<Pick<PlaceRecord, 'osmTags'>>): boolean {
  return place.status === 'maybe_closed' && openSignals(place).length > 0;
}

/** All signals are about a temporary closure (works, renovation, hours off, opening date ahead). */
export function isTemporary(signals: readonly ClosureSignal[]): boolean {
  return signals.length > 0 && signals.every((s) => s.code === 'temporarily_closed' || s.code === 'opening_hours_off');
}

/** The planned reopening date (OSM `opening_date`) among the signals. */
export function reopeningOf(signals: readonly ClosureSignal[]): string | null {
  return signals.find((s) => s.code === 'temporarily_closed' && s.data?.reopening)?.data?.reopening ?? null;
}

const SIGNAL_CODES = new Set([
  'deleted', 'not_found', 'remapped', 'not_found_nearby', 'lifecycle_prefix', 'lifecycle_tag', 'shop_vacant', 'end_date_past', 'name_changed',
  'category_changed', 'opening_hours_removed', 'opening_hours_off', 'temporarily_closed', 'user_report', 'friend_report',
]);

type SignalSource = Pick<PlaceRecord, 'closedSignals'> & Partial<Pick<PlaceRecord, 'osmTags'>>;

/** Signals stored on a place, as stored (tolerant: anything else is skipped). */
function storedSignals(place: SignalSource): ClosureSignal[] {
  const list = place.closedSignals;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (s): s is ClosureSignal =>
      !!s && typeof s === 'object' && SIGNAL_CODES.has((s as ClosureSignal).code) && typeof (s as ClosureSignal).observedAt === 'string',
  );
}

/**
 * A stored signal that the current rule no longer raises: a lifecycle-prefixed former use
 * (`was:shop=pastry`) on a place whose cached OSM tags have an active main feature (`amenity=cafe`).
 * Older versions flagged those "maybe closed".
 */
function isFalseFlag(s: ClosureSignal, tags: Readonly<Record<string, string>> | null | undefined): boolean {
  return s.code === 'lifecycle_prefix' && !!tags && hasActiveFeature(tags);
}

/** Signals stored on a place (tolerant: anything else is skipped), without the false flags of older versions. */
export function readSignals(place: SignalSource): ClosureSignal[] {
  return storedSignals(place).filter((s) => !isFalseFlag(s, place.osmTags));
}

/**
 * The patch that clears a place's false closure flags stored by an older version (see
 * `isFalseFlag`), or null when there is none. With no other sign left waiting for an answer, a
 * "maybe closed" place is open again.
 */
export function falseFlagPatch(place: Pick<PlaceRecord, 'closedSignals' | 'osmTags' | 'status'>): PlaceOsmData | null {
  const stored = storedSignals(place);
  const kept = stored.filter((s) => !isFalseFlag(s, place.osmTags));
  if (kept.length === stored.length) return null;
  const status = place.status === 'maybe_closed' && !kept.some((s) => !s.acknowledged) ? 'open' : place.status;
  return { status, closedSignals: kept };
}

/** The element a re-mapped place stands under now ("Moved or redrawn on OpenStreetMap"), from its signal. */
export interface RemapTarget {
  ref: OsmRef;
  name: string;
  lat: number;
  lon: number;
  category: string | null;
}

/** The new element of a place re-mapped on OpenStreetMap, while that signal waits for an answer (null otherwise). */
export function remapTargetOf(place: Pick<PlaceRecord, 'closedSignals'> & Partial<Pick<PlaceRecord, 'osmTags'>>): RemapTarget | null {
  const s = openSignals(place).find((x) => x.code === 'remapped');
  const d = s?.data;
  if (!d) return null;
  const id = Number(d.id);
  const lat = Number(d.lat);
  const lon = Number(d.lon);
  if ((d.type !== 'node' && d.type !== 'way' && d.type !== 'relation') || !Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(lat) || !Number.isFinite(lon) || !d.name) return null;
  return { ref: { type: d.type, id }, name: d.name, lat, lon, category: d.category ?? null };
}

/** Earliest date of the signals ("maybe closed since"). */
export function signalsSince(signals: readonly ClosureSignal[]): string | null {
  const dates = signals.map((s) => s.since ?? s.observedAt).filter(Boolean).sort();
  return dates[0] ?? null;
}

export function parseResolutions(raw: string | null | undefined): ResolutionMap {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: ResolutionMap = {};
    for (const [k, r] of Object.entries(v as Record<string, unknown>)) {
      const d = (r as UserResolution | null)?.decision;
      const at = (r as UserResolution | null)?.decidedAt;
      const hash = (r as UserResolution | null)?.tagsHash;
      if ((d === 'closed' || d === 'still_open' || d === 'moved' || d === 'acknowledged') && typeof at === 'string' && !Number.isNaN(Date.parse(at))) {
        out[k] = { decision: d, decidedAt: at, ...(typeof hash === 'string' && hash ? { tagsHash: hash } : {}) };
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Grouped notice: the maybe-closed places among mine, if one is due (at most monthly). */
export function noticeFor(
  maybeClosed: readonly { id: string; name: string }[],
  lastNoticeAt: string | null,
  now: Date,
): { places: { id: string; name: string }[] } | null {
  return shouldShowClosureNotice(lastNoticeAt, maybeClosed.length, now) ? { places: [...maybeClosed] } : null;
}

/** Two sets of answers in one: per place, the latest (`decidedAt`) wins. */
export function mergeResolutions(...sets: readonly Readonly<ResolutionMap>[]): ResolutionMap {
  const out: ResolutionMap = {};
  for (const set of sets) {
    for (const [id, r] of Object.entries(set)) {
      const prev = out[id];
      if (!prev || Date.parse(r.decidedAt) > Date.parse(prev.decidedAt)) out[id] = r;
    }
  }
  return out;
}

/**
 * A place whose closure flag needs nothing from me any more: its closure is confirmed, or it is
 * not "maybe closed" with an unanswered sign (answered on any of my devices, or OSM no longer
 * flags it). What's new's "To handle" drops its closure entries (`ClosureEventLog.markAnswered`).
 */
export function isFlagSettled(place: Pick<PlaceRecord, 'status' | 'closedSignals'> & Partial<Pick<PlaceRecord, 'osmTags'>>, answer: UserResolution | undefined): boolean {
  if (isSettledAnswer(answer) || place.status === 'closed') return true;
  return place.status !== 'maybe_closed' || openSignals(place).length === 0;
}

/**
 * An answer given on another device of mine, applied to this device's place cache: the patch that
 * gives the place the state answering on its card gives (`patchFromResolution`), or null when
 * there is nothing to do (already so, or the answer is about an older flag). The answer covers the
 * current flag when it was given on the same OSM tags (`tagsHash`, `currentHash`: `tagsHashOf`),
 * or, without fingerprints to compare, when it is newer than every signal.
 */
export function answeredNow(
  place: Pick<PlaceRecord, 'status' | 'closedSignals' | 'osmTags'>,
  answer: UserResolution,
  currentHash: string | undefined,
): PlaceOsmData | null {
  const signals = readSignals(place);
  // "Confirmed closed" covers any flag (the OSM data this device has may differ from the other's).
  const covers =
    answer.decision === 'closed'
      ? true
      : answer.tagsHash && currentHash
      ? answer.tagsHash === currentHash
      : signals.every((x) => Date.parse(x.observedAt) <= Date.parse(answer.decidedAt));
  if (!covers) return null;
  const patch = patchFromResolution(answer.decision, signals);
  const same = patch.status === place.status && JSON.stringify(patch.closedSignals ?? []) === JSON.stringify(signals);
  return same ? null : patch;
}
