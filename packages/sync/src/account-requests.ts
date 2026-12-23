// SPDX-License-Identifier: MPL-2.0
/**
 * Account requests on a Nextcloud that hosts guests (spec "Hosted guests", 0.9.0-beta.50): a visitor
 * of a public page served by that Nextcloud asks for a space there, without any account.
 *
 * - The request (a pseudonym, an optional message, and the visitor's **ephemeral** X25519 public
 *   key, made for this request in their browser) is sealed (`crypto_box_seal`) to the requests key
 *   an administrator's app registered with the server; the server keeps only the sealed bytes, an
 *   unguessable request id and the hash of a polling secret.
 * - The administrator's app opens it, and on "Accept" creates an ordinary single-use hosted
 *   invitation, seals its token to the visitor's ephemeral key, and stores the sealed answer with the
 *   server. The visitor's page polls with its secret, opens the answer with the ephemeral secret key,
 *   and continues into the invitation (`/join#<token>`). Neither the server nor anyone polling without
 *   the ephemeral key reads the invitation; nobody without the requests key reads the request.
 */
import _sodium from 'libsodium-wrappers-sumo';
import { fromB64Url, toB64Url, type KeyPair } from '@triangulair/crypto';
import { utf8 } from './payload.ts';
import { listKeyPair } from './lists.ts';

export const ACCOUNT_REQUEST_VERSION = 1;
export const MAX_REQUEST_PSEUDO = 60;
export const MAX_REQUEST_MESSAGE = 500;
/** Sealed request bytes, at most (padded JSON + 48 bytes of sealed box). */
export const MAX_REQUEST_SEALED = 1024 + 48;
const PAD = 128;
const TOKEN_RE = /^[A-Za-z0-9]{32,64}$/;
const dec = new TextDecoder('utf-8', { fatal: true });

export interface AccountRequest {
  v: 1;
  pseudo: string;
  message?: string;
  /** The visitor's ephemeral X25519 public key, base64url (the answer is sealed to it). */
  eph: string;
  /** Day sent (`YYYY-MM-DD`). */
  at: string;
  /** The community map whose public page the request was made on (its id, `community:…`). */
  map?: string;
}

/** An accepted request's answer, as the visitor opens it. */
export interface AccountAnswer {
  token: string;
  /** The map the visitor is also admitted to, and the admission ticket for its join request. */
  map?: string;
  adm?: string;
}

const MAP_RE = /^community:[A-Za-z0-9_-]{22}$/;
const ADM_RE = /^[A-Za-z0-9_-]{43}$/;

export class AccountRequestError extends Error {
  constructor(readonly problem: 'invalid' | 'notForMe') {
    super(`account request: ${problem}`);
    this.name = 'AccountRequestError';
  }
}

function sodium(): typeof _sodium {
  if (typeof (_sodium as { crypto_box_seal?: unknown }).crypto_box_seal !== 'function') throw new Error('account requests: call `await listsReady()` first');
  return _sodium;
}

// eslint-disable-next-line no-control-regex
const clean = (v: unknown, max: number, multiline = false): string => (typeof v === 'string' ? v.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

export function checkAccountRequest(x: unknown): AccountRequest {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || o['v'] !== ACCOUNT_REQUEST_VERSION) throw new AccountRequestError('invalid');
  const pseudo = clean(o['pseudo'], MAX_REQUEST_PSEUDO);
  const message = clean(o['message'], MAX_REQUEST_MESSAGE, true);
  const eph = o['eph'];
  const at = o['at'];
  if (!pseudo || typeof eph !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(eph) || typeof at !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(at)) throw new AccountRequestError('invalid');
  const map = o['map'];
  if (map !== undefined && (typeof map !== 'string' || !MAP_RE.test(map))) throw new AccountRequestError('invalid');
  return { v: 1, pseudo, ...(message && { message }), eph, at, ...(map !== undefined && { map: map as string }) };
}

function seal(json: Uint8Array, pk: Uint8Array): Uint8Array {
  const padded = new Uint8Array(Math.ceil((json.length + 1) / PAD) * PAD).fill(0x20);
  padded.set(json);
  return sodium().crypto_box_seal(padded, pk);
}

function open(bytes: Uint8Array, kp: KeyPair, max: number): unknown {
  if (!(bytes instanceof Uint8Array) || bytes.length > max) throw new AccountRequestError('invalid');
  let plain: Uint8Array;
  try {
    plain = sodium().crypto_box_seal_open(bytes, kp.publicKey, kp.secretKey);
  } catch {
    throw new AccountRequestError('notForMe');
  }
  try {
    return JSON.parse(dec.decode(plain).trimEnd());
  } catch {
    throw new AccountRequestError('invalid');
  }
}

/** A new X25519 key pair as base64url (the visitor's ephemeral key, or the administrator's requests key). */
export function newRequestKeys(): { secret: string; public: string } {
  const secret = sodium().randombytes_buf(32);
  return { secret: toB64Url(secret), public: toB64Url(listKeyPair(secret).publicKey) };
}

export function requestKeyPair(secretB64: string): KeyPair {
  return listKeyPair(fromB64Url(secretB64, 'request key', 32));
}

/** The visitor's sealed request, base64url, to the requests key (base64url). */
export function sealAccountRequest(r: AccountRequest, requestsKey: string): string {
  const json = utf8(JSON.stringify(checkAccountRequest(r)));
  if (json.length + 1 > MAX_REQUEST_SEALED - 48) throw new AccountRequestError('invalid');
  return toB64Url(seal(json, fromB64Url(requestsKey, 'requests key', 32)));
}

export function openAccountRequest(sealedB64: string, requestsSecret: string): AccountRequest {
  let bytes: Uint8Array;
  try {
    bytes = fromB64Url(sealedB64, 'request');
  } catch {
    throw new AccountRequestError('invalid');
  }
  return checkAccountRequest(open(bytes, requestKeyPair(requestsSecret), MAX_REQUEST_SEALED));
}

/** The administrator's answer: the invitation token (and an admission ticket of a map), sealed to the visitor's ephemeral key. */
export function sealAccountAnswer(token: string, eph: string, admit?: { map: string; adm: string }): string {
  if (!TOKEN_RE.test(token)) throw new AccountRequestError('invalid');
  if (admit && (!MAP_RE.test(admit.map) || !ADM_RE.test(admit.adm))) throw new AccountRequestError('invalid');
  return toB64Url(seal(utf8(JSON.stringify({ v: ACCOUNT_REQUEST_VERSION, token, ...(admit && { map: admit.map, adm: admit.adm }) })), fromB64Url(eph, 'ephemeral key', 32)));
}

/** An answer, opened with the visitor's ephemeral secret. */
export function openAccountAnswer(sealedB64: string, ephSecret: string): AccountAnswer {
  let bytes: Uint8Array;
  try {
    bytes = fromB64Url(sealedB64, 'answer');
  } catch {
    throw new AccountRequestError('invalid');
  }
  const o = open(bytes, requestKeyPair(ephSecret), 512) as Record<string, unknown> | null;
  const token = o?.['token'];
  if (!o || o['v'] !== ACCOUNT_REQUEST_VERSION || typeof token !== 'string' || !TOKEN_RE.test(token)) throw new AccountRequestError('invalid');
  const map = o['map'];
  const adm = o['adm'];
  const admit = typeof map === 'string' && MAP_RE.test(map) && typeof adm === 'string' && ADM_RE.test(adm);
  return { token, ...(admit && { map, adm }) };
}
