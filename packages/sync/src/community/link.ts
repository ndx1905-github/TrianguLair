// SPDX-License-Identifier: MPL-2.0
/**
 * Community map links (spec "Community maps"). Two kinds, both `https://<app>/c#<base64url>`:
 *
 * 1. **Map link** (what the creator, or anyone who has it, hands out): reading the map, and
 *    asking to contribute.
 *
 *      0   1   version = 1
 *      1   1   kind = 1
 *      2   32  creator's master public key (Ed25519, the owner id)
 *      34  16  map uuid (random, chosen by the creator; with the creator key it names the map)
 *      50  32  map key: the X25519 secret key of the current invitation epoch
 *      82  …   the creator's certified read address (UTF-8, canonical https:// URL)
 *
 *    The map key is a plain direct recipient of every feed of the map (frozen `sealPack`), exactly
 *    like a link-only list key (lists.ts): whoever holds it opens the feeds, nobody else does. It
 *    lives after `#`, so it never reaches a web server (RFC 3986 §3.5).
 *
 * 2. **Join request** (what a new contributor sends back to the creator or a moderator, like the
 *    return link of an invitation):
 *
 *      0   1   version = 1
 *      1   1   kind = 2
 *      2   16  map uuid
 *      18  32  creator's master public key
 *      50  32  contributor's master public key
 *      82  16  proof: keyed BLAKE2b-128 of ("TLCJ1", map id, contributor key, address) with the map
 *              key of the epoch the contributor joined with
 *      98  …   the contributor's certified read address (where their feed is)
 *
 *    The proof shows that the contributor holds the CURRENT map key: after "New invitation link"
 *    (a new epoch), a request made with an old link is refused, so the old link no longer lets
 *    anyone join. The request carries nothing secret (the proof does not reveal the key) and
 *    nothing it could lie about usefully: the contributor's feed is read at that address and
 *    accepted only under an index signed for that key (crypto `verifyIndex`).
 */
import _sodium from 'libsodium-wrappers-sumo';
import { checkLocation, formatKey, fromB64Url, packHash, parseKey, toB64Url, type KeyPair } from '@triangulair/crypto';
import { utf8 } from '../payload.ts';
import { listKeyPair, listsReady } from '../lists.ts';

export const COMMUNITY_LINK_VERSION = 1;
const MAX_LOCATION_BYTES = 512;
const PROOF_BYTES = 16;

export interface CommunityLink {
  kind: 'map';
  creator: string;
  /** Map uuid, base64url (22 characters). */
  uuid: string;
  /** The current map key (X25519 secret key, 32 bytes). */
  secret: Uint8Array;
  location: string;
}

export interface JoinRequest {
  kind: 'join';
  uuid: string;
  creator: string;
  member: string;
  proof: Uint8Array;
  location: string;
}

export class CommunityLinkError extends Error {
  constructor(msg: string) {
    super(`community link: ${msg}`);
    this.name = 'CommunityLinkError';
  }
}

const dec = new TextDecoder('utf-8', { fatal: true });

function locBytes(location: string): Uint8Array {
  try {
    checkLocation(location);
  } catch {
    throw new CommunityLinkError('the read address must be a canonical https:// URL');
  }
  const b = utf8(location);
  if (b.length > MAX_LOCATION_BYTES) throw new CommunityLinkError('read address too long');
  return b;
}

function readLoc(rest: Uint8Array): string {
  if (rest.length === 0 || rest.length > MAX_LOCATION_BYTES) throw new CommunityLinkError('bad read address');
  try {
    const l = dec.decode(rest);
    checkLocation(l);
    return l;
  } catch {
    throw new CommunityLinkError('bad read address');
  }
}

function uuidBytes(uuid: string): Uint8Array {
  try {
    return fromB64Url(uuid, 'map uuid', 16);
  } catch {
    throw new CommunityLinkError('bad map uuid');
  }
}

export function encodeCommunityLink(l: CommunityLink | JoinRequest): Uint8Array {
  if (l.kind === 'map') {
    const loc = locBytes(l.location);
    if (!(l.secret instanceof Uint8Array) || l.secret.length !== 32) throw new CommunityLinkError('the map key must be 32 bytes');
    const out = new Uint8Array(82 + loc.length);
    out[0] = COMMUNITY_LINK_VERSION;
    out[1] = 1;
    out.set(parseKey('ed25519', l.creator, 'creator'), 2);
    out.set(uuidBytes(l.uuid), 34);
    out.set(l.secret, 50);
    out.set(loc, 82);
    return out;
  }
  const loc = locBytes(l.location);
  if (!(l.proof instanceof Uint8Array) || l.proof.length !== PROOF_BYTES) throw new CommunityLinkError('bad proof');
  const out = new Uint8Array(98 + loc.length);
  out[0] = COMMUNITY_LINK_VERSION;
  out[1] = 2;
  out.set(uuidBytes(l.uuid), 2);
  out.set(parseKey('ed25519', l.creator, 'creator'), 18);
  out.set(parseKey('ed25519', l.member, 'member'), 50);
  out.set(l.proof, 82);
  out.set(loc, 98);
  return out;
}

export function decodeCommunityLink(b: Uint8Array): CommunityLink | JoinRequest {
  if (!(b instanceof Uint8Array) || b.length < 2) throw new CommunityLinkError('too short');
  if (b[0] !== COMMUNITY_LINK_VERSION) throw new CommunityLinkError('unsupported version');
  if (b[1] === 1) {
    if (b.length < 82 + 9) throw new CommunityLinkError('too short');
    return {
      kind: 'map',
      creator: formatKey('ed25519', b.slice(2, 34)),
      uuid: toB64Url(b.slice(34, 50)),
      secret: b.slice(50, 82),
      location: readLoc(b.subarray(82)),
    };
  }
  if (b[1] === 2) {
    if (b.length < 98 + 9) throw new CommunityLinkError('too short');
    return {
      kind: 'join',
      uuid: toB64Url(b.slice(2, 18)),
      creator: formatKey('ed25519', b.slice(18, 50)),
      member: formatKey('ed25519', b.slice(50, 82)),
      proof: b.slice(82, 98),
      location: readLoc(b.subarray(98)),
    };
  }
  throw new CommunityLinkError('unknown kind');
}

/** The base64url fragment (what follows `https://<app>/c#`). */
export function communityLinkFragment(l: CommunityLink | JoinRequest): string {
  return toB64Url(encodeCommunityLink(l));
}

export function parseCommunityFragment(fragment: string): CommunityLink | JoinRequest {
  if (typeof fragment !== 'string' || fragment.length === 0 || fragment.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(fragment)) {
    throw new CommunityLinkError('bad fragment');
  }
  let bytes: Uint8Array;
  try {
    bytes = fromB64Url(fragment, 'community link');
  } catch {
    throw new CommunityLinkError('bad fragment');
  }
  return decodeCommunityLink(bytes);
}

/**
 * The local id of a community map: `community:` + 22 characters of BLAKE2b over the creator and the
 * map uuid. It does not depend on the map key nor on the creator's address, so a new invitation
 * link or a storage move keeps the same map. It is the "owner" of the map's places in my cache.
 */
export function communityIdOf(creator: string, uuid: string): string {
  return `community:${packHash(utf8(`community\n${creator}\n${uuid}`)).slice(7, 29)}`;
}

export const isCommunityId = (s: string): boolean => /^community:[A-Za-z0-9_-]{22}$/.test(s);

/**
 * The owner id of one contributor's reviews in my cache: `<map id>~<12 characters of BLAKE2b of
 * their key>`. Their reviews show under their pseudonym, like friends' comments; the app treats
 * them as part of the map (one entry in "Whose places", `communityOfOwner`).
 */
export function communityMemberOwner(mapId: string, member: string): string {
  return `${mapId}~${packHash(utf8(`member\n${member}`)).slice(7, 19)}`;
}

/** The map an owner id belongs to (the map itself or one of its contributors), or null. */
export function communityOfOwner(owner: string): string | null {
  const m = /^(community:[A-Za-z0-9_-]{22})(~[A-Za-z0-9_-]{12})?$/.exec(owner);
  return m ? m[1]! : null;
}

/** Whether this owner id is a contributor of a community map (not the map itself). */
export const isCommunityMemberOwner = (owner: string): boolean => /^community:[A-Za-z0-9_-]{22}~[A-Za-z0-9_-]{12}$/.test(owner);

/** The X25519 key pair of a map key (call `await communityReady()` first). */
export function mapKeyPair(secret: Uint8Array): KeyPair {
  return listKeyPair(secret);
}

export const communityReady = listsReady;

/** The join proof for a contributor (see the module comment). */
export function joinProof(secret: Uint8Array, mapId: string, member: string, location: string): Uint8Array {
  if (secret.length !== 32) throw new CommunityLinkError('the map key must be 32 bytes');
  return _sodium.crypto_generichash(PROOF_BYTES, utf8(`TLCJ1\n${mapId}\n${member}\n${location}`), secret);
}

/** Whether a join request was made with this map key (constant-time comparison). */
export function checkJoinProof(req: JoinRequest, secret: Uint8Array): boolean {
  const want = joinProof(secret, communityIdOf(req.creator, req.uuid), req.member, req.location);
  return want.length === req.proof.length && _sodium.memcmp(want, req.proof);
}
