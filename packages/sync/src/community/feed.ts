// SPDX-License-Identifier: MPL-2.0
/**
 * One contributor's feed of a community map (payload kind 6, `community`): the whole list of their
 * contributions (an operation log), their pseudonym, and for the creator and moderators their
 * moderation decisions. It is sealed with the frozen `sealPack` to the map key (and, for the
 * creator, to every contributor's own per-map key, so that they learn a new map key) and listed in
 * the contributor's own signed index: the index signature (by a device certified by their master
 * key) and the pack's hash in it are what sign every operation of the feed. A pack is bound to its
 * owner (crypto: the owner key is part of the authenticated data), so nobody can republish someone
 * else's feed under their own name.
 *
 * Body (JSON, in its written form like every payload):
 *
 *   {"triangulair":{"kind":"community","version":1},"map":"<uuid>","creator":"ed25519:…",
 *    "member":{"name":"Alice","box":"x25519:…"},
 *    "ops":[{"id":"…","at":"2026-12-01T10:00:00.000Z","t":"add","p":"local:…","name":"…",
 *            "geom":{"type":"Point","coordinates":[4.83,45.76]},"cat":"amenity=restaurant"}, …],
 *    "admin":{…}}
 *
 * Operations (`t`), each with a unique `id`, its date `at` (claimed by the author) and the place
 * `p` (a `local:` place id drawn by whoever added the place):
 *
 * - `add`: a new place: `name`, `geom` (a valid GeoJSON geometry), optional `cat` (OSM category),
 *   `osm` (an OSM place id it is linked to), `kind: "zone"`.
 * - `set`: one field of the place: `f` = `name` | `geom` | `cat` | `osm`, `v` the new value (`null`
 *   removes `cat` or `osm`).
 * - `tag`: a tag of the place, `on` true or false (`tag`: name, colour, icon, parent).
 * - `review`: my comment (`comment`, `lang`) on the place (a `rating` of earlier versions is read and
 *   ignored, never written since 0.9.0-beta.49); a review
 *   without either removes mine.
 *
 * `admin` (creator and moderators; module merge.ts says whose counts):
 *
 *   {"name":"…","keys":["<map key>",…],"moderators":[{"key","loc","at"}],   ← creator only
 *    "members":[{"key","loc","at"}],                                         ← admitted contributors
 *    "excluded":[{"key","at","lifted"?}],
 *    "reverts":[{"id","key","since"?,"at","lifted"?}]}
 *
 * `keys` are every map key so far, oldest first, the last one current: whoever can open the
 * creator's feed (holders of the current key, and contributors through their own key) can read
 * feeds still sealed to an older key.
 *
 * **Suggestions without an account** (minor 1, 0.9.0-beta.50; module guest.ts): the creator and
 * each moderator may publish `member.guest` = {"inbox":"x25519:…","drop":{…},"done":["<sid>",…]}:
 * the public key a visitor seals a suggestion to, the drop where it is uploaded (a Nextcloud
 * upload-only share or an S3 POST policy of `inbox/<id>/` on their own storage), and the
 * suggestions they already processed (accepted or refused). The creator's `admin.guests: false`
 * turns the feature off for the whole map. An `add` or `review` accepted from such a suggestion
 * carries `g`: the visitor's pseudonym (self-declared); it is published by the moderator's feed.
 *
 * **What a contribution says** (minor 2, the release after 0.9.0-beta.53): an `add` may carry `url` (a link to the
 * place: its website, a Google Maps or OpenStreetMap address; http or https) and `status` (`temp`:
 * temporarily closed, `closed`: closed for good, as in the app's existence rules); a `review` may
 * carry `fav`: the contributor's own opinion, `love` (coup de cœur, the app's ♥) or `try` (to test,
 * the app's "Not tested yet"), mutually exclusive, one per contributor (a review with `fav` and no
 * comment is a review). A new operation `info` changes `url` or `status` later (`f`, `v`; `null`
 * removes it). Earlier readers ignore the new fields and skip `info` (a higher minor is read
 * leniently), so they see the map as before.
 *
 * **Claims** (minor 3, 0.9.0-beta.54): such an operation also carries `gk`, a claim key derived from
 * the suggestion's token; the visitor, once they have an account, publishes `member.claims` =
 * [{"k": gk, "s": signature}] in their own feed, and readers attribute those operations to them
 * (guest.ts `signGuestClaim`, merge.ts).
 *
 * **Translations of a review** (minor 4, after 0.9.0-beta.60): a `review` with a comment may carry
 * `tr` = {"<language>": "<text>", …}: the author's versions of the comment in other languages (at
 * most 6, each at most 5,000 characters, like a place's `comment_tr`), and `tra` = ["<language>",
 * …]: those of them made automatically by the author's device (readers show "Translated
 * automatically · Show original"). The comment itself is unchanged. Earlier readers ignore both
 * (a higher minor is read leniently) and show the original.
 *
 * A new operation `tr` (minor 4) lets any contributor publish an automatic translation of someone
 * else's review in the map's own data, readable by exactly the map's readers: `p`, `of` (the
 * review's author key; `g`: the visitor's pseudonym for an accepted suggestion), `src` (the hash of
 * the comment it translates: `reviewSrc`), `lang`, `text`. Readers attach it to that review only
 * while its comment still has that hash, and never over a version of the review's author.
 *
 * **Tombstone** (minor 2): when the creator deletes the map, their feed for it is replaced by
 *
 *   {"triangulair":{"kind":"community","version":1,"minor":2},"map":"<uuid>","creator":"ed25519:…",
 *    "member":{},"ops":[],"deleted":"<ISO date>"}
 *
 * sealed to every map key so far and listed in the creator's signed index like any feed, so it is
 * signed by the creator's identity (a device certified by their master key) exactly as the manifest
 * was. Readers honour `deleted` only in the creator's own feed, read from the creator's index
 * verified for the creator's key: a contributor's feed claiming it, or an index signed by anyone
 * else, is not a deletion. A missing index or a missing manifest is never a deletion either.
 *
 * Readers refuse a body that breaks any rule below (strict, like places payloads), unless it
 * declares a higher `minor` than theirs, in which case unknown fields are ignored.
 */
import { assertValidGeometry, cleanCommentTr, isLocalPlaceId, normalizeLangTag, parseOsmPlaceId, type PlaceGeometry } from '@triangulair/data';
import { packHash, parseKey } from '@triangulair/crypto';
import { PayloadError } from '../errors.ts';
import { COLOR_RE, ICON_RE, MAX_FUTURE_MS } from '../features.ts';
import { parseJsonBody, utf8 } from '../payload.ts';
import { ListLinkError } from '../lists.ts';
import { checkDrop, type DropTarget } from '../personal-links.ts';

export const COMMUNITY_VERSION = 1;
/**
 * 1 (0.9.0-beta.50): `member.guest`, `admin.guests` and the `g` of accepted suggestions without an account.
 * 2 (the release after 0.9.0-beta.53): `url` and `status` of `add`, the `info` operation, `fav` of `review`; a tombstone.
 * 3 (same release): the `gk` of accepted suggestions and `member.claims` (guest.ts, claims).
 */
export const COMMUNITY_MINOR = 4;
/** Minor of a tombstone (`deleted`, the map was deleted by its creator; same release as minor 2). */
export const COMMUNITY_TOMBSTONE_MINOR = 2;
/** Claims of accepted suggestions in one feed (`member.claims`, minor 3). */
export const MAX_GUEST_CLAIMS = 200;
const B64_43 = /^[A-Za-z0-9_-]{43}$/;
const B64_86 = /^[A-Za-z0-9_-]{86}$/;
export const COMMUNITY_FAVS = ['love', 'try'] as const;
export type CommunityFav = (typeof COMMUNITY_FAVS)[number];
export const COMMUNITY_STATUSES = ['temp', 'closed'] as const;
export type CommunityStatus = (typeof COMMUNITY_STATUSES)[number];
export const MAX_COMMUNITY_URL_CHARS = 500;
/** A link to a place as feeds take it (http or https, one line, bounded), else null. */
export function communityUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > MAX_COMMUNITY_URL_CHARS || !/^https?:\/\/[^\s]+$/i.test(s) || CONTROL_RE.test(s)) return null;
  return s;
}
/** Processed suggestions without an account kept in a feed (the newest). */
export const MAX_GUEST_DONE = 200;
const SID_RE = /^[A-Za-z0-9_-]{16,32}$/;
/** Operations in one feed (a contributor who needs more starts losing their oldest reviews: see the README). */
export const MAX_FEED_OPS = 5000;
export const MAX_ADMIN_ENTRIES = 2000;
export const MAX_MAP_KEYS = 64;
export const MAX_PSEUDONYM_CHARS = 60;
export const MAX_MAP_NAME_CHARS = 120;
export const MAX_COMMUNITY_COMMENT_CHARS = 5000;
const MAX_POSITIONS = 20_000;

export interface CommunityTag {
  name: string;
  color?: string;
  icon?: string;
  parent?: string;
}

interface OpBase {
  id: string;
  at: string;
  p: string;
}
export type CommunityOp =
  | (OpBase & { t: 'add'; name: string; geom: PlaceGeometry; cat?: string; osm?: string; kind?: 'zone'; g?: string; gk?: string; url?: string; status?: CommunityStatus })
  | (OpBase & { t: 'set'; f: 'name'; v: string })
  | (OpBase & { t: 'set'; f: 'geom'; v: PlaceGeometry })
  | (OpBase & { t: 'set'; f: 'cat' | 'osm'; v: string | null })
  | (OpBase & { t: 'tag'; tag: CommunityTag; on: boolean })
  | (OpBase & { t: 'info'; f: 'url'; v: string | null })
  | (OpBase & { t: 'info'; f: 'status'; v: CommunityStatus | null })
  | (OpBase & { t: 'review'; comment?: string; lang?: string; g?: string; gk?: string; fav?: CommunityFav; tr?: Record<string, string>; tra?: string[] })
  | (OpBase & { t: 'tr'; of: string; g?: string; src: string; lang: string; text: string });

/** A claim of an accepted suggestion (guest.ts). */
export interface GuestClaim {
  k: string;
  s: string;
}

export interface MemberRef {
  key: string;
  loc: string;
  at: string;
}
export interface Exclusion {
  key: string;
  at: string;
  lifted?: string;
}
export interface RevertRule {
  id: string;
  key: string;
  /** Contributions dated at or after this date; absent: all of them. */
  since?: string;
  at: string;
  lifted?: string;
}
export interface AdminDoc {
  name?: string;
  keys?: string[];
  moderators?: MemberRef[];
  members: MemberRef[];
  excluded: Exclusion[];
  reverts: RevertRule[];
  /** Creator only: false turns suggestions without an account off for the map (absent: on). */
  guests?: false;
}

/** Where a visitor without an account sends a suggestion to this member (creator or moderator). */
export interface GuestInbox {
  inbox: string;
  drop?: DropTarget;
  done?: string[];
}

export interface CommunityFeed {
  map: string;
  creator: string;
  member: { name?: string; box?: string; guest?: GuestInbox; claims?: GuestClaim[] };
  ops: CommunityOp[];
  admin?: AdminDoc;
  /** Tombstone: the creator deleted the map (ISO date). Only counts in the creator's own feed. */
  deleted?: string;
}

// ------------------------------------------------------------------ writing

/** The body of a feed, in its written form (fixed key order; what readers check). */
export function feedBody(f: CommunityFeed): Uint8Array {
  if (f.deleted !== undefined) {
    return utf8(JSON.stringify({ triangulair: { kind: 'community', version: COMMUNITY_VERSION, minor: COMMUNITY_TOMBSTONE_MINOR }, map: f.map, creator: f.creator, member: {}, ops: [], deleted: f.deleted }));
  }
  const member: Record<string, unknown> = {};
  if (f.member.name !== undefined) member.name = cleanLine(f.member.name, MAX_PSEUDONYM_CHARS);
  if (f.member.box !== undefined) member.box = f.member.box;
  if (f.member.guest) {
    const g = f.member.guest;
    member.guest = { inbox: g.inbox, ...(g.drop && { drop: g.drop }), ...(g.done?.length && { done: g.done.slice(-MAX_GUEST_DONE) }) };
  }
  if (f.member.claims?.length) member.claims = f.member.claims.slice(0, MAX_GUEST_CLAIMS).map((c) => ({ k: c.k, s: c.s }));
  const doc: Record<string, unknown> = {
    triangulair: { kind: 'community', version: COMMUNITY_VERSION, minor: COMMUNITY_MINOR },
    map: f.map,
    creator: f.creator,
    member,
    ops: f.ops.map(opOut),
  };
  if (f.admin) doc.admin = adminOut(f.admin);
  return utf8(JSON.stringify(doc));
}

function opOut(o: CommunityOp): Record<string, unknown> {
  const base = { id: o.id, at: o.at, t: o.t, p: o.p };
  switch (o.t) {
    case 'add':
      return { ...base, name: cleanLine(o.name, 500), geom: o.geom, ...(o.cat && { cat: cleanLine(o.cat, 200) }), ...(o.osm && { osm: o.osm }), ...(o.kind === 'zone' && { kind: 'zone' }), ...(o.g && { g: cleanLine(o.g, MAX_PSEUDONYM_CHARS) }), ...(o.g && o.gk && { gk: o.gk }), ...(communityUrl(o.url) && { url: communityUrl(o.url) }), ...(o.status && COMMUNITY_STATUSES.includes(o.status) && { status: o.status }) };
    case 'info':
      return { ...base, f: o.f, v: o.v === null ? null : o.f === 'url' ? communityUrl(o.v) : o.v };
    case 'set':
      return { ...base, f: o.f, v: typeof o.v === 'string' ? cleanLine(o.v, o.f === 'name' ? 500 : 200) : o.v };
    case 'tag':
      return { ...base, tag: tagOut(o.tag), on: o.on };
    case 'tr':
      return { ...base, of: o.of, ...(o.g && { g: cleanLine(o.g, MAX_PSEUDONYM_CHARS) }), src: o.src, lang: o.lang, text: cleanText(o.text, 5000) };
    case 'review':
      return {
        ...base,
        ...(o.comment && { comment: cleanText(o.comment, MAX_COMMUNITY_COMMENT_CHARS) }),
        ...(o.comment && o.lang && { lang: o.lang }),
        ...(o.g && { g: cleanLine(o.g, MAX_PSEUDONYM_CHARS) }),
        ...(o.g && o.gk && { gk: o.gk }),
        ...(o.fav && COMMUNITY_FAVS.includes(o.fav) && { fav: o.fav }),
        ...reviewTrOut(o),
      };
  }
}

/** A review's versions in other languages as written (minor 4): only with a comment, `tra` within `tr`. */
function reviewTrOut(o: { comment?: string; tr?: Record<string, string>; tra?: string[] }): { tr?: Record<string, string>; tra?: string[] } {
  if (!o.comment || !o.tr) return {};
  const tr = cleanCommentTr(o.tr);
  if (!Object.keys(tr).length) return {};
  const tra = [...new Set((o.tra ?? []).map((l) => normalizeLangTag(l)).filter((l): l is string => !!l && l in tr))].sort();
  return { tr, ...(tra.length && { tra }) };
}

function tagOut(t: CommunityTag): CommunityTag {
  return {
    name: cleanLine(t.name, 100),
    ...(t.color !== undefined && COLOR_RE.test(t.color) && { color: t.color }),
    ...(t.icon !== undefined && ICON_RE.test(t.icon) && { icon: t.icon }),
    ...(t.parent !== undefined && { parent: cleanLine(t.parent, 100) }),
  };
}

function adminOut(a: AdminDoc): Record<string, unknown> {
  const ref = (m: MemberRef) => ({ key: m.key, loc: m.loc, at: m.at });
  return {
    ...(a.name !== undefined && { name: cleanLine(a.name, MAX_MAP_NAME_CHARS) }),
    ...(a.keys && { keys: a.keys }),
    ...(a.moderators && { moderators: a.moderators.map(ref) }),
    members: a.members.map(ref),
    excluded: a.excluded.map((x) => ({ key: x.key, at: x.at, ...(x.lifted && { lifted: x.lifted }) })),
    reverts: a.reverts.map((r) => ({ id: r.id, key: r.key, ...(r.since && { since: r.since }), at: r.at, ...(r.lifted && { lifted: r.lifted }) })),
    ...(a.guests === false && { guests: false }),
  };
}

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
// eslint-disable-next-line no-control-regex
const LINE_RE = /[\t\n\r]/;

/** What readers accept in a one-line string: no controls, no line breaks, bounded. */
export function cleanLine(v: string, max: number): string {
  const s = v.replace(new RegExp(CONTROL_RE.source, 'g'), '').replace(new RegExp(LINE_RE.source, 'g'), ' ');
  return s.length > max ? s.slice(0, max) : s;
}
export function cleanText(v: string, max: number): string {
  const s = v.replace(new RegExp(CONTROL_RE.source, 'g'), '');
  return s.length > max ? s.slice(0, max) : s;
}

// ------------------------------------------------------------------ reading

function fail(msg: string): never {
  throw new PayloadError(`community: ${msg}`);
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
function str(v: unknown, max: number, what: string, multiline = false): string {
  if (typeof v !== 'string' || v.length > max) fail(`${what} must be a string of at most ${max} characters`);
  if (CONTROL_RE.test(v) || (!multiline && LINE_RE.test(v))) fail(`${what} contains control or bidirectional override characters`);
  return v;
}
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function date(v: unknown, what: string): string {
  if (typeof v !== 'string' || !ISO_RE.test(v) || !Number.isFinite(Date.parse(v))) fail(`${what} must be an ISO-8601 UTC date with milliseconds`);
  return v;
}
const OP_ID_RE = /^[A-Za-z0-9_-]{8,32}$/;
function keyOf(v: unknown, what: string): string {
  if (typeof v !== 'string') fail(`${what} must be a key`);
  try {
    parseKey('ed25519', v, what);
  } catch {
    fail(`${what} must be an ed25519 key`);
  }
  return v;
}
function locOf(v: unknown): string {
  const s = str(v, 512, 'loc');
  if (!/^https:\/\/[^\s]+$/.test(s)) fail('loc must be an https:// address');
  return s;
}
function keys(o: Record<string, unknown>, allowed: readonly string[], lenient: boolean, what: string): void {
  if (lenient) return;
  for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(`unknown field ${what}${k}`);
}
const DEPTH: Record<string, number> = { Point: 0, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };
function countPositions(c: unknown, depth: number): number {
  if (!Array.isArray(c)) fail('bad coordinates');
  if (depth === 0) {
    if (c.length < 2 || c.length > 3 || !c.every((x) => typeof x === 'number' && Number.isFinite(x))) fail('bad position');
    return 1;
  }
  let n = 0;
  for (const x of c) n += countPositions(x, depth - 1);
  return n;
}
/** A valid geometry (the data package's rule: a place value always has one). */
export function checkGeometry(g: unknown): PlaceGeometry {
  if (!isObj(g) || typeof g.type !== 'string' || !(g.type in DEPTH)) fail('unsupported geometry');
  for (const k of Object.keys(g)) if (k !== 'type' && k !== 'coordinates') fail('unknown geometry field');
  if (countPositions(g.coordinates, DEPTH[g.type]!) > MAX_POSITIONS) fail('geometry too large');
  try {
    assertValidGeometry(g as unknown as PlaceGeometry);
  } catch {
    fail('invalid geometry');
  }
  return g as unknown as PlaceGeometry;
}
function placeId(v: unknown): string {
  const s = str(v, 100, 'p');
  if (!isLocalPlaceId(s)) fail('p must be a local place id');
  return s;
}
function osmId(v: unknown): string {
  const s = str(v, 100, 'osm');
  if (!parseOsmPlaceId(s)) fail('osm must be an OpenStreetMap place id');
  return s;
}
function tagOf(v: unknown, lenient: boolean): CommunityTag {
  if (!isObj(v)) fail('bad tag');
  keys(v, ['name', 'color', 'icon', 'parent'], lenient, 'tag.');
  const t: CommunityTag = { name: str(v.name, 100, 'tag name') };
  if (!t.name.trim()) fail('empty tag name');
  if (v.color !== undefined) {
    if (typeof v.color !== 'string' || !COLOR_RE.test(v.color)) fail('tag color must be #RRGGBB');
    t.color = v.color;
  }
  if (v.icon !== undefined) {
    if (typeof v.icon !== 'string' || !ICON_RE.test(v.icon)) fail('tag icon must be a symbol name');
    t.icon = v.icon;
  }
  if (v.parent !== undefined) t.parent = str(v.parent, 100, 'tag parent');
  return t;
}

function parseOp(v: unknown, lenient: boolean): CommunityOp {
  if (!isObj(v)) fail('operation expected');
  if (typeof v.id !== 'string' || !OP_ID_RE.test(v.id)) fail('bad operation id');
  const base = { id: v.id, at: date(v.at, 'at'), p: placeId(v.p) };
  switch (v.t) {
    case 'add': {
      keys(v, ['id', 'at', 't', 'p', 'name', 'geom', 'cat', 'osm', 'kind', 'g', 'gk', 'url', 'status'], lenient, 'add.');
      const name = str(v.name, 500, 'name');
      if (!name.trim()) fail('empty name');
      const o: CommunityOp = { ...base, t: 'add', name, geom: checkGeometry(v.geom) };
      if (v.cat !== undefined) o.cat = str(v.cat, 200, 'cat');
      if (v.osm !== undefined) o.osm = osmId(v.osm);
      if (v.kind !== undefined) {
        if (v.kind !== 'zone') fail('bad kind');
        o.kind = 'zone';
      }
      if (v.g !== undefined) o.g = guestName(v.g);
      if (v.gk !== undefined) o.gk = claimKey(v.gk, o.g);
      if (v.url !== undefined) o.url = urlOf(v.url);
      if (v.status !== undefined) o.status = statusOf(v.status);
      return o;
    }
    case 'info': {
      keys(v, ['id', 'at', 't', 'p', 'f', 'v'], lenient, 'info.');
      if (v.f === 'url') return { ...base, t: 'info', f: 'url', v: v.v === null ? null : urlOf(v.v) };
      if (v.f === 'status') return { ...base, t: 'info', f: 'status', v: v.v === null ? null : statusOf(v.v) };
      if (lenient) throw new UnknownOp();
      return fail('bad info field');
    }
    case 'set': {
      keys(v, ['id', 'at', 't', 'p', 'f', 'v'], lenient, 'set.');
      if (v.f === 'name') {
        const name = str(v.v, 500, 'name');
        if (!name.trim()) fail('empty name');
        return { ...base, t: 'set', f: 'name', v: name };
      }
      if (v.f === 'geom') return { ...base, t: 'set', f: 'geom', v: checkGeometry(v.v) };
      if (v.f === 'cat') return { ...base, t: 'set', f: 'cat', v: v.v === null ? null : str(v.v, 200, 'cat') };
      if (v.f === 'osm') return { ...base, t: 'set', f: 'osm', v: v.v === null ? null : osmId(v.v) };
      return fail('bad field');
    }
    case 'tag': {
      keys(v, ['id', 'at', 't', 'p', 'tag', 'on'], lenient, 'tag.');
      if (typeof v.on !== 'boolean') fail('bad on');
      return { ...base, t: 'tag', tag: tagOf(v.tag, lenient), on: v.on };
    }
    case 'tr': {
      keys(v, ['id', 'at', 't', 'p', 'of', 'g', 'src', 'lang', 'text'], lenient, 'tr.');
      const of = keyOf(v.of, 'of');
      if (typeof v.src !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(v.src)) fail('bad src');
      if (typeof v.lang !== 'string' || normalizeLangTag(v.lang) !== v.lang) fail('bad lang');
      const text = str(v.text, 5000, 'text', true);
      if (!text.trim()) fail('empty text');
      return { ...base, t: 'tr', of, ...(v.g !== undefined && { g: guestName(v.g) }), src: v.src, lang: v.lang, text };
    }
    case 'review': {
      keys(v, ['id', 'at', 't', 'p', 'comment', 'lang', 'rating', 'g', 'gk', 'fav', 'tr', 'tra'], lenient, 'review.');
      const o: CommunityOp = { ...base, t: 'review' };
      if (v.comment !== undefined) {
        o.comment = str(v.comment, MAX_COMMUNITY_COMMENT_CHARS, 'comment', true);
        if (!o.comment.trim()) fail('empty comment');
      }
      if (v.lang !== undefined) {
        if (typeof v.lang !== 'string' || normalizeLangTag(v.lang) !== v.lang || o.comment === undefined) fail('bad lang');
        o.lang = v.lang;
      }
      if (v.g !== undefined) o.g = guestName(v.g);
      if (v.gk !== undefined) o.gk = claimKey(v.gk, o.g);
      if (v.fav !== undefined) {
        if (typeof v.fav !== 'string' || !(COMMUNITY_FAVS as readonly string[]).includes(v.fav)) fail('bad fav');
        o.fav = v.fav as CommunityFav;
      }
      if (v.tr !== undefined) {
        if (!isObj(v.tr) || o.comment === undefined) fail('bad tr');
        const tr = cleanCommentTr(v.tr);
        if (Object.keys(tr).length !== Object.keys(v.tr).length || !Object.keys(v.tr).every((k) => k in tr)) fail('bad tr');
        o.tr = tr;
      }
      if (v.tra !== undefined) {
        if (!Array.isArray(v.tra) || !o.tr || v.tra.some((l) => typeof l !== 'string' || !(l in o.tr!))) fail('bad tra');
        o.tra = [...new Set(v.tra as string[])];
      }
      // `rating` (earlier versions): tolerated, ignored.
      return o;
    }
    default:
      if (lenient) throw new UnknownOp();
      return fail('unknown operation');
  }
}

class UnknownOp extends Error {}

function urlOf(v: unknown): string {
  const u = communityUrl(v);
  if (u === null || u !== v) fail('url must be an http(s) address');
  return u;
}
function statusOf(v: unknown): CommunityStatus {
  if (typeof v !== 'string' || !(COMMUNITY_STATUSES as readonly string[]).includes(v)) fail('bad status');
  return v as CommunityStatus;
}

function guestName(v: unknown): string {
  const s = str(v, MAX_PSEUDONYM_CHARS, 'g');
  if (!s.trim()) fail('empty g');
  return s;
}

function claimKey(v: unknown, g: string | undefined): string {
  if (g === undefined || typeof v !== 'string' || !B64_43.test(v)) fail('bad gk');
  return v;
}

function claimsOf(v: unknown, lenient: boolean): GuestClaim[] {
  if (!Array.isArray(v) || v.length > MAX_GUEST_CLAIMS) fail('bad claims');
  return v.map((c) => {
    if (!isObj(c)) fail('bad claim');
    keys(c, ['k', 's'], lenient, 'claims.');
    if (typeof c.k !== 'string' || !B64_43.test(c.k) || typeof c.s !== 'string' || !B64_86.test(c.s)) fail('bad claim');
    return { k: c.k, s: c.s };
  });
}

function guestOf(v: unknown, lenient: boolean): GuestInbox {
  if (!isObj(v)) fail('bad guest');
  keys(v, ['inbox', 'drop', 'done'], lenient, 'guest.');
  if (typeof v.inbox !== 'string') fail('bad guest inbox');
  try {
    parseKey('x25519', v.inbox, 'guest inbox');
  } catch {
    fail('bad guest inbox');
  }
  const g: GuestInbox = { inbox: v.inbox };
  if (v.drop !== undefined) {
    try {
      g.drop = checkDrop(v.drop);
    } catch (e) {
      if (e instanceof ListLinkError) fail('bad guest drop');
      throw e;
    }
  }
  if (v.done !== undefined) {
    if (!Array.isArray(v.done) || v.done.length > MAX_GUEST_DONE || !v.done.every((x) => typeof x === 'string' && SID_RE.test(x))) fail('bad guest done');
    g.done = v.done as string[];
  }
  return g;
}

function refs(v: unknown, what: string, lenient: boolean): MemberRef[] {
  if (!Array.isArray(v) || v.length > MAX_ADMIN_ENTRIES) fail(`${what} must be an array (bounded)`);
  return v.map((m) => {
    if (!isObj(m)) fail(`bad ${what} entry`);
    keys(m, ['key', 'loc', 'at'], lenient, `${what}.`);
    return { key: keyOf(m.key, `${what}.key`), loc: locOf(m.loc), at: date(m.at, `${what}.at`) };
  });
}

function parseAdmin(v: unknown, lenient: boolean): AdminDoc {
  if (!isObj(v)) fail('bad admin');
  keys(v, ['name', 'keys', 'moderators', 'members', 'excluded', 'reverts', 'guests'], lenient, 'admin.');
  const a: AdminDoc = { members: refs(v.members, 'members', lenient), excluded: [], reverts: [] };
  if (v.name !== undefined) a.name = str(v.name, MAX_MAP_NAME_CHARS, 'name');
  if (v.keys !== undefined) {
    if (!Array.isArray(v.keys) || v.keys.length === 0 || v.keys.length > MAX_MAP_KEYS) fail('bad keys');
    a.keys = v.keys.map((k) => {
      if (typeof k !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(k)) fail('bad map key');
      return k;
    });
  }
  if (v.moderators !== undefined) a.moderators = refs(v.moderators, 'moderators', lenient);
  if (v.guests !== undefined) {
    if (v.guests !== false) fail('bad guests');
    a.guests = false;
  }
  if (!Array.isArray(v.excluded) || v.excluded.length > MAX_ADMIN_ENTRIES) fail('bad excluded');
  a.excluded = v.excluded.map((x) => {
    if (!isObj(x)) fail('bad exclusion');
    keys(x, ['key', 'at', 'lifted'], lenient, 'excluded.');
    return { key: keyOf(x.key, 'excluded.key'), at: date(x.at, 'excluded.at'), ...(x.lifted !== undefined && { lifted: date(x.lifted, 'lifted') }) };
  });
  if (!Array.isArray(v.reverts) || v.reverts.length > MAX_ADMIN_ENTRIES) fail('bad reverts');
  a.reverts = v.reverts.map((r) => {
    if (!isObj(r)) fail('bad revert');
    keys(r, ['id', 'key', 'since', 'at', 'lifted'], lenient, 'reverts.');
    if (typeof r.id !== 'string' || !OP_ID_RE.test(r.id)) fail('bad revert id');
    return {
      id: r.id,
      key: keyOf(r.key, 'reverts.key'),
      ...(r.since !== undefined && { since: date(r.since, 'since') }),
      at: date(r.at, 'reverts.at'),
      ...(r.lifted !== undefined && { lifted: date(r.lifted, 'lifted') }),
    };
  });
  return a;
}

/** Parses and validates a feed body (strict; see the module comment). */
export function parseFeed(body: Uint8Array): CommunityFeed {
  const doc = parseJsonBody(body);
  if (!isObj(doc) || !isObj(doc.triangulair)) fail('not a TrianguLair community feed');
  const meta = doc.triangulair;
  if (meta.kind !== 'community') fail('wrong kind');
  if (meta.version !== COMMUNITY_VERSION) throw new PayloadError('community: unsupported version', true);
  const minor = meta.minor === undefined ? 0 : meta.minor;
  if (typeof minor !== 'number' || !Number.isSafeInteger(minor) || minor < 0) fail('bad minor');
  const lenient = minor > COMMUNITY_MINOR;
  keys(doc, ['triangulair', 'map', 'creator', 'member', 'ops', 'admin', 'deleted'], lenient, '');
  keys(meta, ['kind', 'version', 'minor'], lenient, 'triangulair.');
  if (typeof doc.map !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(doc.map)) fail('bad map');
  const creator = keyOf(doc.creator, 'creator');
  if (!isObj(doc.member)) fail('bad member');
  keys(doc.member, ['name', 'box', 'guest', 'claims'], lenient, 'member.');
  const member: CommunityFeed['member'] = {};
  if (doc.member.name !== undefined) member.name = str(doc.member.name, MAX_PSEUDONYM_CHARS, 'pseudonym');
  if (doc.member.box !== undefined) {
    if (typeof doc.member.box !== 'string') fail('bad box key');
    try {
      parseKey('x25519', doc.member.box, 'box');
    } catch {
      fail('bad box key');
    }
    member.box = doc.member.box;
  }
  if (doc.member.guest !== undefined) member.guest = guestOf(doc.member.guest, lenient);
  if (doc.member.claims !== undefined) member.claims = claimsOf(doc.member.claims, lenient);
  if (!Array.isArray(doc.ops) || doc.ops.length > MAX_FEED_OPS) fail('ops must be an array (bounded)');
  const ops: CommunityOp[] = [];
  const seen = new Set<string>();
  for (const v of doc.ops) {
    let o: CommunityOp;
    try {
      o = parseOp(v, lenient);
    } catch (e) {
      if (e instanceof UnknownOp) continue;
      throw e;
    }
    if (seen.has(o.id)) fail('duplicate operation id');
    seen.add(o.id);
    ops.push(o);
  }
  const feed: CommunityFeed = { map: doc.map, creator, member, ops };
  if (doc.admin !== undefined) feed.admin = parseAdmin(doc.admin, lenient);
  if (doc.deleted !== undefined) {
    // A tombstone carries nothing else (no operations, no administration).
    if (ops.length || feed.admin) fail('a tombstone carries no operations');
    feed.deleted = date(doc.deleted, 'deleted');
  }
  return feed;
}

/** Operations dated more than this far ahead are left out until then (they would win every edit). */
export const FUTURE_OP_MS = MAX_FUTURE_MS;

/** The hash a `tr` operation names: of the review's comment (NFC, trimmed), 22 characters. */
export function reviewSrc(comment: string): string {
  return packHash(utf8(comment.normalize('NFC').trim())).replace(/^b2b256:/, '').slice(0, 22);
}
