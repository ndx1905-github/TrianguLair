// SPDX-License-Identifier: MPL-2.0
/**
 * Contacts and what each one can see, kept in the recovery vault so that all
 * my devices agree (spec "Recovery kit": friends' keys, last index seen,
 * groups and settings live in the vault).
 *
 * - The crypto records (`contacts`: sharing certificate, anchor, verified)
 *   are merged by `mergeVaults`.
 * - The two switches of each contact ("I see their places", "they see my
 *   places", spec "Asymmetric relationships") and the optional restriction
 *   to some lists live in the vault's free-form `app` part, under
 *   `triangulair_sync`, one entry per contact stamped with the time of the
 *   change and merged per contact (latest wins). `mergeVaults` keeps `app`
 *   from one side only, so `mergeBooks` merges this part itself. A removed
 *   contact keeps a `removed` entry so that a merge never brings it back.
 */
import { checkTranslateShare, type TranslateShare } from './translate-share.ts';
import {
  canonicalize,
  verifySharingCert,
  contactRecord,
  emptyVault,
  INVITATION_ANSWER_GRACE_MS,
  invitationFromRecord,
  invitationRecord,
  invitationStatus,
  mergeVaults,
  type IndexAnchor,
  type OwnerInvitation,
  type SharingCert,
  type SignedIndex,
  type VaultRecords,
  type DeviceCert,
} from '@triangulair/crypto';
import {
  MAX_SKEW_MS,
  devicesOf,
  dropSigners,
  forgetDevices,
  mergeDeviceParts,
  putDeviceCert,
  putDeviceInfo,
  resetValues,
  setValue,
  valueOf,
  type DeviceEntry,
  type EntrySigner,
  type TrustContext,
} from './devices.ts';
import { MAX_LINK_NAME, MAX_PERSONAL_LINKS, checkDrop, type DropTarget } from './personal-links.ts';
import { checkInviteHost, type InviteHost } from './invite-inbox.ts';

/** What a contact may read: everything I share with friends, nothing, or only the places of some of my lists. */
export type SharePolicy = boolean | { lists: string[] };

export interface ContactPolicy {
  /** "They see my places" (and what). */
  share: SharePolicy;
  /** "I see their places". */
  follow: boolean;
  removed?: boolean;
  /**
   * Lists whose definition (name, description, membership) this contact also receives, besides
   * those of a `share: { lists }` restriction (which always come with it): the "pick who" of a
   * list's share sheet, for a contact who sees everything I share with friends. Only used while
   * `share` is true (review M-01): a restricted contact sees exactly the lists of the restriction,
   * and `setPolicy` drops the picks whenever `share` changes, so a stale pick never comes back.
   */
  lists?: string[];
  /** Time of the last change (ms), for the merge. */
  at: number;
}

/**
 * The lists a contact sees the definition of: those of a "some lists" restriction, or, for a
 * contact who sees everything, the ones picked in a list's share sheet (never both: M-01).
 */
export function listsSeenBy(p: ContactPolicy): string[] {
  if (p.removed || p.share === false) return [];
  return [...new Set(p.share === true ? (p.lists ?? []) : p.share.lists)].sort();
}

const sameShare = (a: SharePolicy, b: SharePolicy): boolean =>
  typeof a === 'boolean' || typeof b === 'boolean' ? a === b : canonicalize([...new Set(a.lists)].sort() as never) === canonicalize([...new Set(b.lists)].sort() as never);

/**
 * A list followed by its link (spec "Following a list without following the person"), kept in the
 * vault so that all my devices follow it: the link fragment (it holds the list key of a link-only
 * list) and the time of the change. An unfollowed list keeps only `{ at, removed: true }` (never
 * its link, so the vault does not keep the list's key: review L-02) so that a merge never brings
 * it back, for FOLLOWED_REMOVED_KEEP_MS; then the entry is dropped.
 */
export interface FollowedListEntry {
  link?: string;
  at: number;
  removed?: boolean;
}

/** At most this many lists followed by link (review L-02, L-07). */
export const MAX_FOLLOWED_LISTS = 200;
/** An unfollowed list's entry stays this long (like the tombstones), then it is dropped. */
export const FOLLOWED_REMOVED_KEEP_MS = 180 * 24 * 3600 * 1000;

export class TooManyFollowedListsError extends Error {
  constructor() {
    super(`you already follow ${MAX_FOLLOWED_LISTS} lists`);
    this.name = 'TooManyFollowedListsError';
  }
}

/** The stored form of an entry: a removed one never keeps its link. */
function cleanEntry(e: FollowedListEntry): FollowedListEntry {
  return e.removed ? { at: e.at, removed: true } : e;
}

/**
 * A well-formed entry dated no later than `maxAt`, or undefined. The followed lists and the publish
 * preferences are not signed (any device of mine writes them), so, as for the signed values of
 * devices.ts (devices review F-01), an entry stamped far in the future (a stolen device's
 * `at = 2^53-1`) is refused: it would otherwise win every merge for good, and an unfollow or a
 * change of the preference made after the declaration of loss would never stick.
 */
function checkedEntry(e: unknown, maxAt: number): FollowedListEntry | undefined {
  const x = e as FollowedListEntry | undefined;
  if (!x || typeof x !== 'object' || !Number.isSafeInteger(x.at) || x.at < 0 || x.at > maxAt) return undefined;
  if (x.removed === true) return { at: x.at, removed: true };
  return typeof x.link === 'string' ? { link: x.link, at: x.at } : undefined;
}

export interface Contact {
  owner: string;
  sharingCert: SharingCert;
  anchor: IndexAnchor | undefined;
  verified: boolean;
  policy: ContactPolicy;
}

const APP_KEY = 'triangulair_sync';
const DEFAULT_POLICY: ContactPolicy = { share: false, follow: false, at: 0 };

/**
 * `own`: the last index of mine that a device of mine accepted or published
 * (rotation, seq, hash), so that a device restored from the recovery kit,
 * which has no local anchor yet, does not trust whatever index the storage
 * serves first (T-204 review R-01). Written lazily (when the rotation changes,
 * or every OWN_ANCHOR_STEP publications) so it does not cost a vault write
 * per publication; it is a floor, never ahead of the truth.
 */
type AppPart = {
  version: 1;
  contacts: Record<string, ContactPolicy>;
  own?: IndexAnchor;
  lists?: Record<string, FollowedListEntry>;
  /** What forwardable lists (link-only, public) publish: tag names only on opt-in (review L-03). */
  publish?: PublishPrefs;
  /** Personal links of my link-only lists (personal-links.ts), by link id. */
  plinks?: Record<string, PersonalLinkEntry>;
  /** "Share my Ollama with my friends" (translate-share.ts): the endpoint and token, or removed. */
  tshare?: TranslateShareEntry;
  /** Drops of my invitations (invite-inbox.ts), by invitation id. */
  idrops?: Record<string, InviteDropEntry>;
  /** Friend requests (answers to my invitations): name hint and my refusal, by `<invitation id> <owner>`. */
  freq?: Record<string, FriendRequestEntry>;
  /**
   * Invitations I cancelled ("Cancel the link"), by invitation id: when (ms). The crypto vault merge
   * keeps the union of invitation records, so a device that still had one would bring it back; this
   * tombstone removes it from every merge (`mergeBooks`) until CANCELLED_KEEP_MS after the cancel,
   * past the longest an invitation lasts with its answer grace period.
   */
  icancel?: Record<string, number>;
  /**
   * My pre-accepted invitations (one-step hosted invitations, invite-inbox.ts), by invitation id:
   * the space they carry (to ask my server who took it) and the guest's first name I typed, so
   * that every device of mine accepts the redeemer's answer by itself. Switched off: `{ at, off }`.
   */
  ipre?: Record<string, PreAcceptEntry>;
  /** Contacts verified by a pre-accepted link (theirs or mine), by owner; `off` once that no longer holds. */
  vlink?: Record<string, LinkVerifiedEntry>;
};

/** A pre-accepted invitation of mine, or `{ at, off }` once it no longer is (the switch turned off). */
export type PreAcceptEntry = { host: InviteHost; name?: string; at: number } | { at: number; off: true };

/** "Verified by the link" (a pre-accepted link: the key came with the link, the link secret proved the redeemer). */
export interface LinkVerifiedEntry {
  at: number;
  off?: true;
}

/** Longest guest name kept with a pre-accepted invitation. */
export const MAX_PRE_NAME = 40;

function checkedPre(e: unknown, maxAt: number): PreAcceptEntry | undefined {
  const x = e as Record<string, unknown> | undefined;
  if (!x || typeof x !== 'object' || !Number.isSafeInteger(x['at']) || (x['at'] as number) < 0 || (x['at'] as number) > maxAt) return undefined;
  const at = x['at'] as number;
  if (x['off'] === true) return { at, off: true };
  try {
    const host = checkInviteHost(x['host']);
    const name = typeof x['name'] === 'string' ? x['name'].trim().slice(0, MAX_PRE_NAME) : '';
    return { host, ...(name && { name }), at };
  } catch {
    return undefined;
  }
}

function checkedLinkVerified(e: unknown, maxAt: number): LinkVerifiedEntry | undefined {
  const x = e as Record<string, unknown> | undefined;
  if (!x || typeof x !== 'object' || !Number.isSafeInteger(x['at']) || (x['at'] as number) < 0 || (x['at'] as number) > maxAt) return undefined;
  return { at: x['at'] as number, ...(x['off'] === true && { off: true }) };
}

/** My pre-accepted invitations that still are (switched-off ones left out). */
export function preAcceptedOf(r: VaultRecords): Record<string, { host: InviteHost; name?: string; at: number }> {
  const out: Record<string, { host: InviteHost; name?: string; at: number }> = {};
  for (const [id, raw] of Object.entries(appPart(r).ipre ?? {})) {
    const e = checkedPre(raw, Number.MAX_SAFE_INTEGER);
    if (e && !('off' in e)) out[id] = e;
  }
  return out;
}

/**
 * Records one of my invitations as pre-accepted (its space and the guest's name), or, with `null`,
 * as no longer (`{ at, off }`, so that a merge does not bring it back). Entries of invitations no
 * longer in the vault are pruned.
 */
export function withPreAccepted(r: VaultRecords, id: string, e: { host: InviteHost; name?: string } | null, now = Date.now()): VaultRecords {
  const part = appPart(r);
  const all: Record<string, PreAcceptEntry> = {};
  for (const [k, raw] of Object.entries(part.ipre ?? {})) {
    const v = checkedPre(raw, Number.MAX_SAFE_INTEGER);
    if (v) all[k] = v;
  }
  const cur = all[id];
  if (!e && (!cur || 'off' in cur)) return r;
  const at = Math.max(now, (cur?.at ?? 0) + 1);
  const live = new Set(r.invitations.map((i) => i.id));
  const ipre: Record<string, PreAcceptEntry> = {};
  for (const [k, v] of Object.entries(all)) if (live.has(k)) ipre[k] = v;
  const name = (e?.name ?? '').trim().slice(0, MAX_PRE_NAME);
  ipre[id] = e ? { host: checkInviteHost(e.host), ...(name && { name }), at } : { at, off: true };
  return withApp(r, { ...part, ipre });
}

/** The contacts verified by a pre-accepted link (owners). */
export function linkVerifiedOf(r: VaultRecords): Set<string> {
  const out = new Set<string>();
  for (const [owner, raw] of Object.entries(appPart(r).vlink ?? {})) {
    const e = checkedLinkVerified(raw, Number.MAX_SAFE_INTEGER);
    if (e && !e.off) out.add(owner);
  }
  return out;
}

/** Notes (or withdraws) "verified by the link" for a contact. */
export function withLinkVerified(r: VaultRecords, owner: string, on: boolean, now = Date.now()): VaultRecords {
  const part = appPart(r);
  const cur = checkedLinkVerified(part.vlink?.[owner], Number.MAX_SAFE_INTEGER);
  if (!on && (!cur || cur.off)) return r;
  if (on && cur && !cur.off) return r;
  const vlink: Record<string, LinkVerifiedEntry> = {};
  for (const [k, raw] of Object.entries(part.vlink ?? {})) {
    const v = checkedLinkVerified(raw, Number.MAX_SAFE_INTEGER);
    if (v) vlink[k] = v;
  }
  vlink[owner] = { at: Math.max(now, (cur?.at ?? 0) + 1), ...(!on && { off: true }) };
  return withApp(r, { ...part, vlink });
}

/** How long a cancelled invitation's tombstone is kept (an invitation lasts at most 7 days, then the answer grace period). */
export const CANCELLED_KEEP_MS = 30 * 24 * 3600 * 1000;

function checkedCancels(raw: unknown, maxAt: number, now: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, at] of Object.entries(raw as Record<string, unknown>)) {
    if (id.length === 0 || id.length > 200 || !Number.isSafeInteger(at) || (at as number) < 0 || (at as number) > maxAt) continue;
    if ((at as number) < now - CANCELLED_KEEP_MS) continue;
    out[id] = at as number;
  }
  return out;
}

/** The invitations I cancelled (id → when), on any of my devices; with `now`, without the tombstones old enough to prune. */
export function cancelledInvitationsOf(r: VaultRecords, now?: number): Record<string, number> {
  return checkedCancels(appPart(r).icancel, Number.MAX_SAFE_INTEGER, now ?? Number.MIN_SAFE_INTEGER);
}

/**
 * Cancels one of my invitations: its record leaves the vault and a tombstone keeps it out of every
 * later merge with a device of mine that still has it (`mergeBooks`). Old tombstones are pruned.
 */
export function withCancelledInvitation(r: VaultRecords, id: string, now = Date.now()): VaultRecords {
  const icancel = { ...cancelledInvitationsOf(r, now), [id]: Math.max(now, cancelledInvitationsOf(r, now)[id] ?? 0) };
  return withApp({ ...r, invitations: r.invitations.filter((i) => i.id !== id) }, { ...appPart(r), icancel });
}

/**
 * The drop of one of my invitations (invite-inbox.ts): where its answers are uploaded, what removes
 * it (the Nextcloud share id), until when it is read. Removed (accepted, cancelled, expired): only
 * `{ at, removed }`. Unsigned like the other app entries, so never dated beyond the clock.
 */
export type InviteDropEntry = { drop: DropRecord; expires: number; at: number } | { at: number; removed: true };

/**
 * A friend request in my vault, so that all my devices show the same banner: the name hint that
 * came with the answer (a label, never trusted), and `refused` once I refused it on any device.
 * Accepting is the invitation record's `accepted` (crypto vault). Merged per key, latest wins.
 */
export interface FriendRequestEntry {
  name?: string;
  refused?: true;
  at: number;
}

/** Longest name hint kept for a friend request. */
export const MAX_REQUEST_NAME = 40;

function checkedInviteDrop(e: unknown, maxAt: number): InviteDropEntry | undefined {
  const x = e as Record<string, unknown> | undefined;
  if (!x || typeof x !== 'object' || !Number.isSafeInteger(x['at']) || (x['at'] as number) < 0 || (x['at'] as number) > maxAt) return undefined;
  const at = x['at'] as number;
  if (x['removed'] === true) return { at, removed: true };
  if (!Number.isSafeInteger(x['expires'])) return undefined;
  const d = x['drop'] as Record<string, unknown> | undefined;
  try {
    const drop: DropRecord = { ...checkDrop(d), ...(typeof d?.['share'] === 'string' && /^[0-9]{1,20}$/.test(d['share']) && { share: d['share'] }) };
    return { drop, expires: x['expires'] as number, at };
  } catch {
    return undefined;
  }
}

function checkedRequest(e: unknown, maxAt: number): FriendRequestEntry | undefined {
  const x = e as Record<string, unknown> | undefined;
  if (!x || typeof x !== 'object' || !Number.isSafeInteger(x['at']) || (x['at'] as number) < 0 || (x['at'] as number) > maxAt) return undefined;
  const name = typeof x['name'] === 'string' ? x['name'].slice(0, MAX_REQUEST_NAME) : undefined;
  return { ...(name && { name }), ...(x['refused'] === true && { refused: true }), at: x['at'] as number };
}

/** The key of a friend request: the invitation and the person who answered it. */
export const friendRequestKey = (invitationId: string, owner: string): string => `${invitationId} ${owner}`;

/** My invitations' drops (checked; removed ones included). */
export function inviteDropsOf(r: VaultRecords): Record<string, InviteDropEntry> {
  const out: Record<string, InviteDropEntry> = {};
  for (const [id, raw] of Object.entries(appPart(r).idrops ?? {})) {
    const e = checkedInviteDrop(raw, Number.MAX_SAFE_INTEGER);
    if (e) out[id] = e;
  }
  return out;
}

/** Records (or removes, with `null`) an invitation's drop. Entries of invitations no longer in the vault are pruned. */
export function withInviteDrop(r: VaultRecords, id: string, e: { drop: DropRecord; expires: number } | null, now = Date.now()): VaultRecords {
  const part = appPart(r);
  const cur = inviteDropsOf(r)[id];
  if (!e && (!cur || 'removed' in cur)) return r;
  const at = Math.max(now, (cur?.at ?? 0) + 1);
  const live = new Set(r.invitations.map((i) => i.id));
  const idrops: Record<string, InviteDropEntry> = {};
  for (const [k, v] of Object.entries(inviteDropsOf(r))) if (live.has(k) || ('removed' in v && v.at >= now - FOLLOWED_REMOVED_KEEP_MS)) idrops[k] = v;
  idrops[id] = e ? { drop: e.drop, expires: e.expires, at } : { at, removed: true };
  return withApp(r, { ...part, idrops });
}

/** Friend requests recorded in my vault (checked). */
export function friendRequestsOf(r: VaultRecords): Record<string, FriendRequestEntry> {
  const out: Record<string, FriendRequestEntry> = {};
  for (const [k, raw] of Object.entries(appPart(r).freq ?? {})) {
    const e = checkedRequest(raw, Number.MAX_SAFE_INTEGER);
    if (e) out[k] = e;
  }
  return out;
}

/**
 * Notes a friend request (its name hint) or my refusal. A refusal is never undone by a later
 * hint. Entries of invitations no longer in the vault are pruned.
 */
export function withFriendRequest(r: VaultRecords, invitationId: string, owner: string, patch: { name?: string; refused?: true }, now = Date.now()): VaultRecords {
  const key = friendRequestKey(invitationId, owner);
  const all = friendRequestsOf(r);
  const cur = all[key];
  const name = (patch.name ?? cur?.name ?? '').trim().slice(0, MAX_REQUEST_NAME);
  const refused = cur?.refused || patch.refused;
  if (cur && (cur.name ?? '') === name && !!cur.refused === !!refused) return r;
  const live = new Set(r.invitations.map((i) => i.id));
  const freq: Record<string, FriendRequestEntry> = {};
  for (const [k, v] of Object.entries(all)) if (live.has(k.slice(0, k.indexOf(' ')))) freq[k] = v;
  freq[key] = { ...(name && { name }), ...(refused && { refused: true }), at: Math.max(now, (cur?.at ?? 0) + 1) };
  return withApp(r, { ...appPart(r), freq });
}

/** A refusal wins a merge whatever the times (it is never undone); otherwise the later entry. */
function laterRequest(a: FriendRequestEntry | undefined, b: FriendRequestEntry | undefined): FriendRequestEntry | undefined {
  const l = laterEntry(a, b);
  if (!l || l.refused || !(a?.refused || b?.refused)) return l;
  return { ...l, refused: true };
}

/** The translation share in the vault: latest wins (unsigned, so never dated beyond the clock). */
export type TranslateShareEntry = (TranslateShare & { at: number }) | { at: number; removed: true };

function checkedTshare(e: unknown, maxAt: number): TranslateShareEntry | undefined {
  const x = e as TranslateShareEntry | undefined;
  if (!x || typeof x !== 'object' || !Number.isSafeInteger(x.at) || x.at < 0 || x.at > maxAt) return undefined;
  if ('removed' in x && x.removed === true) return { at: x.at, removed: true };
  const s = checkTranslateShare(x);
  return s ? { ...s, at: x.at } : undefined;
}

/**
 * A personal link of one of my link-only lists (personal-links.ts), kept in the vault so that all my
 * devices seal the list to it and read its inbox: the list, the name I gave it ("Léa's link"), its
 * key (reads the list), its inbox key (opens the suggestions), when it was made, its drop (where its
 * holder uploads suggestions) and the time of the last change. A revoked link keeps only
 * `{ at, removed: true }` (no key), so that a merge never brings it back, for
 * FOLLOWED_REMOVED_KEEP_MS.
 */
export interface PersonalLinkEntry {
  list?: string;
  name?: string;
  key?: string;
  inbox?: string;
  created?: number;
  drop?: DropRecord;
  at: number;
  removed?: true;
}

/** A link's drop and what is needed to remove it (the Nextcloud share id). */
export type DropRecord = DropTarget & { share?: string };

const B64_32 = /^[A-Za-z0-9_-]{43}$/;

function checkedPersonalLink(e: unknown, maxAt: number): PersonalLinkEntry | undefined {
  const x = e as PersonalLinkEntry | undefined;
  if (!x || typeof x !== 'object' || !Number.isSafeInteger(x.at) || x.at < 0 || x.at > maxAt) return undefined;
  if (x.removed === true) return { at: x.at, removed: true };
  if (typeof x.list !== 'string' || typeof x.name !== 'string' || typeof x.key !== 'string' || !B64_32.test(x.key) || typeof x.inbox !== 'string' || !B64_32.test(x.inbox)) return undefined;
  if (!Number.isSafeInteger(x.created)) return undefined;
  let drop: DropRecord | undefined;
  if (x.drop) {
    try {
      drop = { ...checkDrop(x.drop), ...(typeof x.drop.share === 'string' && /^[0-9]{1,20}$/.test(x.drop.share) && { share: x.drop.share }) };
    } catch {
      drop = undefined;
    }
  }
  return { list: x.list, name: x.name.slice(0, MAX_LINK_NAME), key: x.key, inbox: x.inbox, created: x.created!, ...(drop && { drop }), at: x.at };
}

export interface PersonalLinkInfo {
  id: string;
  list: string;
  name: string;
  key: string;
  inbox: string;
  created: number;
  drop?: DropRecord;
}

/** Shared by all my devices (they must publish the same packs and public file). */
export interface PublishPrefs {
  tagNames: boolean;
  /**
   * Public lists whose file shows my name ("Show my first name", per list, off by default; 0.9.0-beta.49).
   * Older apps drop it when they rewrite the entry: the name then disappears (the safe side).
   */
  authorLists?: string[];
  at: number;
}

/** The vault's own anchor is rewritten after this many publications (or at a rotation). */
export const OWN_ANCHOR_STEP = 16;

const HASH_RE = /^b2b256:[A-Za-z0-9_-]{43}$/;

function appPart(r: VaultRecords): AppPart {
  const a = (r.app?.[APP_KEY] ?? null) as AppPart | null;
  return a && a.version === 1 && typeof a.contacts === 'object' ? a : { version: 1, contacts: {} };
}

/** A well-formed anchor of `owner`'s index (its certificate is master-signed), or undefined. */
function checkedOwnAnchor(a: unknown, owner: string): IndexAnchor | undefined {
  const x = a as IndexAnchor | undefined;
  if (!x || typeof x !== 'object' || x.type !== 'index-anchor' || x.owner !== owner) return undefined;
  if (!Number.isSafeInteger(x.seq) || x.seq < 0 || !Number.isSafeInteger(x.version) || typeof x.hash !== 'string' || !HASH_RE.test(x.hash)) return undefined;
  try {
    verifySharingCert(x.sharing_cert as never, { expectedOwner: owner });
  } catch {
    return undefined;
  }
  return x;
}

/** The later of two anchors of mine: higher rotation first, then higher seq. */
export function laterAnchor(a: IndexAnchor | undefined, b: IndexAnchor | undefined): IndexAnchor | undefined {
  if (!a) return b;
  if (!b) return a;
  if (b.sharing_cert.rotation !== a.sharing_cert.rotation) return b.sharing_cert.rotation > a.sharing_cert.rotation ? b : a;
  return b.seq >= a.seq ? b : a;
}

function checkedPrefs(p: unknown, maxAt = Number.MAX_SAFE_INTEGER): PublishPrefs | undefined {
  const x = p as PublishPrefs | undefined;
  if (!(x && typeof x === 'object' && typeof x.tagNames === 'boolean' && Number.isSafeInteger(x.at) && x.at <= maxAt)) return undefined;
  const lists = Array.isArray(x.authorLists) ? [...new Set(x.authorLists.filter((id): id is string => typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(id)))].sort().slice(0, 1000) : [];
  return { tagNames: x.tagNames, ...(lists.length && { authorLists: lists }), at: x.at };
}

function withApp(r: VaultRecords, part: AppPart): VaultRecords {
  return { ...r, app: { ...(r.app ?? {}), [APP_KEY]: part } };
}

function laterEntry<T extends { at: number }>(a: T | undefined, b: T | undefined): T | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return canonicalize(a as never) >= canonicalize(b as never) ? a : b;
}

function laterPolicy(a: ContactPolicy | undefined, b: ContactPolicy | undefined): ContactPolicy | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return canonicalize(a) >= canonicalize(b) ? a : b; // deterministic on both devices
}

/**
 * Merges two copies of my vault records (crypto records by `mergeVaults`, contact policies per
 * contact, my devices and app values by `mergeDeviceParts`; `ctx`: the current certificate's
 * revocations and the clock, see devices.ts).
 */
export function mergeBooks(a: VaultRecords, b: VaultRecords, ctx: TrustContext = {}): VaultRecords {
  const merged = mergeVaults(a, b);
  const pa = appPart(a).contacts;
  const pb = appPart(b).contacts;
  const contacts: Record<string, ContactPolicy> = {};
  for (const k of [...new Set([...Object.keys(pa), ...Object.keys(pb)])].sort()) contacts[k] = laterPolicy(pa[k], pb[k])!;
  const own = laterAnchor(checkedOwnAnchor(appPart(a).own, a.owner), checkedOwnAnchor(appPart(b).own, a.owner));
  // Followed lists and publish preferences: unsigned, so no entry dated beyond the clock (see checkedEntry).
  const maxAt = (ctx.now ?? Date.now()) + MAX_SKEW_MS;
  const la = appPart(a).lists ?? {};
  const lb = appPart(b).lists ?? {};
  const lists: Record<string, FollowedListEntry> = {};
  for (const k of [...new Set([...Object.keys(la), ...Object.keys(lb)])].sort()) {
    const e = laterEntry(checkedEntry(la[k], maxAt), checkedEntry(lb[k], maxAt));
    if (e) lists[k] = e;
  }
  const publish = laterEntry(checkedPrefs(appPart(a).publish, maxAt), checkedPrefs(appPart(b).publish, maxAt));
  const pa2 = appPart(a).plinks ?? {};
  const pb2 = appPart(b).plinks ?? {};
  const plinks: Record<string, PersonalLinkEntry> = {};
  for (const k of [...new Set([...Object.keys(pa2), ...Object.keys(pb2)])].sort()) {
    const e = laterEntry(checkedPersonalLink(pa2[k], maxAt), checkedPersonalLink(pb2[k], maxAt));
    if (e) plinks[k] = e;
  }
  const tshare = laterEntry(checkedTshare(appPart(a).tshare, maxAt), checkedTshare(appPart(b).tshare, maxAt));
  const ia = appPart(a).idrops ?? {};
  const ib = appPart(b).idrops ?? {};
  const idrops: Record<string, InviteDropEntry> = {};
  for (const k of [...new Set([...Object.keys(ia), ...Object.keys(ib)])].sort()) {
    const e = laterEntry(checkedInviteDrop(ia[k], maxAt), checkedInviteDrop(ib[k], maxAt));
    if (e) idrops[k] = e;
  }
  const qa = appPart(a).freq ?? {};
  const qb = appPart(b).freq ?? {};
  const freq: Record<string, FriendRequestEntry> = {};
  for (const k of [...new Set([...Object.keys(qa), ...Object.keys(qb)])].sort()) {
    const e = laterRequest(checkedRequest(qa[k], maxAt), checkedRequest(qb[k], maxAt));
    if (e) freq[k] = e;
  }
  const pra = appPart(a).ipre ?? {};
  const prb = appPart(b).ipre ?? {};
  const ipre: Record<string, PreAcceptEntry> = {};
  for (const k of [...new Set([...Object.keys(pra), ...Object.keys(prb)])].sort()) {
    const e = laterEntry(checkedPre(pra[k], maxAt), checkedPre(prb[k], maxAt));
    if (e) ipre[k] = e;
  }
  const vla = appPart(a).vlink ?? {};
  const vlb = appPart(b).vlink ?? {};
  const vlink: Record<string, LinkVerifiedEntry> = {};
  for (const k of [...new Set([...Object.keys(vla), ...Object.keys(vlb)])].sort()) {
    const e = laterEntry(checkedLinkVerified(vla[k], maxAt), checkedLinkVerified(vlb[k], maxAt));
    if (e) vlink[k] = e;
  }
  // Cancelled invitations: the union of tombstones; their records never come back from a merge.
  const nowMs = ctx.now ?? Date.now();
  const icancel = checkedCancels(appPart(a).icancel, maxAt, nowMs);
  for (const [k, at] of Object.entries(checkedCancels(appPart(b).icancel, maxAt, nowMs))) icancel[k] = Math.max(at, icancel[k] ?? 0);
  const kept = Object.keys(icancel).length > 0 ? { ...merged, invitations: merged.invitations.filter((i) => !(i.id in icancel)) } : merged;
  const livePre = pruneTo(ipre, kept);
  return mergeDeviceParts(
    withApp(kept, {
      version: 1,
      contacts,
      ...(own && { own }),
      ...(Object.keys(lists).length && { lists }),
      ...(publish && { publish }),
      ...(Object.keys(plinks).length && { plinks }),
      ...(tshare && { tshare }),
      ...(Object.keys(idrops).length && { idrops }),
      ...(Object.keys(freq).length && { freq }),
      ...(Object.keys(icancel).length && { icancel }),
      ...(Object.keys(livePre).length && { ipre: livePre }),
      ...(Object.keys(vlink).length && { vlink }),
    }),
    a,
    b,
    ctx,
  );
}

/** Pre-accepted entries of invitations still in the vault. */
function pruneTo(ipre: Record<string, PreAcceptEntry>, r: VaultRecords): Record<string, PreAcceptEntry> {
  const live = new Set(r.invitations.map((i) => i.id));
  const out: Record<string, PreAcceptEntry> = {};
  for (const [k, v] of Object.entries(ipre)) if (live.has(k)) out[k] = v;
  return out;
}

/**
 * Whether `local` holds nothing that `remote` (the vault on the storage)
 * lacks. My own anchor only counts when it moved to another rotation or by
 * OWN_ANCHOR_STEP publications (see AppPart).
 */
export function sameRecords(local: VaultRecords, remote: VaultRecords): boolean {
  const lo = appPart(local).own;
  const ro = appPart(remote).own;
  let l = local;
  if (lo && ro && lo.sharing_cert.rotation === ro.sharing_cert.rotation && lo.seq - ro.seq < OWN_ANCHOR_STEP && lo.seq >= ro.seq) {
    l = withApp(local, { ...appPart(local), own: ro });
  }
  return canonicalize(l as never) === canonicalize(remote as never);
}

/** Mutable view over my vault records (local copy). */
export class ContactBook {
  private r: VaultRecords;
  constructor(records: VaultRecords) {
    this.r = records;
  }
  static empty(owner: string): ContactBook {
    return new ContactBook(emptyVault(owner));
  }
  get records(): VaultRecords {
    return this.r;
  }
  set records(r: VaultRecords) {
    this.r = r;
  }

  policy(owner: string): ContactPolicy {
    return appPart(this.r).contacts[owner] ?? DEFAULT_POLICY;
  }

  /** Live contacts (not removed). */
  contacts(): Contact[] {
    const pol = appPart(this.r).contacts;
    return this.r.contacts
      .filter((c) => !pol[c.owner]?.removed)
      .map((c) => ({ owner: c.owner, sharingCert: c.sharing_cert, anchor: c.anchor, verified: c.verified, policy: pol[c.owner] ?? DEFAULT_POLICY }));
  }

  contact(owner: string): Contact | undefined {
    return this.contacts().find((c) => c.owner === owner);
  }

  /** People I follow (their storage is read). */
  following(): Contact[] {
    return this.contacts().filter((c) => c.policy.follow);
  }

  /**
   * Adds (or refreshes) a contact from their verified index (read at their
   * certified address, e.g. after accepting a return link or an invitation),
   * with the switches given.
   */
  addContact(index: SignedIndex, policy: { share?: SharePolicy; follow?: boolean; verified?: boolean }, now = Date.now()): void {
    const rec = contactRecord(index, policy.verified ?? false);
    const others = this.r.contacts.filter((c) => c.owner !== rec.owner);
    const prev = this.r.contacts.find((c) => c.owner === rec.owner);
    const merged = prev ? mergeVaults({ ...this.r, contacts: [prev] }, { ...this.r, contacts: [rec] }).contacts : [rec];
    this.r = { ...this.r, contacts: [...others, ...merged].sort((a, b) => (a.owner < b.owner ? -1 : 1)) };
    const cur = this.policy(rec.owner);
    this.setPolicy(rec.owner, { share: policy.share ?? (cur.removed ? false : cur.share), follow: policy.follow ?? (cur.removed ? false : cur.follow), removed: false }, now);
  }

  /** Records a newer verified index of a contact (anchor and sharing certificate move forward only). */
  noteIndex(index: SignedIndex): void {
    const rec = contactRecord(index);
    const prev = this.r.contacts.find((c) => c.owner === rec.owner);
    if (!prev) return;
    const merged = mergeVaults({ ...this.r, contacts: [prev] }, { ...this.r, contacts: [{ ...rec, verified: prev.verified }] }).contacts[0]!;
    this.r = { ...this.r, contacts: this.r.contacts.map((c) => (c.owner === rec.owner ? merged : c)) };
  }

  setPolicy(owner: string, patch: Partial<Omit<ContactPolicy, 'at'>>, now = Date.now()): void {
    const part = appPart(this.r);
    const cur = part.contacts[owner] ?? DEFAULT_POLICY;
    const next: ContactPolicy = { share: patch.share ?? cur.share, follow: patch.follow ?? cur.follow, at: Math.max(now, cur.at + 1) };
    if (patch.removed ?? cur.removed) next.removed = true;
    // The picks only mean something for a contact who sees everything, and only for the scope they
    // were made in: a change of scope drops them (M-01).
    const kept = patch.share === undefined || sameShare(patch.share, cur.share) ? cur.lists : undefined;
    const lists = [...new Set(patch.lists ?? kept ?? [])].sort();
    if (lists.length && !next.removed && next.share === true) next.lists = lists;
    this.r = withApp(this.r, { ...part, contacts: { ...part.contacts, [owner]: next } });
  }

  /** Owners of the live contacts who receive the definition of `listId`. */
  listViewers(listId: string): string[] {
    return this.contacts().filter((c) => listsSeenBy(c.policy).includes(listId)).map((c) => c.owner);
  }

  /**
   * Gives or takes a contact's access to one list ("pick who" in the list's share sheet):
   * a contact who sees nothing gets `share: { lists: [id] }` (the list's places and definition); a
   * contact restricted to some lists gets it added or removed (none left = nothing); a contact who
   * sees everything keeps that and receives or stops receiving the list's definition.
   */
  setListAccess(owner: string, listId: string, on: boolean, now = Date.now()): void {
    const p = this.policy(owner);
    if (p.removed) return;
    if (p.share === true) {
      const lists = new Set(p.lists ?? []);
      if (on) lists.add(listId);
      else lists.delete(listId);
      this.setPolicy(owner, { lists: [...lists] }, now);
      return;
    }
    const cur = new Set(p.share === false ? [] : p.share.lists);
    if (on) cur.add(listId);
    else cur.delete(listId);
    this.setPolicy(owner, { share: cur.size ? { lists: [...cur].sort() } : false }, now);
  }

  // ---------------------------------------------------------------- followed lists

  /** Lists I follow by link (not unfollowed), by followed-list id, oldest first (at most MAX_FOLLOWED_LISTS). */
  followedLists(): { id: string; link: string; at: number }[] {
    const l = appPart(this.r).lists ?? {};
    return Object.entries(l)
      .flatMap(([id, e]) => (!e.removed && typeof e.link === 'string' ? [{ id, link: e.link, at: e.at }] : []))
      .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
      .slice(0, MAX_FOLLOWED_LISTS);
  }

  /** Throws TooManyFollowedListsError when `id` is not followed yet and MAX_FOLLOWED_LISTS are. */
  checkCanFollow(id: string): void {
    const live = this.followedLists();
    if (!live.some((e) => e.id === id) && live.length >= MAX_FOLLOWED_LISTS) throw new TooManyFollowedListsError();
  }

  /** Follows a list (throws TooManyFollowedListsError beyond MAX_FOLLOWED_LISTS). */
  followList(id: string, link: string, now = Date.now()): void {
    const part = appPart(this.r);
    const cur = part.lists?.[id];
    this.checkCanFollow(id);
    const lists = { ...this.prunedLists(now), [id]: { link, at: Math.max(now, (cur?.at ?? 0) + 1) } };
    this.r = withApp(this.r, { ...part, lists });
  }

  /** Unfollows a list: only `{ at, removed }` is kept (no link, no list key). */
  unfollowList(id: string, now = Date.now()): void {
    const part = appPart(this.r);
    const cur = part.lists?.[id];
    if (!cur) return;
    const lists = { ...this.prunedLists(now), [id]: { at: Math.max(now, cur.at + 1), removed: true } };
    this.r = withApp(this.r, { ...part, lists });
  }

  /**
   * Drops the entries of lists unfollowed more than FOLLOWED_REMOVED_KEEP_MS ago, and the link of
   * any removed entry (vaults written by older code kept it). Returns whether anything changed.
   */
  pruneFollowedLists(now = Date.now()): boolean {
    const part = appPart(this.r);
    if (!part.lists) return false;
    const lists = this.prunedLists(now);
    if (canonicalize(lists as never) === canonicalize(part.lists as never)) return false;
    const { lists: _old, ...rest } = part;
    this.r = withApp(this.r, Object.keys(lists).length ? { ...rest, lists } : rest);
    return true;
  }

  private prunedLists(now: number): Record<string, FollowedListEntry> {
    const out: Record<string, FollowedListEntry> = {};
    for (const [id, e] of Object.entries(appPart(this.r).lists ?? {})) {
      if (e.removed && e.at < now - FOLLOWED_REMOVED_KEEP_MS) continue;
      out[id] = cleanEntry(e);
    }
    return out;
  }

  /** Whether link-only lists and the public file carry my tag names (off unless I opted in). */
  publicTagNames(): boolean {
    return checkedPrefs(appPart(this.r).publish)?.tagNames ?? false;
  }

  setPublicTagNames(on: boolean, now = Date.now()): void {
    const part = appPart(this.r);
    const cur = checkedPrefs(part.publish);
    this.r = withApp(this.r, { ...part, publish: { ...cur, tagNames: on, at: Math.max(now, (cur?.at ?? 0) + 1) } });
  }

  /** The public lists whose file shows my name. */
  publicAuthorLists(): string[] {
    return checkedPrefs(appPart(this.r).publish)?.authorLists ?? [];
  }

  /** Whether this public list's file shows my name (off unless I opted in for this list). */
  publicAuthorShown(listId: string): boolean {
    return checkedPrefs(appPart(this.r).publish)?.authorLists?.includes(listId) ?? false;
  }

  setPublicAuthorShown(listId: string, on: boolean, now = Date.now()): void {
    const part = appPart(this.r);
    const cur = checkedPrefs(part.publish);
    const set = new Set(cur?.authorLists ?? []);
    if (on) set.add(listId);
    else set.delete(listId);
    const authorLists = [...set].sort();
    this.r = withApp(this.r, { ...part, publish: { tagNames: cur?.tagNames ?? false, ...(authorLists.length && { authorLists }), at: Math.max(now, (cur?.at ?? 0) + 1) } });
  }

  /** "Share my Ollama with my friends": the endpoint and token my devices publish, or null. */
  translationShare(): TranslateShare | null {
    const e = checkedTshare(appPart(this.r).tshare, Number.MAX_SAFE_INTEGER);
    return e && !('removed' in e) ? { url: e.url, token: e.token } : null;
  }

  /** Sets (a new token after a rotation) or removes the translation share (null). */
  setTranslationShare(share: TranslateShare | null, now = Date.now()): void {
    const part = appPart(this.r);
    const at = Math.max(now, (part.tshare?.at ?? 0) + 1);
    let entry: TranslateShareEntry = { at, removed: true };
    if (share) {
      const s = checkTranslateShare(share);
      if (!s) throw new TypeError('translation share: invalid address or token');
      entry = { ...s, at };
    }
    this.r = withApp(this.r, { ...part, tshare: entry });
  }

  // ---------------------------------------------------------------- personal links

  /** Live personal links (of `listId`, or all), oldest first. */
  personalLinks(listId?: string): PersonalLinkInfo[] {
    const out: PersonalLinkInfo[] = [];
    for (const [id, raw] of Object.entries(appPart(this.r).plinks ?? {})) {
      const e = checkedPersonalLink(raw, Number.MAX_SAFE_INTEGER);
      if (!e || e.removed || (listId !== undefined && e.list !== listId)) continue;
      out.push({ id, list: e.list!, name: e.name!, key: e.key!, inbox: e.inbox!, created: e.created!, ...(e.drop && { drop: e.drop }) });
    }
    return out.sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
  }

  /** Adds (or updates: its drop) a personal link. Throws beyond MAX_PERSONAL_LINKS live links for its list. */
  putPersonalLink(id: string, e: Omit<PersonalLinkInfo, 'id'>, now = Date.now()): void {
    const part = appPart(this.r);
    const cur = part.plinks?.[id];
    if (cur?.removed) throw new Error('personal link: revoked');
    if (!cur && this.personalLinks(e.list).length >= MAX_PERSONAL_LINKS) throw new Error(`personal links: at most ${MAX_PERSONAL_LINKS} per list`);
    const entry: PersonalLinkEntry = { list: e.list, name: e.name.trim().slice(0, MAX_LINK_NAME), key: e.key, inbox: e.inbox, created: e.created, ...(e.drop && { drop: e.drop }), at: Math.max(now, (cur?.at ?? 0) + 1) };
    this.r = withApp(this.r, { ...part, plinks: { ...this.prunedPersonalLinks(now), [id]: entry } });
  }

  /** Revokes a personal link: only `{ at, removed }` is kept (no key: the vault forgets it). */
  revokePersonalLink(id: string, now = Date.now()): void {
    const part = appPart(this.r);
    const cur = part.plinks?.[id];
    if (!cur || cur.removed) return;
    this.r = withApp(this.r, { ...part, plinks: { ...this.prunedPersonalLinks(now), [id]: { at: Math.max(now, cur.at + 1), removed: true } } });
  }

  private prunedPersonalLinks(now: number): Record<string, PersonalLinkEntry> {
    const out: Record<string, PersonalLinkEntry> = {};
    for (const [id, e] of Object.entries(appPart(this.r).plinks ?? {})) {
      if (e.removed && e.at < now - FOLLOWED_REMOVED_KEEP_MS) continue;
      out[id] = e;
    }
    return out;
  }

  /** Removes a contact: they no longer see my places and I stop reading theirs (spec "Remove a friend"). */
  remove(owner: string, now = Date.now()): void {
    this.setPolicy(owner, { share: false, follow: false, removed: true }, now);
  }

  /**
   * Records an invitation created on this device (`createInvitation`) in the
   * vault, so that every index lists it until expiry and its key reads what I
   * share with friends until it is accepted. Publish before sending the link.
   */
  addInvitation(invitation: OwnerInvitation): void {
    const rec = invitationRecord(invitation);
    this.r = { ...this.r, invitations: [...this.r.invitations.filter((i) => i.id !== rec.id), rec].sort((a, b) => (a.id < b.id ? -1 : 1)) };
  }

  /** The owner's invitations from the vault (records that do not verify are skipped). */
  invitations(): { invitation: OwnerInvitation; accepted?: string }[] {
    const out: { invitation: OwnerInvitation; accepted?: string }[] = [];
    const cancelled = cancelledInvitationsOf(this.r);
    for (const rec of this.r.invitations) {
      if (rec.id in cancelled) continue; // cancelled on a device of mine (never listed again)
      try {
        const x = invitationFromRecord(rec, this.r.owner);
        out.push(x.accepted !== undefined ? { invitation: x.invitation, accepted: x.accepted } : { invitation: x.invitation });
      } catch {
        // invalid record: signIndex would skip it as "invalid"; T-208 drops it from the vault
      }
    }
    return out;
  }

  /**
   * Spec "Error cases", invitation records in the vault: drops the records that can never be listed
   * again — invalid (unsigned, a bad device certificate, lasting more than 7 days), created by a
   * device that `cert` revokes, or expired for longer than the answer grace period — and keeps the
   * rest, including the genuine ones that cannot be listed yet ("not-yet": a creating clock ahead, a
   * newer certificate than this device holds) and those a rotation superseded (answers already sent
   * are still read until expiry). Only invalid, revoked or expired records are ever removed
   * (InvitationSkipReason). Returns the ids dropped, by reason; the caller saves the book.
   */
  sweepInvitations(cert: SharingCert, now: number): { invalid: string[]; revoked: string[]; expired: string[] } {
    const out = { invalid: [] as string[], revoked: [] as string[], expired: [] as string[] };
    const keep = this.r.invitations.filter((rec) => {
      let status: ReturnType<typeof invitationStatus>;
      try {
        status = invitationStatus(invitationFromRecord(rec, this.r.owner).invitation, cert, new Date(now));
      } catch {
        status = 'invalid';
      }
      if (status === 'invalid' || status === 'revoked') {
        out[status].push(rec.id);
        return false;
      }
      if (status === 'expired' && now >= Date.parse(rec.expires) + INVITATION_ANSWER_GRACE_MS) {
        out.expired.push(rec.id);
        return false;
      }
      return true;
    });
    if (keep.length !== this.r.invitations.length) this.r = { ...this.r, invitations: keep };
    return out;
  }

  retiredOwners(): string[] {
    return [...this.r.retired_owners];
  }

  /**
   * A friend moved to a new identity (spec "Loss and theft", theft of the primary device): `index`
   * is the new identity's index, verified with `expectedOwner = to` and `from` retired. `from` is
   * retired for good (everything it signs later is refused), the contact continues under `to` with
   * the same switches, and is no longer verified (the safety code must be compared again).
   */
  followMove(from: string, index: SignedIndex, now = Date.now()): void {
    if (index.owner === from) throw new Error('followMove: same identity');
    const old = this.policy(from);
    this.r = { ...this.r, retired_owners: [...new Set([...this.r.retired_owners, from])].sort() };
    this.addContact(index, { share: old.removed ? false : old.share, follow: old.removed ? false : old.follow, verified: false }, now);
    this.remove(from, now);
  }

  // ------------------------------------------------------------------ my devices (devices.ts)

  /** My devices whose certificate verifies, but those `ctx.revoked` lists (devices.ts). */
  devices(ctx: TrustContext = {}): DeviceEntry[] {
    return devicesOf(this.r, ctx);
  }

  /** Lists a master-signed device certificate (throws when it is not mine). */
  putDeviceCert(cert: DeviceCert): void {
    this.r = putDeviceCert(this.r, cert);
  }

  /** `signer`'s display entry for a listed device (name, date added, primary mark for itself). */
  putDeviceInfo(id: string, patch: { name?: string; added?: number; primary?: boolean }, signer: EntrySigner, now = Date.now(), ctx: TrustContext = {}): void {
    this.r = putDeviceInfo(this.r, id, patch, signer, now, ctx);
  }

  /** Deletes the entries of these removed (revoked) devices; true when something changed. */
  forgetDevices(ids: Iterable<string>): boolean {
    const next = forgetDevices(this.r, ids);
    if (next === this.r) return false;
    this.r = next;
    return true;
  }

  value<T>(key: string, ctx: TrustContext = {}): { value: T; at: number; by: string } | undefined {
    return valueOf<T>(this.r, key, ctx);
  }

  setValue(key: string, value: unknown, signer: EntrySigner, now = Date.now(), ctx: TrustContext = {}): void {
    this.r = setValue(this.r, key, value, signer, now, ctx);
  }

  /** Declaration of loss: forget what the revoked devices signed, values reset to the declaring device's. */
  dropSigners(ids: Iterable<string>): void {
    this.r = dropSigners(this.r, ids);
  }

  resetValues(values: Record<string, unknown>, signer: EntrySigner, now = Date.now()): void {
    this.r = resetValues(this.r, values, signer, now);
  }

  /** My own anchor recorded in the vault (checked; undefined when absent or malformed). */
  ownAnchor(): IndexAnchor | undefined {
    return checkedOwnAnchor(appPart(this.r).own, this.r.owner);
  }

  /** Records my latest own anchor (it only moves forward). */
  noteOwnAnchor(a: IndexAnchor): void {
    const part = appPart(this.r);
    const own = laterAnchor(checkedOwnAnchor(part.own, this.r.owner), a)!;
    this.r = withApp(this.r, { ...part, own: JSON.parse(JSON.stringify(own)) as IndexAnchor });
  }
}
