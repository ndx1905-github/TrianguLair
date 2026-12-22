/**
 * Small per-device settings of T-206 / T-207 (plain device settings, nothing secret): this
 * device's name, the identities this database moved away from (theft of the primary device), and
 * the "lock if no sync for N days" option.
 */
import { Platform } from 'react-native';

import { getSetting, setSetting } from '../data/deviceSettings';
import { nextClockMark, parseClockMark, parseStaleSync, type ClockMark, type StaleSyncSettings } from '../identity/lock';
import { activeI18n } from '../i18n';

export const DEVICE_NAME_KEY = 'device-name';
export const MOVED_FROM_KEY = 'identity-moved-from';
export const STALE_SYNC_KEY = 'stale-sync';
export const CLOCK_MARK_KEY = 'clock-mark';

/**
 * A first guess for this device's name (the user can rename it in Settings › Devices): the phone,
 * or the browser and the system ("Safari (Mac)", "Firefox (Windows)"), in no language, so that the
 * approver recognises it ("Add “Safari (Mac)”?") whatever the languages of both devices.
 */
export function defaultDeviceName(ua: string | undefined = typeof navigator !== 'undefined' ? navigator.userAgent : undefined): string {
  if (Platform.OS === 'ios') return (Platform as { isPad?: boolean }).isPad ? 'iPad' : 'iPhone';
  if (Platform.OS === 'android') return 'Android';
  return browserName(ua ?? '');
}

/** "<browser> (<system>)" from a user agent; "Web" parts when unknown. */
export function browserName(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /OPR\//.test(ua) ? 'Opera' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Web';
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  if (browser !== 'Web') return system ? `${browser} (${system})` : browser;
  // Unknown browser: a plain name in the app's language.
  const { t } = activeI18n();
  return /Mobi/i.test(ua) ? t('device.default.phoneWeb') : t('device.default.web');
}

export function deviceName(): string {
  return getSetting(DEVICE_NAME_KEY) || defaultDeviceName();
}

export function setDeviceName(name: string): void {
  setSetting(DEVICE_NAME_KEY, name);
}

/** Owner ids this device's database belonged to before an identity change (oldest first). */
export function movedFrom(): string[] {
  try {
    const v = JSON.parse(getSetting(MOVED_FROM_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.startsWith('ed25519:')) : [];
  } catch {
    return [];
  }
}

export function staleSync(): StaleSyncSettings | null {
  return parseStaleSync(getSetting(STALE_SYNC_KEY));
}

export function setStaleSync(s: StaleSyncSettings | null): void {
  setSetting(STALE_SYNC_KEY, s ? JSON.stringify(s) : '');
}

/** The latest time this device saw, moved forward now (and reset by a new successful sync): see lock.ts. */
export function touchClockMark(lastSuccess: number | null, now = Date.now()): ClockMark {
  const next = nextClockMark(parseClockMark(getSetting(CLOCK_MARK_KEY)), lastSuccess, now);
  setSetting(CLOCK_MARK_KEY, JSON.stringify(next));
  return next;
}
