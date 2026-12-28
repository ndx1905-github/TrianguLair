/**
 * Closed-place check, network part: refreshes a batch of places from
 * Overpass (which also refreshes their cards, as the spec asks), confirms
 * deletions with the OSM API, looks for a new business at the same spot,
 * and turns all that into signals and a status.
 */
import { isAbortError } from '../errors.ts';
import { type PlaceInfo, normalizeElement } from '../normalize.ts';
import type { OsmApiClient } from '../osmapi.ts';
import type { NearbyPlace, OverpassClient } from '../overpass.ts';
import { categorize } from '../categories.ts';
import type { OsmElement, OsmRef, RequestOptions } from '../types.ts';
import { refKey } from '../types.ts';
import {
  type ClosureAssessment,
  type ClosureReport,
  type ClosureSignal,
  type OsmObservation,
  type PlaceSnapshot,
  type RemappedTo,
  type UserResolution,
  assessClosure,
  closureTagsHash,
  osmSignals,
  reportSignals,
  sameName,
  snapshotOf,
} from './signals.ts';

export interface CheckInput {
  ref: OsmRef;
  /** Snapshot stored at the previous check (name, category, hours, version, location). */
  previous?: PlaceSnapshot;
  /** The user's last answer to a "maybe closed" notice. */
  resolution?: UserResolution;
  /** "Closed" reports from me and friends. */
  reports?: ClosureReport[];
}

export interface CheckResult {
  ref: OsmRef;
  checkedAt: string;
  observation: OsmObservation;
  /**
   * Nothing could be said about the element (`observation.kind === 'unknown'`): Overpass did not
   * return it and the OSM API did not answer 200 or 410. Store nothing (keep the place's state as
   * it is, and its last check date, so it is retried soon).
   */
  inconclusive: boolean;
  /** Fresh card data (null when deleted/missing or no longer a place). */
  place: PlaceInfo | null;
  /** Store this for the next check (unchanged previous snapshot if the element is gone). */
  snapshot: PlaceSnapshot | undefined;
  signals: ClosureSignal[];
  assessment: ClosureAssessment;
  /** `closureTagsHash` of what OSM has now (stored with the user's answer). */
  tagsHash: string;
  /** A different named place at the same spot (likely the new business). */
  successor?: NearbyPlace;
}

export interface ClosureCheckerOptions {
  overpass: OverpassClient;
  /**
   * Confirms deletions (410 Gone) and their date. Without it, an element missing from Overpass
   * gives an inconclusive result (never a closure signal).
   */
  osmApi?: OsmApiClient;
  /** Cap on OSM API lookups per run (the OSM API is for editing; stay light). Default 10. */
  maxDeletionChecks?: number;
  /** Look for a new business within this radius (m) when a closure signal is found; 0 disables. Default 20. */
  successorRadius?: number;
  /** Look for the same place re-mapped under a new id within this radius (m) after a 410; 0 disables. Default 50. */
  remapRadius?: number;
  now?: () => Date;
}

const STRONG = new Set(['deleted', 'not_found', 'lifecycle_prefix', 'lifecycle_tag', 'shop_vacant', 'end_date_past']);

/**
 * An Overpass answer with none of the elements asked, for a batch this large, says more about the
 * server (an instance with an empty or partial database, a mirror being rebuilt) than about the
 * places: nothing is read from it, and the OSM API is not asked about each one.
 */
const SUSPECT_EMPTY_BATCH = 5;

export class ClosureChecker {
  private readonly maxDeletionChecks: number;
  private readonly successorRadius: number;
  private readonly remapRadius: number;
  private readonly now: () => Date;

  constructor(private readonly o: ClosureCheckerOptions) {
    this.maxDeletionChecks = o.maxDeletionChecks ?? 10;
    this.successorRadius = o.successorRadius ?? 20;
    this.remapRadius = o.remapRadius ?? 50;
    this.now = o.now ?? (() => new Date());
  }

  /**
   * Checks a batch (use `placesDueForCheck` to pick it). Always bypasses the cache. A failed
   * Overpass query throws (nothing is concluded from it); an element it does not return is only
   * "deleted" when the OSM API answers 410 Gone (or shows it deleted), never otherwise.
   */
  async check(inputs: CheckInput[], opts: RequestOptions = {}): Promise<CheckResult[]> {
    if (inputs.length === 0) return [];
    const reqOpts: RequestOptions = { ...opts, cache: 'reload' };
    const { found } = await this.o.overpass.getElements(
      inputs.map((i) => i.ref),
      reqOpts,
    );
    const now = this.now();
    let apiBudget = this.maxDeletionChecks;
    const suspect = found.size === 0 && new Set(inputs.map((i) => refKey(i.ref))).size >= SUSPECT_EMPTY_BATCH;
    const results: CheckResult[] = [];

    for (const input of inputs) {
      let observation: OsmObservation;
      const el = found.get(refKey(input.ref));
      if (el) {
        observation = { kind: 'present', element: el };
      } else if (suspect) {
        observation = { kind: 'unknown', reason: 'overpass_empty' };
      } else if (this.o.osmApi && apiBudget > 0) {
        apiBudget--;
        observation = await this.confirmMissing(input, opts);
      } else {
        observation = { kind: 'unknown', reason: 'api_skipped' };
      }

      const signals = [...osmSignals(observation, input.previous, now), ...reportSignals(input.reports ?? [], now)];
      const tagsHash = closureTagsHash(observation.kind === 'present' ? (observation.element.tags ?? {}) : null);
      const assessment = assessClosure(signals, input.resolution, { tagsHash });
      const place = observation.kind === 'present' ? normalizeElement(observation.element) : null;
      const result: CheckResult = {
        ref: input.ref,
        checkedAt: now.toISOString(),
        observation,
        inconclusive: observation.kind === 'unknown',
        place,
        snapshot: observation.kind === 'present' ? snapshotOf(observation.element) : input.previous,
        signals,
        assessment,
        tagsHash,
      };

      const location = place?.location ?? input.previous?.location;
      if (this.successorRadius > 0 && location && assessment.signals.some((s) => !s.acknowledged && STRONG.has(s.code))) {
        const successor = await this.findSuccessor(input, location, opts);
        if (successor) result.successor = successor;
      }
      results.push(result);
    }
    return results;
  }

  /** Overpass did not return it: the OSM API says whether it was deleted (410), and if so whether it was re-mapped. */
  private async confirmMissing(input: CheckInput, opts: RequestOptions): Promise<OsmObservation> {
    let r: Awaited<ReturnType<OsmApiClient['lookup']>>;
    try {
      r = await this.o.osmApi!.lookup(input.ref, { ...opts, withHistory: true, cache: 'reload' });
    } catch (e) {
      if (isAbortError(e)) throw e;
      // Error, timeout, rate limit: nothing can be said.
      return { kind: 'unknown', reason: 'api_failed' };
    }
    if (r.status === 'present') return { kind: 'present', element: r.element };
    // 404: the API never knew this id (a wrong reference, a redaction): it says nothing about the place.
    if (r.status === 'not_found') return { kind: 'unknown', reason: 'api_not_found' };
    const deleted = {
      ...(r.deletedAt ? { deletedAt: r.deletedAt } : {}),
      ...(r.lastVersion ? { lastVersion: r.lastVersion } : {}),
    };
    const replacement = await this.findRemapped(input, r.lastVersion, opts);
    return replacement ? { kind: 'remapped', ...deleted, replacement } : { kind: 'deleted', ...deleted };
  }

  /**
   * After a 410: the same place under another element within `remapRadius` (same name, same
   * kind of place), as when a node is merged into its building's way or a place is redrawn. Its
   * position is the last known one (the last visible version for a node, else my place's).
   */
  private async findRemapped(input: CheckInput, last: OsmElement | undefined, opts: RequestOptions): Promise<RemappedTo | undefined> {
    if (this.remapRadius <= 0) return undefined;
    const name = last?.tags?.name ?? input.previous?.name;
    const lat = last?.lat ?? last?.center?.lat ?? input.previous?.location?.lat;
    const lon = last?.lon ?? last?.center?.lon ?? input.previous?.location?.lon;
    if (!name || lat === undefined || lon === undefined) return undefined;
    const category = (last?.tags && categorize(last.tags)?.category) || input.previous?.category;
    try {
      const around = await this.o.overpass.nearby({ lat, lon }, { ...opts, radius: this.remapRadius, limit: 20 });
      const hit = around.find(
        (p) =>
          refKey(p.ref) !== refKey(input.ref) &&
          p.distance <= this.remapRadius &&
          !!p.name &&
          sameName(name, p.name) &&
          !p.lifecyclePrefix &&
          (!category || p.category === category),
      );
      if (!hit?.location || !hit.name) return undefined;
      return {
        ref: hit.ref,
        name: hit.name,
        location: hit.location,
        ...(hit.primaryTag ? { category: `${hit.primaryTag.key}=${hit.primaryTag.value}` } : {}),
        distance: hit.distance,
      };
    } catch (e) {
      if (isAbortError(e)) throw e;
      return undefined;
    }
  }

  private async findSuccessor(
    input: CheckInput,
    location: { lat: number; lon: number },
    opts: RequestOptions,
  ): Promise<NearbyPlace | undefined> {
    try {
      const around = await this.o.overpass.nearby(location, { ...opts, radius: this.successorRadius, limit: 5 });
      const oldName = input.previous?.name;
      return around.find(
        (p) =>
          refKey(p.ref) !== refKey(input.ref) &&
          p.distance <= this.successorRadius &&
          !!p.name &&
          (!oldName || !sameName(oldName, p.name)),
      );
    } catch (e) {
      if (isAbortError(e)) throw e;
      return undefined;
    }
  }
}
