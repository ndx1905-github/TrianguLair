/**
 * Small per-device values (document actor, demo seed flag, filter bar state,
 * closed-place answers). Web: localStorage, guarded (it can throw, be full or
 * be missing); when it fails, values live in memory for this session, so a
 * read after a write always sees the write. In a memory-only session (public or shared computer,
 * src/session/memoryOnly.ts) localStorage is neither read nor written. Native: expo-sqlite's synchronous
 * key-value store (see deviceSettings.native.ts), same fallback.
 */
import { isMemoryOnly } from '../session/memoryOnly';

const memory = new Map<string, string>();

function local(): Storage | undefined {
  return isMemoryOnly() ? undefined : globalThis.localStorage;
}

export function getSetting(key: string): string | null {
  // This session's writes first (they may have failed to reach the storage).
  const mem = memory.get(key);
  if (mem !== undefined) return mem;
  try {
    return local()?.getItem(`triangulair:${key}`) ?? null;
  } catch {
    return null;
  }
}

export function setSetting(key: string, value: string): void {
  memory.set(key, value);
  try {
    local()?.setItem(`triangulair:${key}`, value);
  } catch {
    // Storage blocked or full: the value lives for this session only.
  }
}

/** Deletes one value (a setting that is gone). */
export function removeSetting(key: string): void {
  memory.delete(key);
  try {
    local()?.removeItem(`triangulair:${key}`);
  } catch {
    // blocked storage: nothing was kept there
  }
}

/** Remote wipe: every per-device value (profile, filters, choices). */
export function clearSettings(): void {
  memory.clear();
  try {
    const ls = local();
    if (!ls) return;
    const keys: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k?.startsWith('triangulair:')) keys.push(k);
    }
    for (const k of keys) ls.removeItem(k);
  } catch {
    // blocked storage: nothing was kept there
  }
}
