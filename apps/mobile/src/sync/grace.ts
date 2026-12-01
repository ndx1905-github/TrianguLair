/**
 * The last pass after the app leaves the foreground (gap #5, spec "Synchronization and background": "the app finishes
 * the synchronization in progress and sends pending changes, within the short grace period the system allows").
 *
 * iOS suspends an app a few seconds after it moves to the background unless it asks for a grace period
 * (`beginBackgroundTask`, about 30 s on current systems; `modules/background-grace`, a local Expo module). This file is
 * the pure part: it asks for the grace period, runs the pass, and always ends the grace period, at the latest when the
 * system says time is up (then the pass is left as it is: the sync engine writes packs first and the index last, so
 * an interrupted pass is resumed at the next launch and loses nothing). Nothing periodic is ever scheduled.
 */

/** The native side (iOS only; null elsewhere). */
export interface GraceNative {
  /** A grace period's id, or 0 when the system refuses one. */
  begin(name: string): Promise<number>;
  end(id: number): Promise<void>;
  /** `listener` is called when the system ends the grace period early. */
  addListener(event: 'onExpire', listener: (e: { id: number }) => void): { remove(): void };
}

export type GraceOutcome = 'done' | 'expired' | 'no-grace';

/**
 * Runs `work` inside a grace period. Resolves when the work ends or the grace period expires, whichever comes first;
 * the work is not cancelled (if the app comes back in time, it simply goes on).
 */
export async function withGrace(native: GraceNative | null, name: string, work: () => Promise<unknown>): Promise<GraceOutcome> {
  if (!native) {
    await Promise.resolve().then(work).catch(() => {});
    return 'no-grace';
  }
  const earlyExpiries = new Set<number>();
  let id = 0;
  let resolveExpired!: (outcome: GraceOutcome) => void;
  const expired = new Promise<GraceOutcome>((resolve) => {
    resolveExpired = resolve;
  });
  let sub: { remove(): void } | null = null;
  try {
    // Subscribe before begin: the native task may expire before its promise resolves.
    sub = native.addListener('onExpire', (event) => {
      if (id && event.id === id) resolveExpired('expired');
      else if (!id) earlyExpiries.add(event.id);
    });
  } catch {
    await Promise.resolve().then(work).catch(() => {});
    return 'no-grace';
  }
  const removeListener = () => {
    try {
      sub?.remove();
    } catch {
      // Listener cleanup must not prevent releasing a granted native task.
    }
    sub = null;
  };
  try {
    id = await native.begin(name);
  } catch {
    removeListener();
    await Promise.resolve().then(work).catch(() => {});
    return 'no-grace';
  }
  if (!id) {
    removeListener();
    await Promise.resolve().then(work).catch(() => {});
    return 'no-grace';
  }
  if (earlyExpiries.has(id)) resolveExpired('expired');
  earlyExpiries.clear();
  try {
    return await Promise.race([Promise.resolve().then(work).then(
      () => 'done' as const,
      () => 'done' as const,
    ), expired]);
  } finally {
    removeListener();
    try {
      await native.end(id);
    } catch {
      // Releasing native grace is best-effort; do not mask the sync outcome.
    }
  }
}
