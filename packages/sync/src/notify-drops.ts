// SPDX-License-Identifier: MPL-2.0
/**
 * « Me prévenir de ses nouveautés » (spec "Notifications from friends"): I ask a friend I share
 * with to ping me when they publish something I can see. My app makes one drop per friend on my
 * own Nextcloud (an upload-only link of `inbox/<random id>/`, labelled `triangulair-ping`, no name)
 * and publishes it in a small lists pack sealed to that friend only (and to my own key, like every
 * pack):
 *
 *   {"type":"FeatureCollection","triangulair":{"kind":"lists","version":1,"minor":3,"lists":[],
 *     "notify_drop":{"kind":"webdav","url":"https://cloud.example/public.php/dav/files/<token>/"}},
 *    "features":[]}
 *
 * Their app, after a publication that changed what I can see, uploads one small random file there
 * (at most once every PING_INTERVAL_MS per recipient); my Nextcloud notifies me (« Du nouveau chez
 * un ami », coalesced per drop) and my app, when opened, shows What's new and deletes the pings.
 * The ping says nothing: neither who sent it nor what changed. Backward compatible: a reader of
 * lists minor 2 or less reads the pack leniently and ignores the member (it never pings).
 */
import { packHash, type SharingCert } from '@triangulair/crypto';
import { audienceOf } from './audience.ts';
import type { Contact } from './contacts.ts';
import type { DesiredListPack } from './list-packs.ts';
import { LISTS_VERSION } from './lists.ts';
import { utf8 } from './payload.ts';
import { checkDrop, type DropTarget } from './personal-links.ts';

/** The lists minor that carries `notify_drop`. */
export const NOTIFY_MINOR = 3;
/** At most one ping per recipient in this time (the recipient's Nextcloud also coalesces per drop). */
export const PING_INTERVAL_MS = 3 * 3600 * 1000;
/** My account preference (packages/data accountPrefs) with my drops, by friend: JSON `{ [owner]: NotifyDropEntry }`. */
export const NOTIFY_DROPS_PREF = 'notify-friends.drops';
/** The Nextcloud share label of a ping drop (the server notifies « Du nouveau chez un ami », not « à modérer »). */
export const PING_DROP_LABEL = 'triangulair-ping';

/** One of my ping drops: its inbox id (random) and the drop (with the share id, never published). */
export interface NotifyDropEntry {
  id: string;
  drop: DropTarget & { share?: string };
}

/** A ping drop as read from untrusted data: a Nextcloud drop only (an S3 one notifies nobody), else null. */
export function readNotifyMember(v: unknown): Extract<DropTarget, { kind: 'webdav' }> | null {
  try {
    const d = checkDrop(v);
    return d.kind === 'webdav' ? d : null;
  } catch {
    return null;
  }
}

/** The body of the pack carrying my drop for one friend: the drop's address (and password), nothing else. */
export function notifyBody(drop: DropTarget): Uint8Array {
  const d = readNotifyMember(drop);
  if (!d) throw new TypeError('not a Nextcloud drop');
  const meta = { kind: 'lists', version: LISTS_VERSION, minor: NOTIFY_MINOR, lists: [], notify_drop: { kind: 'webdav', url: d.url, ...(d.password && { password: d.password }) } };
  return utf8(JSON.stringify({ type: 'FeatureCollection', triangulair: meta, features: [] }));
}

/** My drops by friend, from the account preference's JSON (bad entries skipped). */
export function parseNotifyDrops(json: string | null | undefined): Record<string, NotifyDropEntry> {
  if (!json) return {};
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return {};
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, NotifyDropEntry> = {};
  for (const [owner, e] of Object.entries(v as Record<string, unknown>)) {
    const x = e as { id?: unknown; drop?: { share?: unknown } } | null;
    if (!x || typeof x.id !== 'string' || !/^[A-Za-z0-9_-]{8,32}$/.test(x.id)) continue;
    const d = readNotifyMember(x.drop);
    if (!d) continue;
    const share = x.drop?.share;
    out[owner] = { id: x.id, drop: { ...d, ...(typeof share === 'string' && share.length <= 64 && { share }) } };
  }
  return out;
}

/**
 * The packs my next publication should hold: one per friend I share with and have a drop for,
 * sealed to that friend and to me only. A friend I no longer share with gets none (they would read
 * no place of mine anyway).
 */
export function desiredNotifyPacks(input: { myCert: SharingCert; contacts: readonly Contact[]; drops: Readonly<Record<string, NotifyDropEntry>> }): DesiredListPack[] {
  const out: DesiredListPack[] = [];
  for (const c of input.contacts) {
    const e = input.drops[c.owner];
    if (!e || c.policy.removed || c.policy.share === false) continue;
    const body = notifyBody(e.drop);
    out.push({ audience: audienceOf([input.myCert.key, c.sharingCert.key]), body, h: packHash(body), role: 'notify', lists: [] });
  }
  return out;
}

/**
 * Whether to ping a recipient now (pure): what they can see changed since the last ping (`digest`,
 * `PingState.digest`), and the last ping is at least PING_INTERVAL_MS old. A first digest (none
 * recorded) is the baseline, never a ping: following someone is not news for them.
 */
export interface PingState {
  digest: string;
  /** Last ping sent (ms; 0: never). */
  at: number;
  /** A change waits for the interval to pass. */
  pending?: true;
}

export function pingDecision(prev: PingState | undefined, digest: string, now: number): { ping: boolean; next: PingState } {
  if (!prev) return { ping: false, next: { digest, at: 0 } };
  const changed = prev.digest !== digest || prev.pending === true;
  if (!changed) return { ping: false, next: prev };
  if (prev.at > 0 && now - prev.at < PING_INTERVAL_MS) return { ping: false, next: { digest, at: prev.at, pending: true } };
  return { ping: true, next: { digest, at: now } };
}
