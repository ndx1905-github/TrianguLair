/**
 * Hosted friend invitations (docs/nextcloud-app.md, "Hosted friend invitations"): when my storage
 * is a Nextcloud with the TrianguLair app that lets me host, or I am a hosted guest with
 * "invitations with storage" credits left, "Add a friend" shows one switch, on by default and
 * remembered on this device: "Host my guest on my Nextcloud". With it, the invitation carries a
 * single-use hosted-guest invitation, sealed in my storage (`invites/<id>.host.bin`, sync
 * invite-inbox.ts). My friend without storage redeems it while accepting: their space is made and
 * connected without a question, their app publishes at once (no "No storage", the friendship can be
 * verified) and the recovery kit is asked for (a guest's keys are never on the server). A friend
 * who already has a storage gives the token back.
 *
 * Where my app asks:
 * - a user of the Nextcloud (`<server>/index.php/apps/triangulair/api/v1/hosting/friend`), with my
 *   storage's app password (Basic, no cookies) or the browser's session and its CSRF token;
 * - a hosted guest (`<server>/index.php/apps/triangulair/hosted/<guestId>/invite`), with my token.
 * The server enforces the credits (a guest cannot hold more invitations than credits, each redeemed
 * one consumes one, atomically). Every failure falls back to today's invitation, silently.
 */
import type { FetchLike } from '@triangulair/storage';
import type { InviteHost } from '@triangulair/sync';

import { getSetting, setSetting } from '../data/deviceSettings';
import { base64Utf8 } from '../nextcloud/config';
import type { NextcloudUrls } from '../nextcloud/env';
import { refreshSessionToken, sessionFetch, sessionToken } from '../nextcloud/session';
import type { HostedConfig, StorageConfig } from '../storage/config';
import { nextcloudShape, notNextcloudReason } from '../storage/nextcloudDetect';
import { acceptInvite, fetchInviteInfo, JoinError } from './api';

const APP = '/index.php/apps/triangulair';
const TOKEN = /^[A-Za-z0-9]{32,64}$/;

/** Where "may my invitations carry a space?" and "one such invitation" are asked. */
export interface HostTarget {
  /** `user`: a user of the Nextcloud (no credit limit); `guest`: a hosted guest (credits). */
  kind: 'user' | 'guest';
  /** Origin + webroot of the Nextcloud, no trailing slash. */
  server: string;
  url: string;
  fetch: FetchLike;
  headers: Record<string, string>;
}

export interface HostState {
  canHost: boolean;
  /** Invitations with storage left; null: no limit. */
  credits: number | null;
}

const fetchOf = (f?: FetchLike): FetchLike => f ?? ((i, init) => globalThis.fetch(i, init));
/** "Add a friend" waits for the answer before making the invitation: never long. */
const TIMEOUT_MS = 8000;

async function timed(t: HostTarget, init: NonNullable<Parameters<FetchLike>[1]>): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await t.fetch(t.url, { ...init, headers: { ...t.headers, ...(init.headers as Record<string, string> | undefined) }, cache: 'no-store', signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}
const JSON_HEADERS = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };

/** The server of a hosted guest's storage (`<server>/index.php/apps/triangulair/hosted/<id>/files/`). */
export function hostedServer(c: HostedConfig): { server: string; guestBase: string } | null {
  const m = /^(https?:\/\/.+?)\/index\.php\/apps\/triangulair\/hosted\/([a-z0-9]{20})\/files\/$/.exec(c.url);
  return m ? { server: m[1]!, guestBase: `${m[1]}${APP}/hosted/${m[2]}` } : null;
}

/** My way to ask my server, or null (no Nextcloud with the app behind my storage: today's invitation). */
export function friendHostTarget(storage: StorageConfig | null, nc: { urls: NextcloudUrls | null; loggedIn: boolean }, base?: FetchLike): HostTarget | null {
  const f = fetchOf(base);
  if (storage?.kind === 'hosted') {
    const h = hostedServer(storage);
    if (!h || !TOKEN.test(storage.token)) return null;
    return { kind: 'guest', server: h.server, url: `${h.guestBase}/invite`, fetch: (i, init) => f(i, { ...init, credentials: 'omit' }), headers: { ...JSON_HEADERS, 'X-TrianguLair-Token': storage.token } };
  }
  const session = storage?.kind === 'webdav' && storage.nextcloud?.session === true;
  if (storage && storage.kind === 'webdav' && !session && storage.password && !notNextcloudReason(storage)) {
    const shape = nextcloudShape(storage.url);
    const server = (storage.flavor === 'nextcloud' && storage.nextcloud?.server ? storage.nextcloud.server : shape?.server ?? '').replace(/\/+$/, '');
    if (!server) return null;
    return {
      kind: 'user',
      server,
      url: `${server}${APP}/api/v1/hosting/friend`,
      fetch: (i, init) => f(i, { ...init, credentials: 'omit' }),
      headers: { ...JSON_HEADERS, Authorization: `Basic ${base64Utf8(`${storage.username}:${storage.password}`)}` },
    };
  }
  // My storage writes with the browser's Nextcloud session (the web app inside Nextcloud).
  if (nc.urls && nc.loggedIn && (session || !storage)) {
    return { kind: 'user', server: nc.urls.server, url: `${nc.urls.api}/hosting/friend`, fetch: sessionFetch(sessionToken, refreshSessionToken, f), headers: JSON_HEADERS };
  }
  return null;
}

export function parseHostState(v: unknown): HostState | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || typeof o['canHost'] !== 'boolean') return null;
  const c = o['credits'];
  return { canHost: o['canHost'], credits: typeof c === 'number' && Number.isFinite(c) && c >= 0 ? Math.floor(c) : null };
}

/** May my invitations carry a space (null: no, or my server does not know: today's invitation). */
export async function fetchHostState(t: HostTarget): Promise<HostState | null> {
  try {
    const res = await timed(t, { method: 'GET' });
    if (!res.ok) return null;
    return parseHostState(await res.json());
  } catch {
    return null;
  }
}

/** One hosted-guest invitation for the friend I invite now, or offer a space to (`days`: up to 30); null: refused, e.g. no credits left. */
export async function mintHostedInvite(t: HostTarget, days?: number): Promise<InviteHost | null> {
  try {
    const res = await timed(t, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(days ? { days } : {}) });
    if (!res.ok) return null;
    const j = (await res.json()) as { invite?: { token?: unknown } };
    const token = j?.invite?.token;
    return typeof token === 'string' && TOKEN.test(token) ? { server: t.server, token } : null;
  } catch {
    return null;
  }
}

/** Where a space I offered stands on my server: open, redeemed (with its read address), or unknown. */
export type OfferStatus = { state: 'open' | 'unknown' } | { state: 'redeemed'; readUrl: string };

export function parseOfferStatus(v: unknown, server: string): OfferStatus | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return null;
  if (o['state'] === 'open' || o['state'] === 'unknown') return { state: o['state'] };
  if (o['state'] !== 'redeemed' || typeof o['readUrl'] !== 'string') return null;
  // Only a guest's read address on my own server (`<server>/index.php/apps/triangulair/hosted/<id>/pub/`).
  const m = /^(https?:\/\/.+?)\/index\.php\/apps\/triangulair\/hosted\/[a-z0-9]{20}\/pub\/$/.exec(o['readUrl']);
  if (!m || m[1] !== server.replace(/\/+$/, '')) return null;
  return { state: 'redeemed', readUrl: o['readUrl'] };
}

/**
 * Asks my server whether the space I offered (its token) was taken; null: it does not know (an
 * older server, offline). A user asks `…/api/v1/hosting/friend/status`; a hosted guest, for the
 * invitations it made within its credits, `…/hosted/<id>/invite/status` with its token.
 */
export async function fetchOfferStatus(t: HostTarget, token: string): Promise<OfferStatus | null> {
  if (!TOKEN.test(token)) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await t.fetch(`${t.url}/status`, {
        method: 'POST',
        headers: { ...t.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        cache: 'no-store',
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      return parseOfferStatus(await res.json(), t.server);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

const apiOf = (server: string) => `${server.replace(/\/+$/, '')}${APP}/api/v1`;

/** Gives an unused hosted invitation back (best effort): it no longer counts against anyone's credits. */
export async function releaseHostedInvite(h: InviteHost, base?: FetchLike): Promise<void> {
  try {
    await fetchOf(base)(`${apiOf(h.server)}/join/release`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'Content-Type': 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      body: JSON.stringify({ token: h.token }),
    });
  } catch {
    // It expires with the invitation anyway.
  }
}

/**
 * Whether the space a link carries can still be taken (asked before anything is made on this
 * device): `open`, `used` (someone already took it: the link was used), `gone` (expired, given
 * back, or this server no longer hosts), or null when the server cannot be asked now.
 */
export async function hostedInviteState(h: InviteHost, base?: FetchLike): Promise<'open' | 'used' | 'gone' | null> {
  try {
    await fetchInviteInfo(apiOf(h.server), h.token, base);
    return 'open';
  } catch (e) {
    if (!(e instanceof JoinError)) return null;
    if (e.problem === 'usedInvite') return 'used';
    if (e.problem === 'invalidInvite' || e.problem === 'hostingDisabled') return 'gone';
    return null;
  }
}

/** Redeems the hosted invitation (single use): my storage settings. Throws JoinError. */
export function redeemHostedInvite(h: InviteHost, name: string, base?: FetchLike): Promise<HostedConfig> {
  return acceptInvite(apiOf(h.server), h.server, h.token, base, name);
}

// ------------------------------------------------------------------ decisions (pure, tested)

/** The switch's remembered value on this device (on unless I turned it off). */
export const HOST_SWITCH_KEY = 'invite-host';

export function hostSwitchRemembered(): boolean {
  return getSetting(HOST_SWITCH_KEY) !== 'off';
}

export function rememberHostSwitch(on: boolean): void {
  setSetting(HOST_SWITCH_KEY, on ? 'on' : 'off');
}

/**
 * What "Add a friend" shows: nothing (my storage cannot host: today's invitation), the switch, or,
 * for a guest without credits left, "Your guest will choose their own storage".
 */
export type HostSwitchView = 'hidden' | 'switch' | 'noCredits';

export function hostSwitchView(target: Pick<HostTarget, 'kind'> | null, state: HostState | null): HostSwitchView {
  if (!target || !state) return 'hidden';
  if (state.canHost) return 'switch';
  return target.kind === 'guest' && state.credits === 0 ? 'noCredits' : 'hidden';
}

/** Whether the invitation carries a space: the switch shows and is on. */
export function hostsInvitee(view: HostSwitchView, on: boolean): boolean {
  return view === 'switch' && on;
}

/**
 * The invitee's side of an invitation that carries a space: none carried → nothing; I have a
 * storage → give it back; else → redeem it (my space, connected, before I answer).
 */
export function hostedPlan(i: { offer: boolean; hasStorage: boolean }): 'none' | 'release' | 'redeem' {
  if (!i.offer) return 'none';
  return i.hasStorage ? 'release' : 'redeem';
}
