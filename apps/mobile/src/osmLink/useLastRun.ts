/**
 * The last bulk search's outcomes (lastRun.ts) for the screens: one copy in memory, written to the
 * device on every change. Tiny external store (as useReview.ts).
 */
import { useSyncExternalStore } from 'react';

import { loadLastRun, saveLastRun, type LastRun } from './lastRun';

let state: LastRun | null = null;
const listeners = new Set<() => void>();

export function lastRunState(): LastRun {
  if (!state) state = loadLastRun();
  return state;
}

/** Applies a change (a pure function of lastRun.ts) and keeps it on the device. */
export function updateLastRun(fn: (s: LastRun) => LastRun): LastRun {
  state = fn(lastRunState());
  saveLastRun(state);
  listeners.forEach((l) => l());
  return state;
}

export function useLastRun(): LastRun {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    lastRunState,
    lastRunState,
  );
}

/** Tests and a remote wipe: forget the copy in memory. */
export function resetLastRunCache(): void {
  state = null;
}
