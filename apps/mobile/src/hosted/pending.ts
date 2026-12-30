/**
 * The guest's pending hosted space and the "joining" flag (src/hosted/HostedStorage.tsx, app/join.tsx).
 * Pure, tested.
 */
import { getSetting, setSetting } from '../data/deviceSettings';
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

/**
 * Joined in one step (a pre-accepted link: no kit step then): when, on this device. The kit is
 * asked gently first (Settings, What's new « Enregistrez votre phrase de récupération »), then on
 * the map too once there is something to lose (GUEST_KIT_STRONG_PLACES places of mine) or after
 * GUEST_KIT_STRONG_MS.
 */
export const ONE_STEP_KEY = 'one-step-joined';
export const GUEST_KIT_STRONG_MS = 3 * 24 * 3600_000;
export const GUEST_KIT_STRONG_PLACES = 1;

export function markOneStepJoin(now: number): void {
  setSetting(ONE_STEP_KEY, String(now));
}

export function oneStepSince(): number | null {
  const v = Number(getSetting(ONE_STEP_KEY));
  return Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * How a hosted guest whose kit is not saved is reminded: `none` (saved, or not a guest), `gentle`
 * (Settings and What's new only), `strong` (also a banner on the map that cannot be dismissed).
 * A guest who saw the kit step and chose « Later » gets `strong` at once (as before); one who
 * joined in one step, `gentle` until there is something to lose or a few days passed.
 */
export function guestKitLevel(i: { hosted: boolean; kitPending: boolean; oneStepSince: number | null; myPlaces: number; now: number }): 'none' | 'gentle' | 'strong' {
  if (!guestKitReminder(i)) return 'none';
  if (i.oneStepSince === null) return 'strong';
  return i.myPlaces >= GUEST_KIT_STRONG_PLACES || i.now - i.oneStepSince >= GUEST_KIT_STRONG_MS ? 'strong' : 'gentle';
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
