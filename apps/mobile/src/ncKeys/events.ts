/**
 * "My keys changed on this device" (a new sharing key, an identity move): the Nextcloud key copy
 * is refreshed when it is on (NcKeysAgent). A plain listener set, no React.
 */
const listeners = new Set<() => void>();

export function keysChanged(): void {
  for (const l of listeners) l();
}

export function onKeysChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
