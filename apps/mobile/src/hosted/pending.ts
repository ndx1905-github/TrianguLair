/**
 * The guest's pending hosted space and the "joining" flag (src/hosted/HostedStorage.tsx, app/join.tsx).
 * Pure, tested.
 */
import { parseConfig, type HostedConfig, type StorageConfig } from '../storage/config';

let joiningNow = false;

export function setJoining(v: boolean): void {
  joiningNow = v;
}

export function isJoining(): boolean {
  return joiningNow;
}

export function isHosted(c: StorageConfig | null | undefined): c is HostedConfig {
  return !!c && c.kind === 'hosted';
}

/** A hosted guest's kit reminder (hosted/GuestKitBanner.tsx): shown until the kit is saved; the server never keeps a guest's keys. */
export function guestKitReminder(i: { hosted: boolean; kitPending: boolean }): boolean {
  return i.hosted && i.kitPending;
}

export const PENDING_KEY = 'hosted-pending';

/** Parses the pending settings (null when absent or not hosted settings). */
export function parsePending(s: string | null): HostedConfig | null {
  if (!s) return null;
  try {
    const c = parseConfig(JSON.parse(s));
    return c.kind === 'hosted' ? c : null;
  } catch {
    return null;
  }
}
