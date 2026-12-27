/**
 * « Me prévenir de ses nouveautés » (spec "Notifications from friends"; @triangulair/sync
 * notify-drops.ts). Pure rules, unit-tested (friendNotify.test.ts); the controller
 * (sync/controller.ts) applies them at each sync pass.
 *
 * - My choice, per friend, follows my account (`notify-friends`: `{ default, on }`, default off);
 *   the global default (Settings › What's new) applies to the friends I did not choose for.
 * - Offered only for a friend I share with (they read the pack that carries my drop), and only when
 *   my storage is a Nextcloud (an upload-only link; S3, plain WebDAV, SFTP and hosted spaces cannot
 *   notify me).
 * - On: one drop per friend, `inbox/<random id>/`, labelled `triangulair-ping` (no name), kept in my
 *   document (`notify-friends.drops`) so that all my devices publish the same one. Off (or the
 *   friend removed, or I stop sharing with them): its link is deleted and it is no longer published.
 * - Their app pings it after publishing a change I can see, at most once every 3 hours; my
 *   Nextcloud notifies me (« Du nouveau chez un ami », at most once per drop every 3 hours); my app
 *   deletes the pings when it syncs.
 */
import type { NotifyDropEntry } from '@triangulair/sync';

import type { StorageConfig } from '../storage/config';
import { notNextcloudReason } from '../storage/nextcloudDetect';

/** My account setting. */
export const NOTIFY_FRIENDS_SETTING = 'notify-friends';

export interface NotifyChoices {
  /** For the friends I did not choose for (Settings › What's new). */
  default: boolean;
  /** My choice per friend (their identity). */
  on: Record<string, boolean>;
}

export function parseChoices(json: string | null | undefined): NotifyChoices {
  const out: NotifyChoices = { default: false, on: {} };
  if (!json) return out;
  try {
    const v = JSON.parse(json) as { default?: unknown; on?: unknown };
    if (v && typeof v === 'object') {
      out.default = v.default === true;
      if (v.on && typeof v.on === 'object' && !Array.isArray(v.on)) for (const [k, b] of Object.entries(v.on as Record<string, unknown>)) if (typeof b === 'boolean') out.on[k] = b;
    }
  } catch {
    // Unreadable: the defaults (off).
  }
  return out;
}

export const choicesJson = (c: NotifyChoices): string => JSON.stringify({ default: c.default, on: c.on });

/** Why the switch cannot be used for this friend (null: it can). */
export type NotifyBlock = 'notShared' | 'needsNextcloud';

/** Whether my storage can take friends' pings: a Nextcloud (with the TrianguLair app, which notifies). */
export function storageTakesPings(c: StorageConfig | null): boolean {
  return !!c && c.kind === 'webdav' && !notNextcloudReason(c);
}

export function notifyBlock(c: StorageConfig | null, friend: { share: unknown; removed?: boolean }): NotifyBlock | null {
  if (friend.removed || friend.share === false) return 'notShared';
  return storageTakesPings(c) ? null : 'needsNextcloud';
}

/** The switch's state for one friend: my choice, else the default. */
export const wanted = (choices: NotifyChoices, owner: string): boolean => choices.on[owner] ?? choices.default;

/**
 * What to do with my drops (pure): the friends who want one and have none get one; a drop whose
 * friend no longer wants it (switch off, not shared with any more, removed contact, storage that
 * cannot take pings) goes.
 */
export function planDrops(input: {
  choices: NotifyChoices;
  contacts: readonly { owner: string; share: unknown; removed?: boolean }[];
  drops: Readonly<Record<string, NotifyDropEntry>>;
  storageOk: boolean;
}): { create: string[]; remove: string[] } {
  const want = new Set(input.storageOk ? input.contacts.filter((c) => !c.removed && c.share !== false && wanted(input.choices, c.owner)).map((c) => c.owner) : []);
  return {
    create: [...want].filter((o) => !input.drops[o]).sort(),
    remove: Object.keys(input.drops).filter((o) => !want.has(o)).sort(),
  };
}
