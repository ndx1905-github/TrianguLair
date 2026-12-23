// SPDX-License-Identifier: MPL-2.0
/**
 * My side of a community map, as kept in my Yjs document (data package `crdt/community.ts`: one
 * flat entry per map, synchronized across my devices). Keys:
 *
 *   creator, uuid, loc       the map (creator key, map uuid, creator's read address)
 *   secret                   the current map key (base64url X25519 secret)
 *   k:<map key>              every map key I know → its epoch number (1, 2…)
 *   name                     the map's name (the creator's own value; a cache for the others)
 *   pseudo                   my pseudonym, once I contribute
 *   box                      my per-map X25519 secret (base64url): the creator seals its feed to its
 *                            public key, so I learn a new map key even with an old link
 *   hidden                   true when I unsubscribed (the map no longer shows; my feed stays)
 *   joined                   when I subscribed (ISO)
 *   o:<op id>                one of my operations (JSON of a feed operation; never rewritten)
 *   am:<key>                 a contributor I admitted (JSON {loc, at})
 *   ax:<key>                 an exclusion I made (JSON {at, lifted?})
 *   ar:<rule id>             a revert rule I made (JSON {key, since?, at, lifted?})
 *   mod:<key>                a moderator I named, creator only (JSON {loc, at})
 *   guest                    my guest inbox, creator or moderator (JSON {id, secret, drop?}):
 *                            suggestions without an account (guest.ts); its public key and drop
 *                            are published in my feed (the drop without `share`: the id of its
 *                            Nextcloud share, kept to check, renew and remove it)
 *   goff                     true: the creator turned suggestions without an account off
 *   gd:<sid>                 a suggestion without an account I processed (accepted or refused; ISO)
 *   cl:<claim key>           my claim of a suggestion I sent without an account and that was
 *                            accepted (its signature, guest.ts claims); published in my feed
 *   pa:<ticket hash>         an admission ticket I gave with an accepted account request (JSON
 *                            {at, name}): the join request that carries the ticket is admitted at
 *                            once (creator or moderator); dropped once used or after 30 days
 *   deleted                  the map was deleted by its creator (ISO): the entry is cut down to the
 *                            map's identity (creator, uuid, loc, keys, name) and `guest` until my
 *                            app removed that inbox from my storage. The creator's app keeps
 *                            publishing a tombstone for it (feed.ts); nobody reads it any more
 *
 * The keys of my operations and decisions are never rewritten (lifting a rule or an exclusion
 * rewrites that one record with `lifted`), so two devices of mine never lose each other's work.
 */
import { formatKey, fromB64Url, toB64Url, type KeyPair } from '@triangulair/crypto';
import type { CommunityEntry, CommunityValue } from '@triangulair/data';
import { checkDrop, type DropTarget } from '../personal-links.ts';
import { guestKeyPair } from './guest.ts';
import { MAX_GUEST_CLAIMS, MAX_GUEST_DONE, checkGeometry, type AdminDoc, type CommunityFeed, type CommunityOp, type Exclusion, type MemberRef, type RevertRule } from './feed.ts';
import { mapKeyPair } from './link.ts';

export interface LocalCommunity {
  id: string;
  creator: string;
  uuid: string;
  loc: string;
  /** Current map key. */
  secret: Uint8Array;
  /** Every known map key, oldest first. */
  keys: Uint8Array[];
  name: string;
  pseudo: string | null;
  box: Uint8Array | null;
  hidden: boolean;
  joined: string | null;
  ops: CommunityOp[];
  admitted: MemberRef[];
  excluded: Exclusion[];
  reverts: RevertRule[];
  moderators: MemberRef[];
  guest: { id: string; secret: string; drop?: GuestDropRecord } | null;
  guestsOff: boolean;
  /** Processed suggestions without an account (sid, when), oldest first. */
  guestDone: { sid: string; at: string }[];
  /** My claims of accepted suggestions (guest.ts), by claim key. */
  claims: { k: string; s: string }[];
  /** Admission tickets I gave (their hash), with when and to whom (the account request's pseudonym). */
  tickets: { h: string; at: string; name: string }[];
  /** The creator deleted the map (ISO), or null. */
  deleted: string | null;
}

/** My guest inbox's drop as I keep it: the published drop, and the id of its Nextcloud share. */
export type GuestDropRecord = DropTarget & { share?: string };

function guestOf(v: CommunityValue | undefined): LocalCommunity['guest'] {
  const o = json(v);
  if (!o || typeof o.id !== 'string' || !/^[A-Za-z0-9_-]{8,32}$/.test(o.id) || !secretOf(o.secret)) return null;
  let drop: GuestDropRecord | undefined;
  try {
    if (o.drop !== undefined) {
      const share = (o.drop as Record<string, unknown> | null)?.['share'];
      drop = { ...checkDrop(o.drop), ...(typeof share === 'string' && /^[0-9]{1,20}$/.test(share) && { share }) };
    }
  } catch {
    drop = undefined;
  }
  return { id: o.id, secret: o.secret as string, ...(drop && { drop }) };
}

function json(v: CommunityValue | undefined): Record<string, unknown> | null {
  if (typeof v !== 'string') return null;
  try {
    const o = JSON.parse(v) as unknown;
    return typeof o === 'object' && o !== null && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

function secretOf(v: unknown): Uint8Array | null {
  if (typeof v !== 'string') return null;
  try {
    return fromB64Url(v, 'map key', 32);
  } catch {
    return null;
  }
}

/** My community entry, read defensively (a malformed record is skipped, never fatal). Null when unusable. */
export function readLocal(id: string, e: CommunityEntry): LocalCommunity | null {
  const secret = secretOf(e.secret);
  if (!str(e.creator) || !str(e.uuid) || !str(e.loc) || !secret) return null;
  const known: [number, Uint8Array][] = [];
  const ops: CommunityOp[] = [];
  const admitted: MemberRef[] = [];
  const excluded: Exclusion[] = [];
  const reverts: RevertRule[] = [];
  const moderators: MemberRef[] = [];
  const guestDone: { sid: string; at: string }[] = [];
  const claims: { k: string; s: string }[] = [];
  const tickets: { h: string; at: string; name: string }[] = [];
  for (const [k, v] of Object.entries(e)) {
    if (k.startsWith('cl:')) {
      if (typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(k.slice(3)) && /^[A-Za-z0-9_-]{86}$/.test(v)) claims.push({ k: k.slice(3), s: v });
      continue;
    }
    if (k.startsWith('pa:')) {
      const o = json(v);
      if (o && str(o.at) && /^[A-Za-z0-9_-]{22}$/.test(k.slice(3))) tickets.push({ h: k.slice(3), at: o.at, name: typeof o.name === 'string' ? o.name : '' });
      continue;
    }
    if (k.startsWith('gd:')) {
      if (typeof v === 'string' && /^[A-Za-z0-9_-]{16,32}$/.test(k.slice(3))) guestDone.push({ sid: k.slice(3), at: v });
      continue;
    }
    if (k.startsWith('k:')) {
      const s = secretOf(k.slice(2));
      if (s && typeof v === 'number') known.push([v, s]);
    } else if (k.startsWith('o:')) {
      const o = json(v);
      if (o && o.id === k.slice(2) && validOp(o)) ops.push(o as unknown as CommunityOp);
    } else if (k.startsWith('am:') || k.startsWith('mod:')) {
      const o = json(v);
      if (o && str(o.loc) && str(o.at)) (k.startsWith('am:') ? admitted : moderators).push({ key: k.slice(k.indexOf(':') + 1), loc: o.loc, at: o.at });
    } else if (k.startsWith('ax:')) {
      const o = json(v);
      if (o && str(o.at)) excluded.push({ key: k.slice(3), at: o.at, ...(str(o.lifted) && { lifted: o.lifted }) });
    } else if (k.startsWith('ar:')) {
      const o = json(v);
      if (o && str(o.key) && str(o.at)) reverts.push({ id: k.slice(3), key: o.key, ...(str(o.since) && { since: o.since }), at: o.at, ...(str(o.lifted) && { lifted: o.lifted }) });
    }
  }
  known.sort((a, b) => a[0] - b[0]);
  const keys = known.map(([, s]) => s);
  if (!keys.some((k) => toB64Url(k) === toB64Url(secret))) keys.push(secret);
  const byDate = <T extends { at: string }>(a: T, b: T) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
  ops.sort((a, b) => byDate(a, b) || (a.id < b.id ? -1 : 1));
  return {
    id,
    creator: e.creator,
    uuid: e.uuid,
    loc: e.loc,
    secret,
    keys,
    name: typeof e.name === 'string' ? e.name : '',
    pseudo: str(e.pseudo) ? e.pseudo : null,
    box: secretOf(e.box),
    hidden: e.hidden === true,
    joined: str(e.joined) ? e.joined : null,
    ops,
    admitted: admitted.sort((a, b) => byDate(a, b) || (a.key < b.key ? -1 : 1)),
    excluded: excluded.sort((a, b) => (a.key < b.key ? -1 : 1)),
    reverts: reverts.sort((a, b) => byDate(a, b) || (a.id < b.id ? -1 : 1)),
    moderators: moderators.sort((a, b) => byDate(a, b) || (a.key < b.key ? -1 : 1)),
    guest: guestOf(e.guest),
    guestsOff: e.goff === true,
    guestDone: guestDone.sort((a, b) => byDate(a, b) || (a.sid < b.sid ? -1 : 1)),
    claims: claims.sort((a, b) => (a.k < b.k ? -1 : 1)).slice(0, MAX_GUEST_CLAIMS),
    tickets,
    deleted: str(e.deleted) ? e.deleted : null,
  };
}

/** Minimal shape check of a stored operation (the full check runs on the feed I build: `parseFeed`). */
function validOp(o: Record<string, unknown>): boolean {
  if (!str(o.id) || !str(o.at) || !str(o.p) || !str(o.t)) return false;
  if (o.t === 'add') {
    try {
      checkGeometry(o.geom);
    } catch {
      return false;
    }
  }
  if (o.t === 'set' && o.f === 'geom') {
    try {
      checkGeometry(o.v);
    } catch {
      return false;
    }
  }
  return true;
}

/** Whether I publish a feed for this map: I created it, contribute, or made a decision there. */
export function publishesFeed(l: LocalCommunity, me: string): boolean {
  if (l.deleted) return false;
  return l.creator === me || l.pseudo !== null || l.ops.length > 0 || l.admitted.length > 0 || l.excluded.length > 0 || l.reverts.length > 0;
}

/** My feed for this map, from my local state. */
export function localFeed(l: LocalCommunity, me: string): CommunityFeed {
  const member: CommunityFeed['member'] = {};
  if (l.pseudo !== null) member.name = l.pseudo;
  if (l.box) member.box = formatKey('x25519', mapKeyPair(l.box).publicKey);
  if (l.guest) {
    const done = l.guestDone.slice(-MAX_GUEST_DONE).map((d) => d.sid);
    const drop = l.guest.drop ? checkDrop(l.guest.drop) : undefined; // without `share`
    member.guest = { inbox: formatKey('x25519', guestKeyPair(l.guest.secret).publicKey), ...(drop && { drop }), ...(done.length && { done }) };
  }
  if (l.claims.length && l.pseudo !== null) member.claims = l.claims;
  const feed: CommunityFeed = { map: l.uuid, creator: l.creator, member, ops: l.ops };
  const creator = l.creator === me;
  if (creator || l.admitted.length || l.excluded.length || l.reverts.length) {
    const admin: AdminDoc = { members: l.admitted, excluded: l.excluded, reverts: l.reverts };
    if (creator) {
      admin.name = l.name;
      admin.keys = l.keys.map((k) => toB64Url(k));
      admin.moderators = l.moderators;
      if (l.guestsOff) admin.guests = false;
    }
    feed.admin = admin;
  }
  return feed;
}

/** Key pairs that open this map's feeds: every map key, and my own per-map key (the creator's feed). */
export function openingKeys(l: LocalCommunity): KeyPair[] {
  const out = l.keys.map((k) => mapKeyPair(k));
  if (l.box) out.push(mapKeyPair(l.box));
  return out;
}
