/** Native per-device values, in expo-sqlite's key-value store (memory fallback, see deviceSettings.ts). */
import Storage from 'expo-sqlite/kv-store';

import { accountGet, accountSet, registerLocalSettings } from './accountSettings';

const memory = new Map<string, string>();

function localGet(key: string): string | null {
  // This session's writes first (they may have failed to reach the storage).
  const mem = memory.get(key);
  if (mem !== undefined) return mem;
  try {
    return Storage.getItemSync(key) ?? null;
  } catch {
    return null;
  }
}

function localSet(key: string, value: string): void {
  memory.set(key, value);
  try {
    Storage.setItemSync(key, value);
  } catch {
    // Ignored: worst case, the value is forgotten at the next launch.
  }
}

function localRemove(key: string): void {
  memory.delete(key);
  try {
    Storage.removeItemSync(key);
  } catch {
    // ignored
  }
}

registerLocalSettings({ get: localGet, set: localSet, remove: localRemove });

/** A value: the account's for settings that follow it (accountSettings.ts), else this device's. */
export function getSetting(key: string): string | null {
  const a = accountGet(key);
  return a !== undefined ? a : localGet(key);
}

export function setSetting(key: string, value: string): void {
  localSet(key, value);
  accountSet(key, value);
}

/** Deletes one value (a setting that is gone, or back to its default). */
export function removeSetting(key: string): void {
  localRemove(key);
  accountSet(key, null);
}

/** Remote wipe: every per-device value (profile, filters, choices). */
export function clearSettings(): void {
  memory.clear();
  try {
    Storage.clearSync();
  } catch {
    // ignored
  }
}
