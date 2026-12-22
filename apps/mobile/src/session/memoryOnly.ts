/**
 * Public or shared computer: a memory-only session (docs/SPEC.md threat model, "Keys kept in
 * Nextcloud"). Chosen before anything is opened, at the question "Is this a public or shared
 * computer?" (src/ncKeys/NcKeysGate.tsx, or a passkey unlock through `askPublicComputer`).
 *
 * In this mode nothing of mine is written to the browser: the secret store is a map in memory
 * (identity/secretStore.web.ts), the local database is not saved to IndexedDB
 * (data/webPersistence.ts), the per-device settings stay in memory (data/deviceSettings.ts), the
 * translation cache too, and the service worker is not registered (pwa/pwa.web.ts). The storage
 * is the Nextcloud folder with the browser's session: no credentials kept. Edits sync straight to
 * the storage. The session ends after `AUTO_LOCK_MS` without activity, when the tab closes, or with
 * "Log out" (session/PublicSession.tsx): memory is dropped by leaving the page.
 *
 * The only mark kept is `sessionStorage` "triangulair:public-session" (this tab only, gone with
 * it), so that a reload of the same tab stays memory-only instead of asking again. Pure parts are
 * unit-tested (session.test.ts).
 */
const MARK = 'triangulair:public-session';
/** Default inactivity delay before a public session ends (the user's rule: 10 minutes). */
export const AUTO_LOCK_MS = 10 * 60_000;

function tabMark(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(MARK) === '1';
  } catch {
    return false;
  }
}

/** Web test builds in fixture mode: `?publicComputer=1` starts memory-only (end-to-end tests). */
function fixtureParam(): boolean {
  try {
    if (process.env.EXPO_PUBLIC_OSM_FIXTURES !== '1') return false;
    return new URLSearchParams(globalThis.location?.search ?? '').get('publicComputer') === '1';
  } catch {
    return false;
  }
}

let memoryOnly = typeof window !== 'undefined' && (tabMark() || fixtureParam());
if (memoryOnly) {
  try {
    globalThis.sessionStorage?.setItem(MARK, '1');
  } catch {
    // no sessionStorage
  }
}
const listeners = new Set<() => void>();

export function isMemoryOnly(): boolean {
  return memoryOnly;
}

/** Turns the memory-only mode on for this tab (before the identity and the data are opened). */
export function startMemoryOnly(): void {
  memoryOnly = true;
  try {
    globalThis.sessionStorage?.setItem(MARK, '1');
  } catch {
    // no sessionStorage: a reload asks again
  }
  for (const l of listeners) l();
}

let reloading = false;

/**
 * Turns this tab memory-only and reloads it (a screen whose stores were opened before the answer:
 * the passkey sign-in). The session is not ended by this page's own unload.
 */
export function reloadIntoMemoryOnly(): void {
  reloading = true;
  startMemoryOnly();
  globalThis.location?.reload();
}

/** This page is being reloaded into a memory-only session (its unload ends nothing). */
export function isReloadingIntoMemoryOnly(): boolean {
  return reloading;
}

/** Forgets the tab's mark (the session ends). */
export function endMemoryOnlyMark(): void {
  if (reloading) return;
  try {
    globalThis.sessionStorage?.removeItem(MARK);
  } catch {
    // nothing kept
  }
}

export function subscribeMemoryOnly(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Fixture builds: `&lockAfter=<ms>` shortens the inactivity delay (end-to-end tests). */
export function autoLockDelay(): number {
  try {
    if (process.env.EXPO_PUBLIC_OSM_FIXTURES === '1') {
      const v = Number(new URLSearchParams(globalThis.location?.search ?? '').get('lockAfter'));
      if (Number.isFinite(v) && v >= 1000) return v;
    }
  } catch {
    // default
  }
  return AUTO_LOCK_MS;
}

/**
 * Inactivity lock: `touch()` on every interaction, `check()` from a timer (and when the tab comes
 * back). Locks once, when `timeoutMs` passed since the last interaction.
 */
export function createAutoLock(o: { timeoutMs: number; now?: () => number; onLock: () => void }) {
  const now = o.now ?? Date.now;
  let last = now();
  let locked = false;
  return {
    touch() {
      if (!locked) last = now();
    },
    check(): boolean {
      if (!locked && now() - last >= o.timeoutMs) {
        locked = true;
        o.onLock();
      }
      return locked;
    },
    get locked() {
      return locked;
    },
    remaining(): number {
      return Math.max(0, o.timeoutMs - (now() - last));
    },
  };
}
