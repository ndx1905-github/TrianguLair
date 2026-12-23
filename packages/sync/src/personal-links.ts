// SPDX-License-Identifier: MPL-2.0
/**
 * Personal links of a link-only list (spec "Personal links and suggestions"): one link per
 * recipient ("Léa's link"), for people without an account who only view the list on the web page,
 * each revocable on its own, and each with a small write capability into an inbox so that its
 * holder can suggest a place or a comment.
 *
 * **Reading.** Each personal link has its own random X25519 key pair; its secret key travels in
 * the link after the `#`, like the single link of a link-only list (lists.ts). The list's packs
 * (definition and places, a batch key per pack: the list's content key) are sealed to me, to the
 * list's legacy link key when it has one, and to the public key of every live personal link: the
 * content key is wrapped once per link, with the frozen pack format (`sealPack`, direct recipients,
 * never a group). Revoking one link removes its wrap: the next publication seals new packs (new
 * batch keys: the content key is rotated) to the links that remain, and deletes the old files. The
 * remaining links keep working without any action (their own key did not change); the revoked one
 * keeps only what its holder already downloaded, and then sees "This link no longer works".
 *
 * **Suggestions.** Each link also has an inbox key pair whose secret key only my devices hold (in
 * my vault); its public key is in the link. A suggestion (a place or a comment, at most
 * MAX_SUGGESTION_BYTES of JSON, padded) is a libsodium sealed box (`crypto_box_seal`) to that key:
 * its sender cannot read it back, nor read anyone else's. Where it goes:
 *
 * - a *drop* named in the link: a Nextcloud upload-only public share of the link's inbox folder
 *   (`PUT <drop>/<name>`), or an S3 presigned POST policy restricted to the link's inbox prefix
 *   and to DROP_MAX_BYTES (`s3DropPolicy`);
 * - otherwise, or when that upload fails, a *suggestion link* `https://<app>/s#<sealed>` that the
 *   viewer sends me; opening it on one of my devices stores it in the same inbox on my storage.
 *
 * Nothing enters my list without my action: my app reads every live link's inbox at the next sync
 * (`inbox/<link id>/`), opens what it can, and shows the suggestions until I add or refuse them;
 * each processed file is deleted. At most MAX_INBOX_FILES files per inbox are read per pass.
 *
 * **Personal link bytes** (version 1), then base64url after `https://<app>/v#p.`:
 *
 *   0   1   version = 1
 *   1   32  author's master public key (Ed25519)
 *   33  32  the link's X25519 secret key (reads the list's packs)
 *   65  32  the link's inbox public key (X25519, sealed suggestions)
 *   97  2   length of the read address (u16, big endian), then the address (an https:// URL)
 *   …   2   length of the drop (u16, 0: none), then the drop as JSON (`DropTarget`)
 */
import _sodium from 'libsodium-wrappers-sumo';
import { checkLocation, formatKey, fromB64Url, parseKey, toB64Url, type KeyPair } from '@triangulair/crypto';
import { ListLinkError, listKeyPair, type ListLink } from './lists.ts';
import { utf8 } from './payload.ts';

export const PERSONAL_LINK_VERSION = 1;
/** The page fragment of a personal link starts with this (base64url has no `.`). */
export const PERSONAL_PREFIX = 'p.';
/** Live personal links per list (each is a wrap in every pack of the list). */
export const MAX_PERSONAL_LINKS = 50;
export const MAX_LINK_NAME = 80;
/** A suggestion's JSON, before padding and sealing. */
export const MAX_SUGGESTION_BYTES = 4096;
/** A sealed suggestion: the padded JSON plus the sealed box overhead (48 bytes). */
export const MAX_SEALED_BYTES = MAX_SUGGESTION_BYTES + 48;
/** The size cap of a drop (S3 policy, Nextcloud app): a sealed suggestion fits with room to spare. */
export const DROP_MAX_BYTES = 8192;
/** Files read per inbox and pass; the Nextcloud app refuses uploads beyond it. */
export const MAX_INBOX_FILES = 50;
export const INBOX_DIR = 'inbox';
const PAD = 256;
const MAX_LOCATION_BYTES = 512;
const MAX_DROP_BYTES = 1024;
const SUGGESTION_LINK_VERSION = 1;
const LINK_ID_RE = /^[A-Za-z0-9_-]{8,32}$/;
const FILE_RE = /^[A-Za-z0-9_-]{8,64}\.tls$/;
/** A drop's password: printable ASCII without spaces (made by the owner's app, `makeDrop`). */
const DROP_PASSWORD_RE = /^[\x21-\x7e]{8,128}$/;

/** Where a personal link's holder uploads suggestions. */
export type DropTarget =
  | {
      kind: 'webdav';
      url: string;
      /**
       * The link's password, when the storage requires one on public links (a Nextcloud whose
       * administrator enforces link passwords): random, made by the owner's app, sent as Basic auth
       * (`<share token>:<password>`). Readers of older versions ignore it (their upload is refused,
       * they fall back to the suggestion link).
       */
      password?: string;
    }
  | {
      kind: 's3';
      /** The bucket's URL (the form is POSTed there). */
      url: string;
      bucket: string;
      /** Key prefix the policy allows (ends with `/`). */
      key: string;
      credential: string;
      date: string;
      expiration: string;
      max: number;
      signature: string;
    };

export interface PersonalLink {
  owner: string;
  location: string;
  secret: Uint8Array;
  inbox: Uint8Array;
  drop?: DropTarget;
}

export const isLinkId = (s: unknown): s is string => typeof s === 'string' && LINK_ID_RE.test(s);
export const isInboxFile = (s: string): boolean => FILE_RE.test(s);
export const inboxPrefix = (linkId: string): string => `${INBOX_DIR}/${linkId}/`;

function sodium(): typeof _sodium {
  if (typeof (_sodium as { crypto_box_seal?: unknown }).crypto_box_seal !== 'function') throw new Error('personal links: call `await listsReady()` first');
  return _sodium;
}

function randomB64(bytes: number): string {
  return toB64Url(sodium().randombytes_buf(bytes));
}

/** A new link id (also the inbox folder's name). */
export function newLinkId(): string {
  return randomB64(9);
}

/** A new suggestion file name. */
export function newInboxFile(now = Date.now()): string {
  return `${now.toString(36)}-${randomB64(9)}.tls`;
}

function checkUrl(u: unknown, what: string): string {
  if (typeof u !== 'string' || u.length > 600) throw new ListLinkError(`bad ${what}`);
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    throw new ListLinkError(`bad ${what}`);
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.hash) throw new ListLinkError(`bad ${what}`);
  return url.href;
}

/** A drop as found in a link or a vault entry, checked (throws ListLinkError). */
export function checkDrop(d: unknown): DropTarget {
  const x = d as Record<string, unknown> | null;
  if (!x || typeof x !== 'object') throw new ListLinkError('bad drop');
  if (x['kind'] === 'webdav') {
    const url = checkUrl(x['url'], 'drop');
    if (!url.endsWith('/')) throw new ListLinkError('bad drop');
    const pw = x['password'];
    if (pw !== undefined && (typeof pw !== 'string' || !DROP_PASSWORD_RE.test(pw))) throw new ListLinkError('bad drop password');
    return { kind: 'webdav', url, ...(typeof pw === 'string' && { password: pw }) };
  }
  if (x['kind'] === 's3') {
    const s = (k: string, re: RegExp) => {
      const v = x[k];
      if (typeof v !== 'string' || !re.test(v)) throw new ListLinkError(`bad drop ${k}`);
      return v;
    };
    const max = x['max'];
    if (!Number.isSafeInteger(max) || (max as number) < 1 || (max as number) > DROP_MAX_BYTES) throw new ListLinkError('bad drop max');
    return {
      kind: 's3',
      url: checkUrl(x['url'], 'drop'),
      bucket: s('bucket', /^[A-Za-z0-9._-]{1,255}$/),
      key: s('key', /^[A-Za-z0-9!_.*'()/-]{1,300}\/$/),
      credential: s('credential', /^[A-Za-z0-9+=_.\/-]{1,200}\/\d{8}\/[A-Za-z0-9-]{1,40}\/s3\/aws4_request$/),
      date: s('date', /^\d{8}T\d{6}Z$/),
      expiration: s('expiration', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/),
      max: max as number,
      signature: s('signature', /^[0-9a-f]{64}$/),
    };
  }
  throw new ListLinkError('unknown drop');
}

// ------------------------------------------------------------------ the link

export function encodePersonalLink(l: PersonalLink): Uint8Array {
  const owner = parseKey('ed25519', l.owner, 'personal link owner');
  try {
    checkLocation(l.location);
  } catch {
    throw new ListLinkError('the read address must be a canonical https:// URL');
  }
  if (!(l.secret instanceof Uint8Array) || l.secret.length !== 32 || !(l.inbox instanceof Uint8Array) || l.inbox.length !== 32) throw new ListLinkError('keys must be 32 bytes');
  const loc = utf8(l.location);
  if (loc.length > MAX_LOCATION_BYTES) throw new ListLinkError('read address too long');
  const drop = l.drop ? utf8(JSON.stringify(checkDrop(l.drop))) : new Uint8Array(0);
  if (drop.length > MAX_DROP_BYTES) throw new ListLinkError('drop too long');
  const out = new Uint8Array(97 + 2 + loc.length + 2 + drop.length);
  out[0] = PERSONAL_LINK_VERSION;
  out.set(owner, 1);
  out.set(l.secret, 33);
  out.set(l.inbox, 65);
  let o = 97;
  out[o++] = loc.length >> 8;
  out[o++] = loc.length & 255;
  out.set(loc, o);
  o += loc.length;
  out[o++] = drop.length >> 8;
  out[o++] = drop.length & 255;
  out.set(drop, o);
  return out;
}

const dec = new TextDecoder('utf-8', { fatal: true });

export function decodePersonalLink(b: Uint8Array): PersonalLink {
  if (!(b instanceof Uint8Array) || b.length < 97 + 2 + 9 + 2) throw new ListLinkError('too short');
  if (b[0] !== PERSONAL_LINK_VERSION) throw new ListLinkError('unsupported version');
  const owner = formatKey('ed25519', b.slice(1, 33));
  const secret = b.slice(33, 65);
  const inbox = b.slice(65, 97);
  const n = (b[97]! << 8) | b[98]!;
  if (n < 9 || n > MAX_LOCATION_BYTES || b.length < 99 + n + 2) throw new ListLinkError('bad read address');
  let location: string;
  try {
    location = dec.decode(b.subarray(99, 99 + n));
    checkLocation(location);
  } catch {
    throw new ListLinkError('bad read address');
  }
  let o = 99 + n;
  const m = (b[o]! << 8) | b[o + 1]!;
  o += 2;
  if (m > MAX_DROP_BYTES || b.length !== o + m) throw new ListLinkError('bad drop');
  let drop: DropTarget | undefined;
  if (m) {
    let raw: unknown;
    try {
      raw = JSON.parse(dec.decode(b.subarray(o, o + m)));
    } catch {
      throw new ListLinkError('bad drop');
    }
    drop = checkDrop(raw);
  }
  return { owner, location, secret, inbox, ...(drop && { drop }) };
}

/** `p.<base64url>`: what follows `https://<app>/v#`. */
export function personalLinkFragment(l: PersonalLink): string {
  return PERSONAL_PREFIX + toB64Url(encodePersonalLink(l));
}

export function isPersonalFragment(fragment: string | null | undefined): boolean {
  const f = (fragment ?? '').replace(/^#/, '');
  return f.startsWith(PERSONAL_PREFIX);
}

export function parsePersonalLinkFragment(fragment: string): PersonalLink {
  const f = typeof fragment === 'string' ? fragment.replace(/^#/, '').trim() : '';
  if (!f.startsWith(PERSONAL_PREFIX) || f.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(f.slice(2))) throw new ListLinkError('bad fragment');
  let bytes: Uint8Array;
  try {
    bytes = fromB64Url(f.slice(2), 'personal link');
  } catch {
    throw new ListLinkError('bad fragment');
  }
  return decodePersonalLink(bytes);
}

/** The list link inside a personal link: what the list reader opens the packs with. */
export function readLinkOf(p: PersonalLink): ListLink {
  return { kind: 'link', owner: p.owner, location: p.location, secret: p.secret };
}

/** The X25519 public key (`x25519:…`) a personal link's secret opens packs with. */
export function personalRecipient(secretB64: string): string {
  return formatKey('x25519', listKeyPair(fromB64Url(secretB64, 'link key', 32)).publicKey);
}

// ------------------------------------------------------------------ suggestions

export type Suggestion =
  | {
      v: 1;
      kind: 'place';
      /** The place's name. */
      name: string;
      /** Address or where it is, in words. */
      where?: string;
      /** A map link (OpenStreetMap, any map site). */
      url?: string;
      lat?: number;
      lon?: number;
      text?: string;
      /** The sender's name, as they typed it (self-declared). */
      from?: string;
      /** Day sent (`YYYY-MM-DD`). */
      at: string;
    }
  | {
      v: 1;
      kind: 'comment';
      /** The place of the list it is about (its id in the list), and its name as shown. */
      place: string;
      placeName?: string;
      text: string;
      from?: string;
      at: string;
    };

export class SuggestionError extends Error {
  constructor(readonly problem: 'tooLarge' | 'invalid' | 'notForMe') {
    super(`suggestion: ${problem}`);
    this.name = 'SuggestionError';
  }
}

const LIMITS = { name: 200, where: 300, url: 500, text: 2000, from: MAX_LINK_NAME, place: 200, placeName: 200 } as const;

function clean(v: unknown, max: number, multiline = false): string | undefined {
  if (typeof v !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  let s = v.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!s) return undefined;
  if (s.length > max) s = s.slice(0, max);
  return s;
}

/** A suggestion as sent or received, cleaned (bounded strings, valid numbers); throws SuggestionError('invalid'). */
export function checkSuggestion(x: unknown): Suggestion {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || o['v'] !== 1) throw new SuggestionError('invalid');
  const at = typeof o['at'] === 'string' && /^\d{4}-\d\d-\d\d$/.test(o['at']) ? o['at'] : null;
  if (!at) throw new SuggestionError('invalid');
  const from = clean(o['from'], LIMITS.from);
  const text = clean(o['text'], LIMITS.text, true);
  if (o['kind'] === 'place') {
    const name = clean(o['name'], LIMITS.name);
    if (!name) throw new SuggestionError('invalid');
    const where = clean(o['where'], LIMITS.where);
    let url = clean(o['url'], LIMITS.url);
    if (url && !/^https?:\/\//i.test(url)) url = undefined;
    const lat = o['lat'];
    const lon = o['lon'];
    const pos = typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
    return { v: 1, kind: 'place', name, ...(where && { where }), ...(url && { url }), ...(pos && { lat: lat as number, lon: lon as number }), ...(text && { text }), ...(from && { from }), at };
  }
  if (o['kind'] === 'comment') {
    const place = clean(o['place'], LIMITS.place);
    if (!place || !text) throw new SuggestionError('invalid');
    const placeName = clean(o['placeName'], LIMITS.placeName);
    return { v: 1, kind: 'comment', place, ...(placeName && { placeName }), text, ...(from && { from }), at };
  }
  throw new SuggestionError('invalid');
}

/** The sealed bytes of a suggestion (padded to 256 bytes, sealed to the link's inbox key). Throws SuggestionError. */
export function sealSuggestion(s: Suggestion, inboxPublicKey: Uint8Array): Uint8Array {
  const json = utf8(JSON.stringify(checkSuggestion(s)));
  if (json.length > MAX_SUGGESTION_BYTES) throw new SuggestionError('tooLarge');
  const padded = new Uint8Array(Math.min(MAX_SUGGESTION_BYTES, Math.ceil((json.length + 1) / PAD) * PAD)).fill(0x20);
  padded.set(json);
  return sodium().crypto_box_seal(padded, inboxPublicKey);
}

/** Opens a sealed suggestion with an inbox key pair. Throws SuggestionError ('notForMe': another key or damaged). */
export function openSuggestion(bytes: Uint8Array, inbox: KeyPair): Suggestion {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_SEALED_BYTES) throw new SuggestionError('tooLarge');
  let plain: Uint8Array;
  try {
    plain = sodium().crypto_box_seal_open(bytes, inbox.publicKey, inbox.secretKey);
  } catch {
    throw new SuggestionError('notForMe');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(dec.decode(plain).trimEnd());
  } catch {
    throw new SuggestionError('invalid');
  }
  return checkSuggestion(raw);
}

/** An inbox key pair from its stored secret (base64url). */
export function inboxKeyPair(secretB64: string): KeyPair {
  return listKeyPair(fromB64Url(secretB64, 'inbox key', 32));
}

/** A new 32-byte X25519 secret, base64url (a link key or an inbox key). */
export function newPersonalSecret(): string {
  return toB64Url(sodium().randombytes_buf(32));
}

// ------------------------------------------------------------------ the fallback link

/** The fragment of a suggestion link (`https://<app>/s#…`): version byte + sealed bytes, base64url. */
export function suggestionLinkFragment(sealed: Uint8Array): string {
  if (sealed.length > MAX_SEALED_BYTES) throw new SuggestionError('tooLarge');
  const b = new Uint8Array(1 + sealed.length);
  b[0] = SUGGESTION_LINK_VERSION;
  b.set(sealed, 1);
  return toB64Url(b);
}

/** The sealed bytes of a suggestion link fragment, or null. */
export function parseSuggestionLinkFragment(fragment: string): Uint8Array | null {
  const f = typeof fragment === 'string' ? fragment.replace(/^#/, '').trim() : '';
  if (!f || f.length > Math.ceil(((MAX_SEALED_BYTES + 1) * 4) / 3) + 4 || !/^[A-Za-z0-9_-]+$/.test(f)) return null;
  let b: Uint8Array;
  try {
    b = fromB64Url(f, 'suggestion link');
  } catch {
    return null;
  }
  if (b.length < 49 || b[0] !== SUGGESTION_LINK_VERSION) return null;
  return b.slice(1);
}

// ------------------------------------------------------------------ S3 drops (presigned POST)

/**
 * The POST policy document of an S3 drop, rebuilt byte for byte by the page from the drop's fields:
 * the bucket, keys under the inbox prefix only, at most `max` bytes, the signing fields.
 */
export function s3DropPolicy(d: Extract<DropTarget, { kind: 's3' }>): string {
  return JSON.stringify({
    expiration: d.expiration,
    conditions: [
      { bucket: d.bucket },
      ['starts-with', '$key', d.key],
      ['content-length-range', 1, d.max],
      { 'x-amz-algorithm': 'AWS4-HMAC-SHA256' },
      { 'x-amz-credential': d.credential },
      { 'x-amz-date': d.date },
    ],
  });
}

const b64 = (s: string): string => {
  const bytes = utf8(s);
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin);
};

/** The form fields of an upload to an S3 drop (the file field goes last). */
export function s3DropFields(d: Extract<DropTarget, { kind: 's3' }>, file: string): [string, string][] {
  return [
    ['key', d.key + file],
    ['x-amz-algorithm', 'AWS4-HMAC-SHA256'],
    ['x-amz-credential', d.credential],
    ['x-amz-date', d.date],
    ['policy', b64(s3DropPolicy(d))],
    ['x-amz-signature', d.signature],
  ];
}

/**
 * Signs an S3 drop for `key` (the inbox prefix): `hmac` and `signingKey` are the storage package's
 * SigV4 helpers (injected so this module stays free of the storage adapters).
 */
export function signS3Drop(o: {
  url: string;
  bucket: string;
  key: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  now: Date;
  ttlDays: number;
  signingKey: (secret: string, date: string, region: string, service: string) => Uint8Array;
  hmacHex: (key: Uint8Array, msg: string) => string;
}): Extract<DropTarget, { kind: 's3' }> {
  const iso = o.now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = iso.slice(0, 8);
  const draft = {
    kind: 's3' as const,
    url: o.url,
    bucket: o.bucket,
    key: o.key,
    credential: `${o.accessKeyId}/${day}/${o.region}/s3/aws4_request`,
    date: iso,
    expiration: new Date(o.now.getTime() + o.ttlDays * 86400_000).toISOString().replace(/\.\d{3}Z$/, '.000Z'),
    max: DROP_MAX_BYTES,
    signature: '',
  };
  const signature = o.hmacHex(o.signingKey(o.secretAccessKey, day, o.region, 's3'), b64(s3DropPolicy(draft)));
  return checkDrop({ ...draft, signature }) as Extract<DropTarget, { kind: 's3' }>;
}
