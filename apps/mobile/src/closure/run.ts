/**
 * Runs closed-place checks against OSM (T-113) and writes the results to the
 * place cache. Only ever called while the app is in use (on open, on return
 * to the foreground, when a card opens): there is no background task.
 */
import type { DataStore, PlaceRecord, Repository } from '@triangulair/data';
import type { CheckResult, OsmClient, UserResolution } from '@triangulair/osm';
import { SqliteStateStore } from '@triangulair/sync';

import { getSetting, removeSetting } from '../data/deviceSettings';
import {
  answeredNow,
  checkInputOf,
  dueCandidates,
  assessmentWith,
  falseFlagPatch,
  hasUnconfirmedAbsence,
  isFlagSettled,
  MAX_BATCHES_PER_RUN,
  mergeResolutions,
  parseResolutions,
  patchFromResolution,
  patchFromResult,
  readSignals,
  tagsHashOf,
  RESOLUTIONS_KEY,
  RUN_BATCH,
  type ResolutionMap,
} from './glue';
import { ClosureEventLog, type Detection } from './events';
import { entryKey, markKey } from '../sync/whatsNew';

/**
 * My answers to closure flags: in my document (DataStore `closureAnswers`, the same on all my
 * devices), with those still kept on this device by older versions (`RESOLUTIONS_KEY`, until
 * `migrateResolutions` moves them); the latest answer of a place wins.
 */
export function loadResolutions(store: DataStore): ResolutionMap {
  return mergeResolutions(store.closureAnswers(), parseResolutions(getSetting(RESOLUTIONS_KEY)));
}

/** Stores my answer in my document (synced to my other devices; never published to friends). */
export function saveResolution(store: DataStore, placeId: string, decision: UserResolution['decision'], now = new Date(), tagsHash?: string): void {
  store.editClosureAnswers({ [placeId]: { decision, decidedAt: now.toISOString(), ...(tagsHash ? { tagsHash } : {}) } });
}

/**
 * Once: the answers older versions kept on this device go into my document (union with what my
 * other devices answered, the latest wins), then the device copy is removed. Returns how many.
 */
export function migrateResolutions(store: DataStore): number {
  const local = parseResolutions(getSetting(RESOLUTIONS_KEY));
  const n = Object.keys(local).length;
  if (n > 0) store.editClosureAnswers(local);
  if (getSetting(RESOLUTIONS_KEY) !== null) removeSetting(RESOLUTIONS_KEY);
  return n;
}

/**
 * Answers given on another device of mine: the flag they answer is settled here too (the place
 * cache, which each device keeps, gets the same status and signals as after answering on the
 * card), and its What's new entries are marked answered (no longer unread). Local only; returns whether anything changed.
 */
export function applySyncedAnswers(store: DataStore): boolean {
  const answers = loadResolutions(store);
  // Only flagged places can be settled (a place open here has nothing to answer).
  const places = store.repo
    .queryPlaces({ source: 'mine', limit: 100_000 })
    .filter((h) => h.status !== 'open' && answers[h.id] && h.osmType && h.kind !== 'zone')
    .map((h) => store.repo.getPlace(h.id))
    .filter((p): p is PlaceRecord => !!p);
  const done: string[] = [];
  store.repo.transaction(() => {
    for (const p of places) {
      const a = answers[p.id]!;
      const patch = answeredNow(p, a, tagsHashOf(p));
      if (!patch) continue;
      store.repo.updatePlaceOsmData(p.id, patch);
      done.push(p.id);
    }
  });
  let news = 0;
  try {
    news = markHandled(store, answers);
  } catch (e) {
    console.warn('Could not update the closed-place news', e);
  }
  return done.length > 0 || news > 0;
}

/**
 * Marks answered the What's new closure entries that need nothing any more (see
 * `ClosureEventLog.markAnswered`, glue.ts `isFlagSettled`): stale entries go from "To handle" on
 * the next load. A place no longer in the cache keeps its entries as they are. Returns how many.
 */
export function markHandled(store: DataStore, answers: ResolutionMap = loadResolutions(store)): number {
  return closureLogOf(store).markAnswered(
    answers,
    (id) => {
      const p = store.repo.getPlace(id);
      return !!p && isFlagSettled(p, answers[id]);
    },
    // Handled on all my devices (a device whose place cache lags behind clears them too).
    (entries) => {
      try {
        const synced = store.closureAnswers();
        store.addAccountMarks(entries.map((e) => markKey('h', entryKey(e, synced))));
      } catch (e) {
        console.warn('Closure entries not marked handled', e);
      }
    },
  );
}

/** What's new entries of my places that may no longer exist (local database, this device only). */
export function closureLogOf(store: DataStore): ClosureEventLog {
  return new ClosureEventLog(new SqliteStateStore(store.repo.db));
}

/** Records the places newly flagged "maybe closed" in What's new (never fails a check). */
export function recordDetections(store: DataStore, found: readonly Detection[], how: 'check' | 'import', now = Date.now()): void {
  if (found.length === 0) return;
  try {
    const log = closureLogOf(store);
    if (how === 'import') log.recordImport(found, loadResolutions(store), now);
    else log.recordChecks(found, loadResolutions(store), now);
  } catch (e) {
    console.warn('Could not record the closed-place news', e);
  }
}

/** My saved places from OpenStreetMap (manual points are never checked). */
export function myOsmPlaces(repo: Repository): PlaceRecord[] {
  const out: PlaceRecord[] = [];
  for (const hit of repo.queryPlaces({ source: 'mine', limit: 100_000 })) {
    if (!hit.osmType || hit.kind === 'zone') continue;
    const p = repo.getPlace(hit.id);
    if (p) out.push(p);
  }
  return out;
}

/**
 * Re-evaluates the closure flags stored by older versions with the current rule (a former use
 * `was:shop=…` next to an active `amenity=cafe` is not a closure): clears the false ones and
 * removes their What's new entries. Local only (no network); returns the places cleared.
 */
export function clearFalseFlags(places: readonly PlaceRecord[], mutate: <T>(fn: (store: DataStore) => T) => T): string[] {
  const patches = places.map((p) => [p.id, falseFlagPatch(p)] as const).filter((x): x is readonly [string, NonNullable<ReturnType<typeof falseFlagPatch>>] => x[1] !== null);
  if (patches.length === 0) return [];
  const cleared = patches.filter(([, patch]) => patch.status === 'open').map(([id]) => id);
  mutate((store) => {
    store.repo.transaction(() => {
      for (const [id, patch] of patches) store.repo.updatePlaceOsmData(id, patch);
    });
    try {
      closureLogOf(store).removePlaces(cleared);
    } catch (e) {
      console.warn('Could not update the closed-place news', e);
    }
  });
  return cleared;
}

/** Checks the given places (one Overpass batch) and stores the results. */
export async function checkPlaces(
  places: readonly PlaceRecord[],
  osm: OsmClient,
  mutate: <T>(fn: (store: DataStore) => T) => T,
  signal?: AbortSignal,
): Promise<CheckResult[]> {
  const resolutions = mutate((store) => loadResolutions(store));
  const inputs = places.map((p) => checkInputOf(p, resolutions[p.id])).filter((x) => x !== null);
  if (inputs.length === 0) return [];
  const results = await osm.closure.check(inputs, signal ? { signal } : {});
  if (signal?.aborted) return [];
  const byRef = new Map(places.map((p) => [`${p.osmType}/${p.osmId}`, p]));
  mutate((store) => {
    const found: Detection[] = [];
    // My answers now: one given while OpenStreetMap was asked (on the card, or synced) wins.
    const latest = loadResolutions(store);
    // Places whose "not found" flag of an older version OpenStreetMap now contradicts.
    const cleared: string[] = [];
    store.repo.transaction(() => {
      for (const r of results) {
        const p = byRef.get(`${r.ref.type}/${r.ref.id}`);
        if (!p) continue;
        // Nothing could be said (Overpass did not return it, the OSM API did not answer): the
        // place stays as it is, its last check date too, and is asked again next time.
        if (r.inconclusive) continue;
        const assessment = assessmentWith(r, latest[p.id]);
        store.repo.updatePlaceOsmData(p.id, patchFromResult(r, assessment));
        if (hasUnconfirmedAbsence(p) && (r.observation.kind === 'present' || r.observation.kind === 'remapped') && assessment.status !== 'maybe_closed') cleared.push(p.id);
        if (assessment.status === 'maybe_closed') {
          const saveId = store.repo.getMySaveForPlace(p.id)?.id;
          found.push({ placeId: p.id, ...(saveId && { saveId }), name: p.name, signals: assessment.signals });
        }
      }
    });
    // "May no longer exist according to OpenStreetMap" in What's new, dated now.
    recordDetections(store, found, 'check', Date.parse(results[0]?.checkedAt ?? '') || Date.now());
    // The flag was computed by the app, never mine: its What's new and "To handle" entries go
    // with it; other flags OpenStreetMap no longer raises are marked handled.
    try {
      if (cleared.length > 0) closureLogOf(store).removePlaces(cleared);
      markHandled(store, latest);
    } catch (e) {
      console.warn('Could not update the closed-place news', e);
    }
  });
  return results;
}

/** One run when the app opens: due places, never-checked first, a few small batches. */
export async function runDueChecks(
  repo: Repository,
  osm: OsmClient,
  mutate: <T>(fn: (store: DataStore) => T) => T,
  signal: AbortSignal,
  now = new Date(),
): Promise<number> {
  const places = myOsmPlaces(repo);
  clearFalseFlags(places, mutate);
  const byId = new Map(places.map((p) => [p.id, p]));
  const due = dueCandidates(places, now, RUN_BATCH * MAX_BATCHES_PER_RUN);
  let checked = 0;
  for (let i = 0; i < due.length && !signal.aborted; i += RUN_BATCH) {
    const batch = due.slice(i, i + RUN_BATCH).map((c) => byId.get(c.placeId)!);
    const res = await checkPlaces(batch, osm, mutate, signal);
    checked += res.length;
  }
  return checked;
}

/**
 * "Confirm closed" / "Still open" / "Got it" / "I saw it open" on the card. Stored in my document
 * with the fingerprint of the OSM tags: the same flag is not raised again until those tags change,
 * on any of my devices; its What's new entries are marked answered (no longer unread).
 */
export function resolveClosure(
  place: PlaceRecord,
  decision: 'closed' | 'still_open' | 'acknowledged',
  mutate: <T>(fn: (store: DataStore) => T) => T,
  now = new Date(),
): void {
  mutate((store) => {
    // In my document: the answer counts on all my devices (applySyncedAnswers there).
    saveResolution(store, place.id, decision, now, tagsHashOf(place));
    store.repo.updatePlaceOsmData(place.id, patchFromResolution(decision, readSignals(place)));
    try {
      markHandled(store);
    } catch (e) {
      console.warn('Could not update the closed-place news', e);
    }
  });
}
