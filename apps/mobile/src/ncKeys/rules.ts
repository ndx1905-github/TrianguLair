/**
 * "Keys kept in Nextcloud": who may use it, what is on by default, and what the app does on its
 * own. Pure, unit-tested (the rules matrix in ncKeys.test.ts).
 *
 * 1. A Nextcloud administrator (IGroupManager::isAdmin on the server): on by default. The first time
 *    the app runs with my identity, it deposits the wrapped key copy, and explains once that the
 *    server keeps my keys (with a switch to turn it off, which deletes the server copy).
 * 2. Another Nextcloud user: off by default. The explanation says the administrator could recover
 *    my keys; only an explicit "turn on" deposits the copy.
 * 3. A hosted guest (no Nextcloud account, src/hosted) or nobody logged in: never. A guest's keys
 *    stay on the guest's device; the recovery kit is asked for at setup (app/welcome/guest-kit.tsx).
 *    A guest who opens the app in a browser where someone is logged in to Nextcloud is still a
 *    guest: hosted storage (or an invitation being accepted) rules the account out.
 * 4. A browser without my identity, logged in to Nextcloud, with a copy there: the app opens with it
 *    after asking whether this is a public or shared computer (memory-only session, src/session).
 */
import { NC_KEYS_FORMAT } from './blob';

export type KeysRole = 'admin' | 'user' | 'guest' | 'anonymous';

/** What the server says (`GET api/v1/keys`, KeysController::status). */
export interface KeysStatus {
  admin: boolean;
  /** The user's own choice; null: never chosen (the default applies). */
  mode: boolean | null;
  enabled: boolean;
  noticeSeen: boolean;
  stored: boolean;
  owner: string | null;
  format: number | null;
  rotation: number | null;
  updatedAt: number | null;
}

export function keysRole(i: { loggedIn: boolean; admin: boolean; hostedGuest: boolean }): KeysRole {
  if (i.hostedGuest) return 'guest';
  if (!i.loggedIn) return 'anonymous';
  return i.admin ? 'admin' : 'user';
}

/** Only Nextcloud accounts can keep a copy; guests and anonymous visitors never. */
export const canUseKeys = (role: KeysRole): boolean => role === 'admin' || role === 'user';

/** On by default for administrators only. */
export const keysOnByDefault = (role: KeysRole): boolean => role === 'admin';

/** On for this account: its choice, else the default. Never for a guest. */
export function keysEnabled(role: KeysRole, mode: boolean | null): boolean {
  if (!canUseKeys(role)) return false;
  return mode ?? keysOnByDefault(role);
}

/** The explanation to show once: an administrator's "your keys are kept" (on), a user's offer (off). */
export function keysNotice(role: KeysRole, s: KeysStatus | null): 'admin-on' | 'user-offer' | null {
  if (!s || s.noticeSeen || !canUseKeys(role)) return null;
  if (role === 'admin') return s.enabled ? 'admin-on' : null;
  return s.mode === null ? 'user-offer' : null;
}

export type DepositAction =
  /** Nothing to do. */
  | 'none'
  /** Nothing stored (or the copy of my identity before a move): deposit mine. */
  | 'deposit'
  /** Mine is stored, from an older key rotation or blob format: deposit it again. */
  | 'refresh'
  /** Something should be deposited, but this device has no master key at hand (12 words needed). */
  | 'need-master'
  /** Another identity's copy is stored: never replaced without asking (Settings offers it). */
  | 'conflict';

export function depositAction(i: {
  role: KeysRole;
  status: KeysStatus | null;
  me: { owner: string; rotation: number; movedFrom?: string | null };
  /** This device can open my master key without asking (primary device, or the phrase still pending). */
  hasMaster: boolean;
}): DepositAction {
  const s = i.status;
  if (!s || !keysEnabled(i.role, s.mode) || !s.enabled) return 'none';
  if (!s.stored || (i.me.movedFrom && s.owner === i.me.movedFrom)) return i.hasMaster ? 'deposit' : 'need-master';
  if (s.owner !== i.me.owner) return 'conflict';
  const older = (s.rotation ?? 0) < i.me.rotation || (s.format ?? 0) < NC_KEYS_FORMAT;
  // An older copy still opens my identity (the 12 words do not change with a rotation): refreshed
  // when the master key is at hand, else left as it is.
  return older && i.hasMaster ? 'refresh' : 'none';
}

/** A browser without an identity: open it with the copy kept in Nextcloud? */
export function unlockAction(i: { role: KeysRole; status: KeysStatus | null; hasLocalIdentity: boolean }): 'unlock' | 'none' {
  if (!canUseKeys(i.role) || i.hasLocalIdentity || !i.status) return 'none';
  return i.status.enabled && i.status.stored ? 'unlock' : 'none';
}
