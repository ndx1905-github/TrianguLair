import {
  currentBrowserWriterGeneration,
  isBrowserWriterLeaseRequired,
  type BrowserWriteFenceState,
  type BrowserWriterGeneration,
} from './browserWriterDrain';

export interface BrowserWriterPermit {
  readonly token: symbol;
}
const permits = new WeakMap<BrowserWriterPermit, { state: BrowserWriteFenceState; active: boolean }>();

function stateFor(generation?: BrowserWriterGeneration | null): BrowserWriteFenceState {
  const owner = generation === undefined ? currentBrowserWriterGeneration() : generation;
  if (owner) return owner.writeFence;
  if (isBrowserWriterLeaseRequired()) throw new Error('Browser writer has no active origin lease');
  // Native has no origin lease, but still uses scoped cleanup waits.
  return nativeState;
}

const nativeState: BrowserWriteFenceState = {
  closing: false,
  closed: false,
  activeOperations: 0,
  activeWrites: 0,
  temporaryOwners: new Set(),
  idleWaiters: new Set(),
};

function paused(state: BrowserWriteFenceState): boolean {
  return state.closing || state.closed || state.temporaryOwners.size > 0;
}

/** Covers async identity operations for their full lifetime. */
export function trackBrowserWriterOperation<T>(
  operation: () => T,
  opts: { permit?: BrowserWriterPermit; generation?: BrowserWriterGeneration | null } = {},
): T {
  const state = stateFor(opts.generation);
  const permit = opts.permit ? permits.get(opts.permit) : undefined;
  const authorizedWrite = permit?.active && permit.state === state && !state.closed;
  if (paused(state) && !authorizedWrite) {
    throw new Error('Browser writes are paused while a lifecycle transition is prepared');
  }

  state.activeOperations++;
  let result: T;
  try {
    result = operation();
  } catch (error) {
    finished(state);
    throw error;
  }
  if (result && typeof (result as { then?: unknown }).then === 'function') {
    return Promise.resolve(result).finally(() => finished(state)) as T;
  }
  finished(state);
  return result;
}

function finished(state: BrowserWriteFenceState): void {
  state.activeOperations--;
  if (state.activeOperations === 0) {
    for (const resolve of state.idleWaiters) resolve();
    state.idleWaiters.clear();
  }
}

/** Grants a capability to exactly one admitted multi-step identity operation. */
export function withBrowserWriterPermit<T>(
  operation: (permit: BrowserWriterPermit) => T,
  generation?: BrowserWriterGeneration | null,
): T {
  const state = stateFor(generation);
  if (paused(state)) throw new Error('Browser writes are paused while a lifecycle transition is prepared');
  const permit: BrowserWriterPermit = Object.freeze({ token: Symbol('identity-write-permit') });
  permits.set(permit, { state, active: true });
  state.activeOperations++;
  let result: T;
  try {
    result = operation(permit);
  } catch (error) {
    permits.get(permit)!.active = false;
    finished(state);
    throw error;
  }
  if (result && typeof (result as { then?: unknown }).then === 'function') {
    return Promise.resolve(result).finally(() => {
      permits.get(permit)!.active = false;
      finished(state);
    }) as T;
  }
  permits.get(permit)!.active = false;
  finished(state);
  return result;
}

export function assertBrowserWritesAllowed(generation?: BrowserWriterGeneration | null): void {
  const state = stateFor(generation);
  if (paused(state)) throw new Error('Browser writes are paused while a lifecycle transition is prepared');
}

function waitUntilIdle(state: BrowserWriteFenceState): Promise<void> {
  if (state.activeOperations === 0) return Promise.resolve();
  return new Promise<void>((resolve) => state.idleWaiters.add(resolve));
}

/** Temporary update fence. Each caller owns an independent token; release never undoes close. */
export async function fenceBrowserWrites(): Promise<() => void> {
  const state = stateFor();
  if (state.closing || state.closed) throw new Error('Browser writer generation is closing');
  const owner = Symbol('update-write-fence');
  state.temporaryOwners.add(owner);
  try {
    await waitUntilIdle(state);
  } catch (error) {
    state.temporaryOwners.delete(owner);
    throw error;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    state.temporaryOwners.delete(owner);
  };
}

/** Permanent lifecycle drain for the owning lease only. It cannot be reopened by a temp release. */
export async function closeBrowserWriterOperations(): Promise<void> {
  const state = stateFor();
  state.closing = true;
  await waitUntilIdle(state);
  state.closed = true;
}
