/** Ordered by dependency: stop producers, fence secrets, then flush/close the DB sink. */
export type BrowserWriterPhase = 'quiesce' | 'identity' | 'database';
export interface BrowserWriteFenceState {
  closing: boolean;
  closed: boolean;
  activeOperations: number;
  activeWrites: number;
  temporaryOwners: Set<symbol>;
  idleWaiters: Set<() => void>;
}
interface Entry {
  phase: BrowserWriterPhase;
  drain: () => Promise<void>;
  dispose: () => Promise<void>;
  generation: BrowserWriterGeneration | null;
  departing: boolean;
  started: boolean;
  cleanup: Promise<void> | null;
}

export interface BrowserWriterGeneration {
  readonly entries: Set<Entry>;
  readonly pending: Set<Entry>;
  frozen: boolean;
  draining: Promise<void> | null;
  cleanupBatch: Promise<void> | null;
  readonly writeFence: BrowserWriteFenceState;
}

let currentGeneration: BrowserWriterGeneration | null = null;
let writerLeaseRequired = false;
const nativeWriteFence = createWriteFenceState();
const nativeDepartures = new Set<Entry>();
let nativeCleanup: Promise<void> | null = null;
const nativePending = new Set<Entry>();

/** Called only after this tab has acquired its origin write lock. */
export function beginBrowserWriterGeneration(): BrowserWriterGeneration {
  if (currentGeneration) throw new Error('Previous browser writer generation has not drained');
  writerLeaseRequired = true;
  return (currentGeneration = {
    entries: new Set(), pending: new Set(), frozen: false, draining: null, cleanupBatch: null,
    writeFence: createWriteFenceState(),
  });
}

export function currentBrowserWriterGeneration(): BrowserWriterGeneration | null {
  return currentGeneration;
}

export function isBrowserWriterLeaseRequired(): boolean {
  return writerLeaseRequired;
}

function createWriteFenceState(): BrowserWriteFenceState {
  return { closing: false, closed: false, activeOperations: 0, activeWrites: 0, temporaryOwners: new Set(), idleWaiters: new Set() };
}

export function registerBrowserWriterDrain(
  phase: BrowserWriterPhase,
  drain: () => Promise<void>,
  dispose: () => Promise<void> = drain,
): () => Promise<void> {
  const generation = currentGeneration;
  if (!generation && writerLeaseRequired) throw new Error('Browser writer registered without an active origin lease');
  if (generation?.frozen) throw new Error('Browser writer registered during lease teardown');
  const entry: Entry = { phase, drain, dispose, generation, departing: false, started: false, cleanup: null };
  generation?.entries.add(entry);
  return () => {
    if (entry.cleanup) return entry.cleanup;
    entry.departing = true;
    if (generation) {
      if (generation.frozen) return generation.draining ?? Promise.resolve();
      generation.pending.add(entry);
      entry.cleanup = queueDepartures(generation);
    } else {
      nativeDepartures.add(entry);
      nativePending.add(entry);
      entry.cleanup = queueNativeDepartures();
    }
    void entry.cleanup.catch(() => {
      entry.cleanup = null;
      entry.started = false;
      generation?.pending.add(entry);
      if (!generation) nativePending.add(entry);
    });
    return entry.cleanup;
  };
}

function ordered(entries: Iterable<Entry>): Entry[] {
  const order: BrowserWriterPhase[] = ['quiesce', 'identity', 'database'];
  return [...entries].sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase));
}

function drainEntries(entries: Iterable<Entry>): Promise<void> {
  return (async () => {
    for (const phase of ['quiesce', 'identity', 'database'] as const) {
      await Promise.all([...entries].filter((entry) => entry.phase === phase).map((entry) => entry.drain()));
    }
  })();
}

function queueDepartures(generation: BrowserWriterGeneration): Promise<void> {
  if (generation.cleanupBatch) return generation.cleanupBatch;
  // Batch React effect cleanups from one commit so sibling resources retain
  // phase ordering. The batch contains departing resources only.
  const run = Promise.resolve().then(async () => {
    if (generation.frozen) {
      if (generation.draining) await generation.draining;
      return;
    }
    while (generation.pending.size && !generation.frozen) {
      const batch = [...generation.pending];
      generation.pending.clear();
      for (const entry of batch) entry.started = true;
      try {
        for (const phase of ['quiesce', 'identity', 'database'] as const) {
          await Promise.all(batch.filter((entry) => entry.phase === phase).map((entry) => entry.dispose()));
        }
        for (const entry of batch) generation.entries.delete(entry);
      } catch (error) {
        for (const entry of batch) {
          entry.started = false;
          entry.cleanup = null;
          generation.pending.add(entry);
        }
        throw error;
      }
    }
  });
  const cleanup = run.finally(() => { generation.cleanupBatch = null; });
  generation.cleanupBatch = cleanup;
  return cleanup;
}

function queueNativeDepartures(): Promise<void> {
  if (nativeCleanup) return nativeCleanup;
  const run = Promise.resolve().then(async () => {
    while (nativePending.size) {
      const batch = ordered(nativePending);
      nativePending.clear();
      for (const entry of batch) entry.started = true;
      try {
        for (const phase of ['quiesce', 'identity', 'database'] as const) {
          await Promise.all(batch.filter((entry) => entry.phase === phase).map((entry) => entry.dispose()));
        }
        for (const entry of batch) nativeDepartures.delete(entry);
      } catch (error) {
        for (const entry of batch) {
          entry.started = false;
          entry.cleanup = null;
          nativePending.add(entry);
        }
        throw error;
      }
    }
  });
  nativeCleanup = run.finally(() => { nativeCleanup = null; });
  return nativeCleanup;
}

export function drainBrowserWriters(generation: BrowserWriterGeneration): Promise<void> {
  if (generation.draining) return generation.draining;
  generation.frozen = true;
  const snapshot = [...generation.entries];
  generation.pending.clear();
  const run = (async () => {
    for (const phase of ['quiesce', 'identity', 'database'] as const) {
      const entries = snapshot.filter((entry) => entry.phase === phase);
      await Promise.all(entries.map((entry) => entry.started ? entry.cleanup ?? Promise.resolve() : entry.drain()));
    }
    for (const entry of snapshot) generation.entries.delete(entry);
    if (currentGeneration === generation) currentGeneration = null;
  })();
  const draining = run.catch((error: unknown) => {
    generation.draining = null;
    throw error;
  });
  generation.draining = draining;
  return draining;
}
