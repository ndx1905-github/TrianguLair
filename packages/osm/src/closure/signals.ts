/**
 * Closed-place detection, pure part: signals from an OSM observation and
 * from user/friend reports, and the resulting status (SPEC "Closed place
 * detection").
 *
 * Nothing here ever decides "closed" on its own: signals make a place
 * "maybe closed", and only the user's confirmation makes it "closed".
 */
import { type CategoryId, LIFECYCLE_PREFIXES, PRIMARY_KEYS, categorize } from '../categories.ts';
import { isPermanentlyOff } from '../opening-hours.ts';
import type { LatLon, OsmElement, OsmRef } from '../types.ts';

export type PlaceStatus = 'open' | 'maybe_closed' | 'closed';
export type Reliability = 'low' | 'medium' | 'high';

export type ClosureSignalCode =
  | 'deleted'
  /**
   * Older versions only (before 0.9.0-beta.66): the element was missing from an Overpass answer
   * and its deletion was not confirmed. Never raised any more: absence is only ever read from the
   * OSM API (410 Gone); stored ones are re-checked and cleared once the element answers.
   */
  | 'not_found'
  /**
   * The element was deleted (410 Gone) and an element with the same name and kind of place stands
   * within ~50 m (re-mapped: a node merged into its building, re-drawn under a new id). Not a
   * closure: `data` holds the new element (`type`, `id`, `name`, `lat`, `lon`, `category`), the
   * card offers to link to it (one tap, never by itself).
   */
  | 'remapped'
  /** At import: no OSM place of that name near the position the source gave (low reliability). */
  | 'not_found_nearby'
  | 'lifecycle_prefix'
  | 'lifecycle_tag'
  | 'shop_vacant'
  | 'end_date_past'
  | 'name_changed'
  | 'category_changed'
  | 'opening_hours_removed'
  | 'opening_hours_off'
  /** Closed for a while (works, renovation, not open yet): `data.reopening` is OSM's `opening_date` when known. */
  | 'temporarily_closed'
  | 'user_report'
  | 'friend_report';

export interface ClosureSignal {
  code: ClosureSignalCode;
  reliability: Reliability;
  source: 'osm' | 'user' | 'friend';
  /** English explanation for the badge ("Tagged disused:amenity=restaurant"); the app may translate by code. */
  detail: string;
  /** When the evidence appeared, when known (OSM edit or deletion time, report time). ISO 8601. */
  since?: string;
  /** When this check saw it. ISO 8601. */
  observedAt: string;
  /** OSM version the signal was read from. */
  osmVersion?: number;
  /** Structured details: tag, previous/current values. */
  data?: Record<string, string>;
  /**
   * Seen and acknowledged by the user ("Got it") while the OSM tags it comes from were the same:
   * kept to describe the place (e.g. "Temporarily closed"), never counted for the status.
   */
  acknowledged?: boolean;
}

/** What the app stored at the previous check, to detect changes. */
export interface PlaceSnapshot {
  name?: string;
  category?: CategoryId;
  openingHours?: string;
  version?: number;
  location?: LatLon;
}

/** What OSM says about the element now. */
export type OsmObservation =
  | { kind: 'present'; element: OsmElement }
  /** Deletion confirmed (OSM API 410 Gone). */
  | { kind: 'deleted'; deletedAt?: string; lastVersion?: OsmElement }
  /** Deleted (410 Gone), but re-mapped: the same place under a new element nearby. */
  | { kind: 'remapped'; deletedAt?: string; lastVersion?: OsmElement; replacement: RemappedTo }
  /**
   * Nothing can be said: Overpass did not return it and the OSM API could not be asked (error,
   * timeout, rate limit, budget used up) or never knew the id (404). No signal: the check is
   * inconclusive and is retried (an empty or failed answer is never "absent").
   */
  | { kind: 'unknown'; reason: 'api_failed' | 'api_skipped' | 'api_not_found' | 'overpass_empty' };

/** The element a re-mapped place stands under now. */
export interface RemappedTo {
  ref: OsmRef;
  name: string;
  location: LatLon;
  /** `key=value` of its main tag (`amenity=restaurant`). */
  category?: string;
  /** Metres from where the old element was. */
  distance: number;
}

export function snapshotOf(el: OsmElement): PlaceSnapshot {
  const tags = el.tags ?? {};
  const s: PlaceSnapshot = {};
  if (tags.name) s.name = tags.name;
  const cat = categorize(tags);
  if (cat && !cat.lifecyclePrefix) s.category = cat.category;
  if (tags.opening_hours) s.openingHours = tags.opening_hours;
  if (el.version !== undefined) s.version = el.version;
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (lat !== undefined && lon !== undefined) s.location = { lat, lon };
  return s;
}

/** Name comparison that ignores case, accents, punctuation and spacing. */
export function sameName(a: string, b: string): boolean {
  const n = (s: string) =>
    s
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');
  return n(a) === n(b);
}

/** `end_date` (YYYY, YYYY-MM or YYYY-MM-DD) strictly before `now`'s day. */
export function endDatePassed(value: string, now: Date): boolean {
  const m = /^\s*(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?\s*$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  // The end is the last day of the given period.
  const end = m[3]
    ? new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[3]) + 1))
    : m[2]
      ? new Date(Date.UTC(y, Number(m[2]), 1))
      : new Date(Date.UTC(y + 1, 0, 1));
  return now.getTime() >= end.getTime();
}

/** A YYYY, YYYY-MM or YYYY-MM-DD date that has not fully passed yet (`opening_date` in the future). */
export function dateAhead(value: string | undefined, now: Date): boolean {
  if (!value || !/^\s*\d{4}(?:-\d{2})?(?:-\d{2})?\s*$/.test(value)) return false;
  return !endDatePassed(value, now);
}

/** Lifecycle prefixes that may be temporary (a museum `disused:` during works); the others mean gone. */
const PAUSE_PREFIXES = new Set<string>(['disused', 'closed']);
/** Words of a note, a description or an hours comment that say the closure is temporary. */
const TEMP_HINT =
  /(renovat|r[ée]nov|travaux|restoration|restaurat|refurbish|temporar|temporaire|provisoire|re-?open|r[ée]ouv|closed until|ferm[ée]e? jusqu|until further notice|jusqu'[àa] nouvel ordre)/i;

/** Keys whose values make up the closure state of an element (see `closureTagsHash`). */
function closureKey(k: string): boolean {
  if (k === 'check_date' || k.startsWith('check_date:')) return false;
  if (['name', 'opening_hours', 'opening_date', 'end_date', 'disused', 'abandoned', 'construction', 'building'].includes(k)) return true;
  if ((PRIMARY_KEYS as readonly string[]).includes(k)) return true;
  const prefix = k.split(':')[0]!;
  return prefix === 'construction' || (LIFECYCLE_PREFIXES as readonly string[]).includes(prefix);
}

/**
 * Short fingerprint of the tags the closure signals are read from (name, hours, main tags,
 * lifecycle and construction tags, `opening_date`, `end_date`); `check_date`, notes and any other
 * edit leave it unchanged. `null` (the element is gone) has its own value. Stored with the user's
 * answer: the same signals are not raised again while it stays the same.
 */
export function closureTagsHash(tags: Readonly<Record<string, string>> | null | undefined): string {
  if (!tags) return 'gone';
  const text = Object.keys(tags)
    .filter(closureKey)
    .sort()
    .map((k) => `${k}=${tags[k]}`)
    .join('\n');
  // FNV-1a, 32 bits: enough to tell "changed" from "unchanged" for one place.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * A temporary closure read from the tags, or null: hours `off`/`closed`, an `opening_date` still
 * ahead, construction tags (`construction:amenity=*`, `amenity=construction`, `building=construction`),
 * or a `disused:` main tag with a note or description about works or a reopening. Never when the
 * tags say the place is gone for good (see `osmSignals`).
 */
export function temporaryClosure(tags: Readonly<Record<string, string>>, now: Date): { reopening?: string; reason: string } | null {
  const reopening = dateAhead(tags.opening_date, now) ? tags.opening_date!.trim() : undefined;
  const at = reopening ? { reopening } : {};
  if (reopening) return { ...at, reason: 'opening_date' };
  const construction =
    PRIMARY_KEYS.some((k) => tags[`construction:${k}`] !== undefined || tags[k] === 'construction') || tags.building === 'construction';
  if (construction) return { reason: 'construction' };
  if (isPermanentlyOff(tags.opening_hours)) return { reason: 'opening_hours' };
  const paused = !hasActiveFeature(tags) && Object.keys(tags).some((k) => PAUSE_PREFIXES.has(k.split(':')[0]!) && (PRIMARY_KEYS as readonly string[]).includes(k.split(':')[1] ?? '')) || tags.disused === 'yes';
  const hint = Object.entries(tags).some(([k, v]) => /^(note|description|fixme|opening_hours:note)(:|$)/.test(k) && TEMP_HINT.test(v));
  if (paused && hint) return { reason: 'note' };
  return null;
}

/** Main feature keys whose (non-lifecycle) value makes an element an active place. */
const ACTIVE_KEYS: readonly string[] = [...PRIMARY_KEYS, 'healthcare', 'club', 'emergency'];
/** Values of a main key that do not describe an active feature. */
const INACTIVE_VALUES = new Set(['no', 'vacant', 'disused', 'abandoned', 'closed', 'demolished', 'razed', 'removed']);

/**
 * True when the element has an active main feature tag (`amenity=cafe`, `shop=bakery`,
 * `healthcare=doctor`…): lifecycle-prefixed keys (`was:shop=…`) then record a former use only.
 */
export function hasActiveFeature(tags: Readonly<Record<string, string>>): boolean {
  return ACTIVE_KEYS.some((k) => {
    const v = tags[k];
    return v !== undefined && v.trim() !== '' && !INACTIVE_VALUES.has(v.trim());
  });
}

/** Signals from OSM. `previous` is the snapshot stored at the last check (if any). */
export function osmSignals(obs: OsmObservation, previous: PlaceSnapshot | undefined, now: Date = new Date()): ClosureSignal[] {
  const observedAt = now.toISOString();
  if (obs.kind === 'deleted') {
    return [
      {
        code: 'deleted',
        reliability: 'high',
        source: 'osm',
        detail: 'Deleted from OpenStreetMap',
        ...(obs.deletedAt ? { since: obs.deletedAt } : {}),
        observedAt,
      },
    ];
  }
  if (obs.kind === 'remapped') {
    const r = obs.replacement;
    return [
      {
        code: 'remapped',
        reliability: 'medium',
        source: 'osm',
        detail: `Moved or redrawn in OpenStreetMap (now ${r.ref.type}/${r.ref.id})`,
        ...(obs.deletedAt ? { since: obs.deletedAt } : {}),
        observedAt,
        data: {
          type: r.ref.type,
          id: String(r.ref.id),
          name: r.name,
          lat: String(r.location.lat),
          lon: String(r.location.lon),
          distance: String(Math.round(r.distance)),
          ...(r.category ? { category: r.category } : {}),
        },
      },
    ];
  }
  // Absence is never read from an empty or failed answer.
  if (obs.kind === 'unknown') return [];

  const el = obs.element;
  const tags = el.tags ?? {};
  const out: ClosureSignal[] = [];
  const base = {
    source: 'osm' as const,
    observedAt,
    ...(el.timestamp ? { since: el.timestamp } : {}),
    ...(el.version !== undefined ? { osmVersion: el.version } : {}),
  };
  // Lifecycle prefixes: disused:shop=…, was:amenity=…, abandoned:… They only mean "closed" when
  // the element has no active main feature: next to one (`amenity=cafe` + `was:shop=pastry`) they
  // record a former use of a place that is still active, and say nothing about a closure.
  if (!hasActiveFeature(tags)) {
    for (const prefix of LIFECYCLE_PREFIXES) {
      for (const key of PRIMARY_KEYS) {
        const v = tags[`${prefix}:${key}`];
        if (v === undefined) continue;
        out.push({
          ...base,
          code: 'lifecycle_prefix',
          reliability: 'high',
          detail: `Tagged ${prefix}:${key}=${v}`,
          data: { key: `${prefix}:${key}`, value: v },
        });
      }
    }
  }
  for (const k of ['disused', 'abandoned']) {
    if (tags[k] === 'yes') out.push({ ...base, code: 'lifecycle_tag', reliability: 'high', detail: `Tagged ${k}=yes`, data: { key: k, value: 'yes' } });
  }
  if (tags.shop === 'vacant' || tags.amenity === 'vacant') {
    out.push({ ...base, code: 'shop_vacant', reliability: 'high', detail: 'Premises marked vacant', data: { key: tags.shop === 'vacant' ? 'shop' : 'amenity', value: 'vacant' } });
  }
  if (tags.end_date && endDatePassed(tags.end_date, now)) {
    out.push({ ...base, code: 'end_date_past', reliability: 'high', detail: `Ended on ${tags.end_date.trim()}`, data: { key: 'end_date', value: tags.end_date } });
  }

  // Closed for a while, not gone: hours off, opening date ahead, works… unless the tags say gone for good.
  const gone = out.some((x) => x.code !== 'lifecycle_prefix' && !(x.code === 'lifecycle_tag' && x.data?.key === 'disused'))
    || out.some((x) => x.code === 'lifecycle_prefix' && !PAUSE_PREFIXES.has(String(x.data?.key).split(':')[0] ?? ''));
  const temp = gone ? null : temporaryClosure(tags, now);
  if (temp) {
    out.length = 0; // only pausable lifecycle signals (`disused:`…) were there
    out.push({
      ...base,
      code: 'temporarily_closed',
      // Hours set to "off" alone stay a weak sign, as before.
      reliability: temp.reason === 'opening_hours' ? 'low' : 'medium',
      detail: temp.reopening ? `Temporarily closed, reopening planned on ${temp.reopening}` : 'Temporarily closed',
      data: { reason: temp.reason, ...(temp.reopening ? { reopening: temp.reopening } : {}) },
    });
  }

  // Change signals only add noise once a lifecycle signal already says "closed".
  const lifecycle = out.length > 0;
  if (previous?.name) {
    if (!tags.name) {
      if (!lifecycle) {
        out.push({ ...base, code: 'name_changed', reliability: 'medium', detail: `Name "${previous.name}" removed`, data: { previous: previous.name } });
      }
    } else if (!sameName(previous.name, tags.name)) {
      out.push({
        ...base,
        code: 'name_changed',
        reliability: 'medium',
        detail: `Name changed from "${previous.name}" to "${tags.name}"`,
        data: { previous: previous.name, current: tags.name },
      });
    }
  }
  const cat = categorize(tags);
  if (!lifecycle && previous?.category && cat && !cat.lifecyclePrefix && cat.category !== previous.category) {
    out.push({
      ...base,
      code: 'category_changed',
      reliability: 'medium',
      detail: `Category changed from ${previous.category} to ${cat.category}`,
      data: { previous: previous.category, current: cat.category },
    });
  }

  if (temp) {
    // The hours are part of the temporary closure.
  } else if (isPermanentlyOff(tags.opening_hours)) {
    out.push({ ...base, code: 'opening_hours_off', reliability: 'low', detail: `Opening hours set to "${tags.opening_hours}"`, data: { value: tags.opening_hours! } });
  } else if (previous?.openingHours && !tags.opening_hours && out.length === 0) {
    out.push({ ...base, code: 'opening_hours_removed', reliability: 'low', detail: 'Opening hours removed', data: { previous: previous.openingHours } });
  }
  return out;
}

export interface ClosureReport {
  /** `me` for my own report, or the friend's person id. */
  by: 'me' | string;
  kind: 'closed' | 'open' | 'moved';
  reportedAt: string;
}

/** Signals from "closed" reports: mine or a friend's (medium), high from 2 distinct reporters. */
export function reportSignals(reports: ClosureReport[], now: Date = new Date()): ClosureSignal[] {
  // Latest report per person wins (a friend may say "closed" then "open").
  const latest = new Map<string, ClosureReport>();
  for (const r of [...reports].sort((a, b) => a.reportedAt.localeCompare(b.reportedAt))) latest.set(r.by, r);
  const closed = [...latest.values()].filter((r) => r.kind === 'closed');
  const reliability: Reliability = closed.length >= 2 ? 'high' : 'medium';
  return closed.map((r) => ({
    code: r.by === 'me' ? ('user_report' as const) : ('friend_report' as const),
    reliability,
    source: r.by === 'me' ? ('user' as const) : ('friend' as const),
    detail: r.by === 'me' ? 'You reported it closed' : 'A friend reported it closed',
    since: r.reportedAt,
    observedAt: now.toISOString(),
    ...(r.by === 'me' ? {} : { data: { by: r.by } }),
  }));
}

/** The user's answer to a "maybe closed" notice. */
export interface UserResolution {
  /** `acknowledged`: "Got it" on a flag (seen, nothing to change): kept to describe the place, not raised again. */
  decision: 'closed' | 'still_open' | 'moved' | 'acknowledged';
  decidedAt: string;
  /** `closureTagsHash` of the OSM tags when the user answered: the same OSM signals stay answered while it is unchanged. */
  tagsHash?: string;
}

export interface ClosureAssessment {
  status: PlaceStatus;
  /** Signals still standing after the user's last answer, strongest first. */
  signals: ClosureSignal[];
  reliability?: Reliability;
  /** Earliest known date of the standing signals ("maybe closed since"). */
  since?: string;
  /** True when the app should offer to fix OSM (signal from users only, SPEC step 5). */
  suggestOsmEdit: boolean;
}

const RANK: Record<Reliability, number> = { low: 0, medium: 1, high: 2 };

/**
 * Combines signals with the user's last answer:
 * - "closed" confirmed by the user → closed;
 * - "still open"/"moved" dismisses signals whose evidence is not newer than
 *   the answer (signals with no known date are dismissed too: the user saw them);
 * - any remaining signal at or above `minReliability` → maybe closed.
 */
export function assessClosure(
  signals: ClosureSignal[],
  resolution?: UserResolution,
  opts: { minReliability?: Reliability; tagsHash?: string } = {},
): ClosureAssessment {
  const min = RANK[opts.minReliability ?? 'low'];
  let standing = signals.filter((s) => RANK[s.reliability] >= min);
  let acknowledged: ClosureSignal[] = [];
  if (resolution && resolution.decision !== 'closed') {
    const newer = (s: ClosureSignal) => s.since !== undefined && s.since > resolution.decidedAt;
    if (resolution.tagsHash !== undefined && opts.tagsHash !== undefined) {
      // Answered with a fingerprint of the tags: OSM signals stay answered until those tags change
      // (any other edit of the element, a new check_date, does not raise them again).
      const same = resolution.tagsHash === opts.tagsHash;
      const answered = standing.filter((s) => s.source === 'osm' && same);
      standing = standing.filter((s) => (s.source === 'osm' ? !same : newer(s)));
      if (resolution.decision === 'acknowledged') acknowledged = answered.map((s) => ({ ...s, acknowledged: true }));
    } else {
      standing = standing.filter(newer);
    }
  }
  standing.sort((a, b) => RANK[b.reliability] - RANK[a.reliability]);
  const reliability = standing[0]?.reliability;
  // `signals` also lists the acknowledged ones (marked), after the standing ones; they never count.
  const dates = standing.map((s) => s.since).filter((d): d is string => !!d).sort();
  const fromOsm = standing.some((s) => s.source === 'osm');
  // "Moved or redrawn" is not a closure: it waits for an answer ("Link to the new one") without "maybe closed".
  const closing = standing.filter((s) => s.code !== 'remapped');
  const status: PlaceStatus = resolution?.decision === 'closed' ? 'closed' : closing.length > 0 ? 'maybe_closed' : 'open';
  return {
    status,
    signals: [...standing, ...acknowledged],
    ...(reliability ? { reliability } : {}),
    ...(dates[0] ? { since: dates[0] } : {}),
    // OSM does not know yet: the information comes from people only.
    suggestOsmEdit: !fromOsm && (status === 'closed' || closing.length > 0),
  };
}
