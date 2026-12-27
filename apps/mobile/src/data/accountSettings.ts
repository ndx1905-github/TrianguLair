/**
 * Settings that follow my account (spec "Settings that follow the account"): with a storage,
 * what I choose or dismiss on one device applies on all of mine. They live in my document
 * (roots `accountPrefs` and `accountMarks`, packages/data crdt/accountState.ts), sealed to my
 * own devices and never published to friends.
 *
 * - Preferences (`ACCOUNT_SETTING_KEYS`): `getSetting` / `setSetting` (deviceSettings.ts) read and
 *   write them here once my document is open, latest change wins; this device keeps a copy (read
 *   before the document opens, and in a session without one).
 * - Marks (`hasAccountMark` / `addAccountMarks`): sets of things done once for all my devices
 *   (proposals refused, offers handled), stored as short hashes; kept on this device until the
 *   document opens, then moved there.
 *
 * Migration (once per device, silent): the values this device had are written to my document at
 * the time of the migration, so between two devices the one migrated last wins, like any later
 * change; the lists of refused proposals and handled offers become marks (a union: nothing lost).
 * Everything else (keys, device id, storage access, caches, map position, the permission states,
 * the app lock, schedules of this device's own checks) stays on this device: see docs/SPEC.md.
 */
import type { AccountPref } from '@triangulair/data';

/** Preferences and dismissed hints that follow the account. */
export const ACCOUNT_SETTING_KEYS: readonly string[] = [
  // Appearance and language, when chosen in Settings (auto follows each device's system).
  'theme',
  'locale',
  // Settings › Translation.
  'translation.autoRead',
  'translation.background',
  // Places: simple or detailed form; friends' colors on the map.
  'form-detailed',
  'friend-colors',
  // Friends: "Offer a space on my Nextcloud" when inviting, and the offers I made.
  'invite-host',
  'host-offers-made',
  'host-offers-storageless',
  // Photos: upload quality, private by default.
  'photos:quality',
  'photos:privateDefault',
  // Hints and banners dismissed (once for all my devices).
  'hint-add',
  'protect-snoozed',
  'tags:cuisineCleanupDismissed',
  'hosted-photos-noted',
  // What's new « N lieux marqués personnels à vérifier » ignored (osmLink/personal.ts).
  'personal-review-dismissed',
  // Friends: « Me prévenir de ses nouveautés » (notify/friendNotify.ts), per friend and the default.
  'notify-friends',
];
const KEYS = new Set(ACCOUNT_SETTING_KEYS);
/** Values that mean "nothing chosen" (not migrated: the other device's choice is kept). */
const DEFAULTS: Readonly<Record<string, string>> = { theme: 'auto', locale: 'auto' };
/** Lists of this device that become marks: setting → mark prefix. */
const LIST_MARKS: Readonly<Record<string, string>> = { 'translation.refusedProposals': 'p', 'host-offers-handled': 'o' };
const MIGRATED_KEY = 'account-settings-migrated';
const LOCAL_MARKS_KEY = 'account-marks-local';
const MAX_LOCAL_MARKS = 2000;

export const isAccountSetting = (key: string): boolean => KEYS.has(key);

/** The part of the data store this module uses. */
export interface AccountStore {
  accountPrefs(): Readonly<Record<string, AccountPref>>;
  editAccountPrefs(patch: Readonly<Record<string, string | null>>, at?: number): void;
  accountMarks(): Readonly<Record<string, number>>;
  addAccountMarks(keys: readonly string[], at?: number): void;
}

/** This device's raw values (deviceSettings.ts registers them: no import cycle). */
interface LocalIo {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

let local: LocalIo | null = null;
let target: AccountStore | null = null;
let afterWrite: () => void = () => {};
const listeners = new Set<() => void>();

export function registerLocalSettings(io: LocalIo): void {
  local = io;
}

/** Called when a preference changed from another device (theme, language… redraw). */
export function onAccountSettingsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** FNV-1a, two seeds: a short, stable key (collisions only make a mark apply twice). */
export function shortHash(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
    b ^= b >>> 15;
  }
  return a.toString(36) + b.toString(36);
}

const markKey = (prefix: string, id: string) => `${prefix}:${shortHash(id)}`;

function localMarks(): Record<string, number> {
  try {
    const v = JSON.parse(local?.get(LOCAL_MARKS_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === 'number')) : {};
  } catch {
    return {};
  }
}

/** Whether `id` was marked under `prefix` (on any of my devices once the document is open). */
export function hasAccountMark(prefix: string, id: string): boolean {
  const k = markKey(prefix, id);
  if (target && k in target.accountMarks()) return true;
  return k in localMarks();
}

export function addAccountMarks(prefix: string, ids: readonly string[], at = Date.now()): void {
  const keys = ids.map((id) => markKey(prefix, id));
  if (keys.length === 0) return;
  if (target) {
    try {
      target.addAccountMarks(keys, at);
      afterWrite();
      return;
    } catch (e) {
      console.warn('Could not write to my document', e);
    }
  }
  const m = localMarks();
  for (const k of keys) m[k] ??= at;
  const kept = Object.entries(m).sort((x, y) => y[1] - x[1]).slice(0, MAX_LOCAL_MARKS);
  local?.set(LOCAL_MARKS_KEY, JSON.stringify(Object.fromEntries(kept)));
}

/**
 * The account's value of a preference: a string, null (removed), or undefined (not an account
 * setting, no document open, or never set there: this device's value applies).
 */
export function accountGet(key: string): string | null | undefined {
  if (!target || !KEYS.has(key)) return undefined;
  try {
    const p = target.accountPrefs()[key];
    return p ? p.v : undefined;
  } catch {
    return undefined;
  }
}

/** Writes an account preference (null: removed) to my document; nothing for other keys. */
export function accountSet(key: string, value: string | null, at = Date.now()): void {
  if (!target || !KEYS.has(key)) return;
  try {
    target.editAccountPrefs({ [key]: value }, at);
    afterWrite();
  } catch (e) {
    console.warn('Could not write to my document', e);
  }
}

/** The values of this device that the migration writes to my document (pure, tested). */
export function migrationPatch(get: (key: string) => string | null): { prefs: Record<string, string>; marks: string[] } {
  const prefs: Record<string, string> = {};
  for (const k of ACCOUNT_SETTING_KEYS) {
    const v = get(k);
    if (v !== null && v !== '' && v !== DEFAULTS[k]) prefs[k] = v;
  }
  const marks: string[] = [];
  for (const [k, prefix] of Object.entries(LIST_MARKS)) {
    try {
      const v = JSON.parse(get(k) ?? '[]') as unknown;
      if (Array.isArray(v)) for (const id of v) if (typeof id === 'string' && id) marks.push(markKey(prefix, id));
    } catch {
      // unreadable: nothing to carry
    }
  }
  return { prefs, marks };
}

/** Copies the account's values to this device (read before the document opens next time). */
function mirror(): boolean {
  if (!target || !local) return false;
  let changed = false;
  const prefs = target.accountPrefs();
  for (const k of ACCOUNT_SETTING_KEYS) {
    const p = prefs[k];
    if (!p) continue;
    const cur = local.get(k);
    if (p.v === null ? cur !== null : cur !== p.v) {
      if (p.v === null) local.remove(k);
      else local.set(k, p.v);
      changed = true;
    }
  }
  return changed;
}

/**
 * My document is open (DataProvider): account settings are read and written there from now on.
 * Runs the one-time migration of this device's values, and `onWrite` after each write (publish).
 * Returns the unbinding function. `observe` is called with a callback for remote changes.
 */
export function bindAccountStore(store: AccountStore, opts: { onWrite?: () => void; observe?: (fn: () => void) => () => void; now?: number } = {}): () => void {
  target = store;
  afterWrite = opts.onWrite ?? (() => {});
  const now = opts.now ?? Date.now();
  try {
    if (local && local.get(MIGRATED_KEY) !== '1') {
      const { prefs, marks } = migrationPatch((k) => local!.get(k));
      const current = store.accountPrefs();
      // Latest wins: a value chosen since on another device (newer) is kept.
      const patch = Object.fromEntries(Object.entries(prefs).filter(([k]) => !current[k] || current[k]!.at < now));
      if (Object.keys(patch).length) store.editAccountPrefs(patch, now);
      const lm = Object.keys(localMarks());
      if (marks.length || lm.length) store.addAccountMarks([...marks, ...lm], now);
      local.set(MIGRATED_KEY, '1');
      if (Object.keys(patch).length || marks.length || lm.length) afterWrite();
    } else {
      const lm = Object.keys(localMarks());
      if (lm.length) {
        store.addAccountMarks(lm, now);
        afterWrite();
      }
    }
    if (local) local.set(LOCAL_MARKS_KEY, '{}');
    mirror();
  } catch (e) {
    console.warn('Account settings not migrated', e);
  }
  const off = opts.observe?.(() => {
    if (mirror()) for (const l of [...listeners]) l();
  });
  return () => {
    off?.();
    if (target === store) {
      target = null;
      afterWrite = () => {};
    }
  };
}
