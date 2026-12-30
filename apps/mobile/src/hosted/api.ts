/**
 * Hosted guests (docs/nextcloud-app.md, "Hosted guests"; nextcloud/lib/Controller/HostingController.php):
 *
 * - the guest's side: the invitation link `<web>/join#<token>` (the token after "#", never sent to
 *   a server by the browser), what it offers (`fetchInviteInfo`) and its acceptance
 *   (`acceptInvite`), which gives the guest's storage settings (`HostedConfig`);
 * - the owner's side (the page inside Nextcloud, browser session and its CSRF token): invitations,
 *   guests, their quota, "Delete their space".
 *
 * Every answer is parsed defensively: addresses must be the hosted routes of this same server.
 */
import type { FetchLike } from '@triangulair/storage';

import type { HostedConfig } from '../storage/config';
import { nextcloudHeaders } from '../nextcloud/config';

const TOKEN = /^[A-Za-z0-9]{32,64}$/;
const GUEST_ID = /^[a-z0-9]{20}$/;

/** The invitation token of the join page's address (`#<token>`, or `?t=<token>`), or null. */
export function joinTokenOf(hash: string | null | undefined, search?: string | null): string | null {
  const h = (hash ?? '').replace(/^#/, '').trim();
  if (TOKEN.test(h)) return h;
  const t = new URLSearchParams((search ?? '').replace(/^\?/, '')).get('t')?.trim() ?? '';
  return TOKEN.test(t) ? t : null;
}

/** `<web>/join#<token>`. */
export function joinUrl(web: string, token: string): string {
  return `${web.replace(/\/+$/, '')}/join#${token}`;
}

export interface InviteInfo {
  /** Display name of who invites. */
  owner: string;
  expiresAt: number;
  /** Bytes. */
  quota: number;
}

/** `usedInvite`: the space of this single-use invitation was already taken (someone redeemed it). */
export type JoinProblem = 'invalidInvite' | 'usedInvite' | 'hostingDisabled' | 'noCredits' | 'tooMany' | 'failed';

export class JoinError extends Error {
  constructor(readonly problem: JoinProblem) {
    super(problem);
  }
}

const fetchOf = (f?: FetchLike): FetchLike => f ?? ((i, init) => globalThis.fetch(i, init));

async function post(api: string, path: string, body: unknown, f?: FetchLike): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchOf(f)(`${api}${path}`, {
      method: 'POST',
      headers: { ...nextcloudHeaders(), 'Content-Type': 'application/json' },
      // Public: no Nextcloud session of this browser goes along.
      credentials: 'omit',
      cache: 'no-store',
      body: JSON.stringify(body),
    });
  } catch {
    throw new JoinError('failed');
  }
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // keep {}
  }
  if (res.status === 429) throw new JoinError('tooMany');
  if (!res.ok) {
    const e = json['error'];
    throw new JoinError(e === 'hostingDisabled' ? 'hostingDisabled' : e === 'noCredits' ? 'noCredits' : e === 'usedInvite' ? 'usedInvite' : res.status === 404 ? 'invalidInvite' : 'failed');
  }
  return json;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export async function fetchInviteInfo(api: string, token: string, f?: FetchLike): Promise<InviteInfo> {
  const j = await post(api, '/join/info', { token }, f);
  const i = j['invite'] as Record<string, unknown> | undefined;
  if (!i || typeof i !== 'object') throw new JoinError('failed');
  return { owner: typeof i['owner'] === 'string' ? i['owner'].slice(0, 100) : '', expiresAt: num(i['expiresAt']), quota: num(i['quota']) };
}

/**
 * The guest's storage settings from the server's answer. The addresses are built here, on the server
 * this page comes from (never taken from the answer): only the guest id and token are read.
 */
export function hostedConfigFrom(v: unknown, server: string): HostedConfig {
  const g = v as Record<string, unknown> | null;
  if (!g || typeof g !== 'object') throw new JoinError('failed');
  const guestId = g['guestId'];
  const token = g['token'];
  if (typeof guestId !== 'string' || !GUEST_ID.test(guestId) || typeof token !== 'string' || !TOKEN.test(token)) throw new JoinError('failed');
  const base = `${server.replace(/\/+$/, '')}/index.php/apps/triangulair/hosted/${guestId}/`;
  return { kind: 'hosted', url: `${base}files/`, token, readUrl: `${base}pub/`, host: typeof g['owner'] === 'string' ? g['owner'].slice(0, 100) : '' };
}

/** Accepts the invitation (single use): the guest's storage settings. */
export async function acceptInvite(api: string, server: string, token: string, f?: FetchLike, name?: string): Promise<HostedConfig> {
  // My first name labels my space in the host's list when the invitation has no label.
  const j = await post(api, '/join/accept', { token, ...(name?.trim() && { name: name.trim().slice(0, 100) }) }, f);
  return hostedConfigFrom(j['guest'], server);
}

// ------------------------------------------------------------------ owner

export interface HostedGuest {
  id: string;
  label: string | null;
  quota: number;
  used: number;
  createdAt: number;
  lastActive: number | null;
  /** The guest who invited them (a guest id), or null: I did. */
  parent: string | null;
  /** Invitations with storage left (-1: no limit). */
  credits: number;
  suspended: boolean;
  /** I deleted their folder by hand (TrianguLair › Guests): « Espace supprimé ». */
  spaceDeleted: boolean;
}

export interface OpenInvite {
  id: number;
  label: string | null;
  expiresAt: number;
  /** Made by one of my guests (their friend invitation), or null. */
  parent: string | null;
}

export interface HostingOverview {
  enabled: boolean;
  defaultQuota: number;
  maxQuota: number;
  defaultCredits: number;
  /** `TrianguLair/` or its guests' folder is shared: « ne le partagez pas ». */
  parentShared: boolean;
  invites: OpenInvite[];
  guests: HostedGuest[];
}

export interface CreatedInvite {
  id: number;
  url: string;
  label: string | null;
  expiresAt: number;
}

async function ownerCall(api: string, requestToken: string, method: string, path: string, body?: unknown, f?: FetchLike): Promise<Record<string, unknown>> {
  const res = await fetchOf(f)(`${api}${path}`, {
    method,
    headers: { ...nextcloudHeaders(undefined, requestToken), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    credentials: 'same-origin',
    cache: 'no-store',
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // keep {}
  }
  if (!res.ok) throw new Error(typeof json['error'] === 'string' ? json['error'] : `HTTP ${res.status}`);
  return json;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const guestIdOr = (v: unknown): string | null => (typeof v === 'string' && GUEST_ID.test(v) ? v : null);

/**
 * Who invited whom, for the host's list: each guest with their depth, my own guests first, then
 * the guests each of them invited, right under them (a guest whose inviter is gone is shown at the top).
 */
export function guestTree(guests: readonly HostedGuest[]): { guest: HostedGuest; depth: number }[] {
  const ids = new Set(guests.map((g) => g.id));
  const children = new Map<string | null, HostedGuest[]>();
  for (const g of guests) {
    const p = g.parent && ids.has(g.parent) && g.parent !== g.id ? g.parent : null;
    children.set(p, [...(children.get(p) ?? []), g]);
  }
  const out: { guest: HostedGuest; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (p: string | null, depth: number) => {
    for (const g of (children.get(p) ?? []).sort((a, b) => a.createdAt - b.createdAt)) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      out.push({ guest: g, depth });
      walk(g.id, depth + 1);
    }
  };
  walk(null, 0);
  // A cycle (cannot happen on the server): still listed.
  for (const g of guests) if (!seen.has(g.id)) out.push({ guest: g, depth: 0 });
  return out;
}

export function parseOverview(j: Record<string, unknown>): HostingOverview {
  const s = (j['settings'] ?? {}) as Record<string, unknown>;
  const invites = Array.isArray(j['invites']) ? (j['invites'] as Record<string, unknown>[]) : [];
  const guests = Array.isArray(j['guests']) ? (j['guests'] as Record<string, unknown>[]) : [];
  return {
    enabled: s['enabled'] === true,
    defaultQuota: num(s['defaultQuota']),
    maxQuota: num(s['maxQuota']),
    defaultCredits: typeof s['defaultCredits'] === 'number' ? s['defaultCredits'] : 3,
    parentShared: j['parentShared'] === true,
    invites: invites.map((i) => ({ id: num(i['id']), label: str(i['label']), expiresAt: num(i['expiresAt']), parent: guestIdOr(i['parent']) })),
    guests: guests
      .filter((g) => typeof g['id'] === 'string' && GUEST_ID.test(g['id']))
      .map((g) => ({
        id: g['id'] as string,
        label: str(g['label']),
        quota: num(g['quota']),
        used: num(g['used']),
        createdAt: num(g['createdAt']),
        lastActive: num(g['lastActive']) || null,
        parent: guestIdOr(g['parent']),
        credits: typeof g['credits'] === 'number' && Number.isFinite(g['credits']) ? Math.max(-1, Math.floor(g['credits'])) : 0,
        suspended: g['suspended'] === true,
        spaceDeleted: g['spaceDeleted'] === true,
      })),
  };
}

export async function hostingOverview(api: string, requestToken: string, f?: FetchLike): Promise<HostingOverview> {
  return parseOverview(await ownerCall(api, requestToken, 'GET', '/hosting', undefined, f));
}

export async function createInvite(api: string, requestToken: string, label: string, days: number, f?: FetchLike): Promise<CreatedInvite> {
  const j = await ownerCall(api, requestToken, 'POST', '/hosting/invites', { label, days }, f);
  const i = (j['invite'] ?? {}) as Record<string, unknown>;
  const url = str(i['url']);
  if (!url || !joinTokenOf(new URL(url).hash)) throw new Error('failed');
  return { id: num(i['id']), url, label: str(i['label']), expiresAt: num(i['expiresAt']) };
}

export async function deleteInvite(api: string, requestToken: string, id: number, f?: FetchLike): Promise<void> {
  await ownerCall(api, requestToken, 'DELETE', `/hosting/invites/${id}`, undefined, f);
}

export async function revokeGuest(api: string, requestToken: string, guestId: string, f?: FetchLike): Promise<void> {
  await ownerCall(api, requestToken, 'DELETE', `/hosting/guests/${guestId}`, undefined, f);
}

export async function setGuestQuota(api: string, requestToken: string, guestId: string, bytes: number, f?: FetchLike): Promise<number> {
  return num((await ownerCall(api, requestToken, 'PUT', `/hosting/guests/${guestId}`, { quota: bytes }, f))['quota']);
}

/** A guest's invitations with storage (-1: no limit, 0: none). */
export async function setGuestCredits(api: string, requestToken: string, guestId: string, credits: number, f?: FetchLike): Promise<void> {
  await ownerCall(api, requestToken, 'PUT', `/hosting/guests/${guestId}`, { credits }, f);
}

export async function setGuestSuspended(api: string, requestToken: string, guestId: string, suspended: boolean, f?: FetchLike): Promise<void> {
  await ownerCall(api, requestToken, 'PUT', `/hosting/guests/${guestId}`, { suspended }, f);
}

export const MB = 1024 * 1024;
