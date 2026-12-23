/**
 * Account requests on a Nextcloud that hosts guests (nextcloud/lib/Service/AccountRequestService.php;
 * @triangulair/sync account-requests.ts).
 *
 * - The visitor (a public page served by that Nextcloud, no account): `requestsOpen` says whether the
 *   server takes requests and gives the key to seal to; `sendAccountRequest` makes an ephemeral key,
 *   seals the pseudonym, the message and that key, sends it, and keeps {id, poll secret, ephemeral
 *   secret} in this browser (localStorage, wrapped); `pollAccountRequest` asks the server and, once
 *   answered, opens the invitation token with the ephemeral secret (then the page goes to
 *   `/join#<token>`).
 * - The administrator (the page inside Nextcloud): `ensureRequestsKey` registers this device's
 *   requests key when none is registered (its secret in the secret store), `listAccountRequests`
 *   opens what this key can open, `acceptAccountRequest` makes a hosted invitation and seals its
 *   token to the visitor, `refuseAccountRequest`.
 *
 * Same origin as the server (the page is served by it): no CORS involved.
 */
import {
  AccountRequestError,
  newRequestKeys,
  openAccountAnswer,
  openAccountRequest,
  requestKeyPair,
  sealAccountAnswer,
  sealAccountRequest,
  type AccountRequest,
} from '@triangulair/sync';
import { toB64Url } from '@triangulair/crypto';
import type { FetchLike } from '@triangulair/storage';

import { nextcloudHeaders } from '../nextcloud/config';
import { createInvite, joinTokenOf } from './api';

export const REQUEST_KEY = 'tl-account-request';

interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}
function kvOf(kv?: KV): KV | null {
  if (kv) return kv;
  try {
    return (globalThis as { localStorage?: KV }).localStorage ?? null;
  } catch {
    return null;
  }
}

const fetchOf = (f?: FetchLike): FetchLike => f ?? ((i, init) => globalThis.fetch(i, init));

async function call(api: string, path: string, init: RequestInit, f?: FetchLike): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetchOf(f)(`${api}${path}`, { cache: 'no-store', ...init });
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // keep {}
  }
  return { status: res.status, json };
}

const pub = (body?: unknown): RequestInit => ({
  method: body === undefined ? 'GET' : 'POST',
  headers: { ...nextcloudHeaders(), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
  // Public: no Nextcloud session of this browser goes along.
  credentials: 'omit',
  ...(body !== undefined && { body: JSON.stringify(body) }),
});

// ------------------------------------------------------------------ visitor

export interface KeptRequest {
  id: string;
  poll: string;
  eph: string;
  pseudo: string;
  sent: number;
}

export function keptRequest(kv?: KV): KeptRequest | null {
  try {
    const raw = kvOf(kv)?.getItem(REQUEST_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as KeptRequest;
    return typeof o.id === 'string' && typeof o.poll === 'string' && typeof o.eph === 'string' ? o : null;
  } catch {
    return null;
  }
}

export function forgetKeptRequest(kv?: KV): void {
  try {
    kvOf(kv)?.removeItem(REQUEST_KEY);
  } catch {
    // fine
  }
}

/** Whether this server takes account requests now, and the key to seal them to (null: no). */
export async function requestsOpen(api: string, f?: FetchLike): Promise<string | null> {
  try {
    const { status, json } = await call(api, '/request/open', pub(), f);
    return status === 200 && json['open'] === true && typeof json['key'] === 'string' && /^[A-Za-z0-9_-]{43}$/.test(json['key']) ? json['key'] : null;
  } catch {
    return null;
  }
}

export type RequestProblem = 'closed' | 'full' | 'tooMany' | 'invalid' | 'failed';

export async function sendAccountRequest(api: string, key: string, pseudo: string, message: string, opts: { fetch?: FetchLike; kv?: KV; now?: number; map?: string } = {}): Promise<{ ok: true; kept: KeptRequest } | { ok: false; problem: RequestProblem }> {
  const eph = newRequestKeys();
  let sealed: string;
  try {
    sealed = sealAccountRequest({ v: 1, pseudo, ...(message.trim() && { message }), eph: eph.public, at: new Date(opts.now ?? Date.now()).toISOString().slice(0, 10), ...(opts.map && { map: opts.map }) }, key);
  } catch (e) {
    if (e instanceof AccountRequestError) return { ok: false, problem: 'invalid' };
    throw e;
  }
  let r;
  try {
    r = await call(api, '/request', pub({ sealed }), opts.fetch);
  } catch {
    return { ok: false, problem: 'failed' };
  }
  if (r.status === 429) return { ok: false, problem: 'tooMany' };
  if (r.status === 507) return { ok: false, problem: 'full' };
  if (r.status === 403) return { ok: false, problem: 'closed' };
  const req = r.json['request'] as Record<string, unknown> | undefined;
  if (r.status !== 201 || typeof req?.['id'] !== 'string' || typeof req['poll'] !== 'string') return { ok: false, problem: 'failed' };
  const kept: KeptRequest = { id: req['id'], poll: req['poll'], eph: eph.secret, pseudo: pseudo.trim(), sent: opts.now ?? Date.now() };
  try {
    kvOf(opts.kv)?.setItem(REQUEST_KEY, JSON.stringify(kept));
  } catch {
    // not kept: the page keeps polling while it stays open
  }
  return { ok: true, kept };
}

export type PollResult = { kind: 'pending' } | { kind: 'refused' } | { kind: 'gone' } | { kind: 'invited'; token: string; map?: string; adm?: string } | { kind: 'failed' };

export async function pollAccountRequest(api: string, k: KeptRequest, f?: FetchLike): Promise<PollResult> {
  let r;
  try {
    r = await call(api, '/request/status', pub({ id: k.id, poll: k.poll }), f);
  } catch {
    return { kind: 'failed' };
  }
  if (r.status === 404) return { kind: 'gone' };
  if (r.status !== 200) return { kind: 'failed' };
  if (r.json['status'] === 'refused') return { kind: 'refused' };
  if (r.json['status'] === 'answered' && typeof r.json['answer'] === 'string') {
    try {
      return { kind: 'invited', ...openAccountAnswer(r.json['answer'], k.eph) };
    } catch {
      return { kind: 'failed' };
    }
  }
  return { kind: 'pending' };
}

/** The visitor is done (joined, refused, or withdrew): the server forgets the request, this browser too. */
export async function withdrawAccountRequest(api: string, k: KeptRequest, opts: { fetch?: FetchLike; kv?: KV } = {}): Promise<void> {
  await call(api, '/request/forget', pub({ id: k.id, poll: k.poll }), opts.fetch).catch(() => undefined);
  forgetKeptRequest(opts.kv);
}

// ------------------------------------------------------------------ administrator

const admin = (requestToken: string, method: string, body?: unknown): RequestInit => ({
  method,
  headers: { ...nextcloudHeaders(undefined, requestToken), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
  credentials: 'same-origin',
  ...(body !== undefined && { body: JSON.stringify(body) }),
});

export interface OpenedRequest {
  id: string;
  createdAt: number;
  /** Null when sealed to another key (another administrator, or another device). */
  request: AccountRequest | null;
}

export interface RequestsView {
  /** Whether the server key is this device's. */
  mine: boolean;
  registered: boolean;
  requests: OpenedRequest[];
}

/** Lists the pending requests (administrators; null when not one). */
export async function listAccountRequests(api: string, requestToken: string, secret: string | null, f?: FetchLike): Promise<RequestsView | null> {
  const r = await call(api, '/hosting/requests', admin(requestToken, 'GET'), f);
  // Not an administrator, or a server without account requests (an older app): nothing to show.
  if (r.status === 403 || r.status === 401 || r.status === 404) return null;
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  const key = typeof r.json['key'] === 'string' ? r.json['key'] : null;
  const myPublic = secret ? publicOf(secret) : null;
  const list = Array.isArray(r.json['requests']) ? (r.json['requests'] as Record<string, unknown>[]) : [];
  return {
    registered: key !== null,
    mine: key !== null && key === myPublic,
    requests: list
      .filter((x) => typeof x['id'] === 'string' && typeof x['sealed'] === 'string')
      .map((x) => {
        let request: AccountRequest | null = null;
        if (secret && x['key'] === myPublic) {
          try {
            request = openAccountRequest(x['sealed'] as string, secret);
          } catch {
            request = null;
          }
        }
        return { id: x['id'] as string, createdAt: typeof x['createdAt'] === 'number' ? x['createdAt'] : 0, request };
      }),
  };
}

/** The public key of my requests secret (what the server shows when it is mine). */
function publicOf(secret: string): string | null {
  try {
    return toB64Url(requestKeyPair(secret).publicKey);
  } catch {
    return null;
  }
}

/** Registers a new requests key for this device (its secret returned, to keep in the secret store). */
export async function registerRequestsKey(api: string, requestToken: string, f?: FetchLike): Promise<string> {
  const k = newRequestKeys();
  const r = await call(api, '/hosting/requests/key', admin(requestToken, 'PUT', { key: k.public }), f);
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  return k.secret;
}

/**
 * Accepts: a single-use hosted invitation, its token sealed to the visitor's ephemeral key. With
 * `admitTicket` (the request came from a community map I moderate, "also as contributor" checked:
 * my app made the ticket, @triangulair/sync service.ts `issueTicket`), the answer carries it too.
 */
export async function acceptAccountRequest(api: string, requestToken: string, req: OpenedRequest & { request: AccountRequest }, f?: FetchLike, admitTicket?: string): Promise<void> {
  const invite = await createInvite(api, requestToken, req.request.pseudo, 7, f);
  const token = joinTokenOf(new URL(invite.url).hash);
  if (!token) throw new Error('failed');
  const admit = admitTicket && req.request.map ? { map: req.request.map, adm: admitTicket } : undefined;
  const r = await call(api, `/hosting/requests/${encodeURIComponent(req.id)}/answer`, admin(requestToken, 'POST', { answer: sealAccountAnswer(token, req.request.eph, admit) }), f);
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
}

export async function refuseAccountRequest(api: string, requestToken: string, id: string, f?: FetchLike): Promise<void> {
  const r = await call(api, `/hosting/requests/${encodeURIComponent(id)}`, admin(requestToken, 'DELETE'), f);
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
}
