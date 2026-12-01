/** Start an open only after the previous instance has fully cleaned up. */
export function openAfterDatabaseCleanup<T>(
  waitForCleanup: Promise<void>,
  isCancelled: () => boolean,
  open: () => Promise<T>,
): { promise: Promise<T | null>; hasStarted: () => boolean } {
  let started = false;
  const promise = waitForCleanup.then(() => {
    if (isCancelled()) return null;
    started = true;
    return open();
  });
  return { promise, hasStarted: () => started };
}
