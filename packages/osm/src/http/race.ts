/**
 * Races several ways of getting the same answer (e.g. one Overpass query on two endpoints at
 * once): the first success wins and the others are aborted. A failure only counts when every
 * attempt failed; the overall timeout and the caller's signal abort them all.
 */
import { AbortError, TimeoutError, isAbortError } from '../errors.ts';

export interface RaceOptions {
  signal?: AbortSignal;
  /** Overall limit, ms: every attempt is aborted then and the race rejects with a TimeoutError. */
  timeoutMs?: number;
  /** Named in the TimeoutError. */
  label?: string;
}

/**
 * Starts every task at once with a signal of its own. Resolves with the first one to succeed
 * (the others are aborted); rejects with the first real error when all of them failed, with a
 * TimeoutError after `timeoutMs`, or with an AbortError when `signal` fires.
 */
export function raceFirst<T>(tasks: readonly ((signal: AbortSignal) => Promise<T>)[], opts: RaceOptions = {}): Promise<T> {
  if (tasks.length === 0) return Promise.reject(new Error('raceFirst: no task'));
  if (opts.signal?.aborted) return Promise.reject(new AbortError());
  return new Promise<T>((resolve, reject) => {
    const controllers = tasks.map(() => new AbortController());
    let settled = false;
    let failed = 0;
    let firstError: unknown;
    /** Ends the race: every attempt but the winner's (if any) is aborted. */
    const finish = (fn: () => void, winner = -1) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      controllers.forEach((c, i) => i !== winner && c.abort());
      fn();
    };
    const onAbort = () => finish(() => reject(new AbortError()));
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const timer =
      opts.timeoutMs !== undefined && opts.timeoutMs > 0
        ? setTimeout(() => finish(() => reject(new TimeoutError(opts.label ?? 'race', opts.timeoutMs!))), opts.timeoutMs)
        : null;
    tasks.forEach((task, i) => {
      let p: Promise<T>;
      try {
        p = task(controllers[i]!.signal);
      } catch (e) {
        p = Promise.reject(e);
      }
      p.then(
        (v) => finish(() => resolve(v), i),
        (e: unknown) => {
          if (settled) return;
          // An attempt aborted by us is not a failure; one aborted on its own (its timeout) is.
          if (firstError === undefined || (isAbortError(firstError) && !isAbortError(e))) firstError = e;
          failed++;
          if (failed === tasks.length) finish(() => reject(firstError));
        },
      );
    });
  });
}
