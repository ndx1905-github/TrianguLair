/**
 * Hosted friend invitations (friendHost.ts): where my app asks, the switch (on by default,
 * remembered), credits (0 → "Your guest will choose their own storage"), the invitee's plan (a
 * storage already → given back), the host's tree.
 */
import type { FetchLike } from '@triangulair/storage';
import { beforeEach, describe, expect, it } from 'vitest';

import { clearSettings } from '../data/deviceSettings';
import type { HostedConfig, StorageConfig } from '../storage/config';
import { guestTree, type HostedGuest } from './api';
import {
  fetchHostState,
  fetchOfferStatus,
  friendHostTarget,
  hostedPlan,
  hostedServer,
  hostsInvitee,
  hostSwitchRemembered,
  hostSwitchView,
  mintHostedInvite,
  parseHostState,
  parseOfferStatus,
  redeemHostedInvite,
  releaseHostedInvite,
  rememberHostSwitch,
} from './friendHost';

const SERVER = 'https://cloud.example.org/nc';
const GUEST = 'abcdefghij0123456789';
const TOKEN = 'T'.repeat(43);
const hosted: HostedConfig = { kind: 'hosted', url: `${SERVER}/index.php/apps/triangulair/hosted/${GUEST}/files/`, readUrl: `${SERVER}/index.php/apps/triangulair/hosted/${GUEST}/pub/`, token: TOKEN, host: 'Dominique' };
const nextcloud = { kind: 'webdav', flavor: 'nextcloud', url: `${SERVER}/remote.php/dav/files/dom/TrianguLair/`, username: 'dom', password: 'App-Password-1', nextcloud: { server: SERVER } } as unknown as StorageConfig;
const noNc = { urls: null, loggedIn: false };

type Call = { url: string; init: RequestInit };
function fake(status: number, body: unknown, calls: Call[] = []): FetchLike {
  return async (url, init) => {
    calls.push({ url: String(url), init: (init ?? {}) as RequestInit });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
}

describe('where my app asks', () => {
  it('a hosted guest: their own invite route, with their token, no cookies', async () => {
    expect(hostedServer(hosted)).toEqual({ server: SERVER, guestBase: `${SERVER}/index.php/apps/triangulair/hosted/${GUEST}` });
    const calls: Call[] = [];
    const t = friendHostTarget(hosted, noNc, fake(200, { canHost: true, credits: 3 }, calls))!;
    expect(t).toMatchObject({ kind: 'guest', server: SERVER, url: `${SERVER}/index.php/apps/triangulair/hosted/${GUEST}/invite` });
    expect(await fetchHostState(t)).toEqual({ canHost: true, credits: 3 });
    expect((calls[0]!.init.headers as Record<string, string>)['X-TrianguLair-Token']).toBe(TOKEN);
    expect(calls[0]!.init.credentials).toBe('omit');
  });

  it('a Nextcloud user: the friend route with the app password (Basic)', async () => {
    const calls: Call[] = [];
    const t = friendHostTarget(nextcloud, noNc, fake(201, { invite: { token: TOKEN } }, calls))!;
    expect(t).toMatchObject({ kind: 'user', server: SERVER, url: `${SERVER}/index.php/apps/triangulair/api/v1/hosting/friend` });
    expect(await mintHostedInvite(t)).toEqual({ server: SERVER, token: TOKEN });
    expect((calls[0]!.init.headers as Record<string, string>)['Authorization']).toMatch(/^Basic /);
    expect(calls[0]!.init.method).toBe('POST');
  });

  it('another storage (or none, outside Nextcloud): nothing to ask, today\'s invitation', () => {
    const s3 = { kind: 's3', endpoint: 'https://s3.example', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's', region: 'r' } as unknown as StorageConfig;
    expect(friendHostTarget(s3, noNc)).toBeNull();
    expect(friendHostTarget(null, noNc)).toBeNull();
  });

  it('a refusal or a broken answer: no space (never an error on the screen)', async () => {
    const t = friendHostTarget(hosted, noNc, fake(403, { error: 'noCredits' }))!;
    expect(await mintHostedInvite(t)).toBeNull();
    expect(await fetchHostState(t)).toBeNull();
    expect(await mintHostedInvite(friendHostTarget(hosted, noNc, fake(201, { invite: { token: 'short' } }))!)).toBeNull();
    expect(parseHostState({ canHost: 'yes' })).toBeNull();
    expect(parseHostState({ canHost: true, credits: null })).toEqual({ canHost: true, credits: null });
  });

  it('giving back and redeeming go to the join routes of the server in the invitation', async () => {
    const calls: Call[] = [];
    await releaseHostedInvite({ server: SERVER, token: TOKEN }, fake(200, {}, calls));
    expect(calls[0]!.url).toBe(`${SERVER}/index.php/apps/triangulair/api/v1/join/release`);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ token: TOKEN });
    const c2: Call[] = [];
    const config = await redeemHostedInvite({ server: SERVER, token: TOKEN }, ' Sam ', fake(201, { guest: { guestId: GUEST, token: TOKEN, owner: 'Dominique' } }, c2));
    expect(c2[0]!.url).toBe(`${SERVER}/index.php/apps/triangulair/api/v1/join/accept`);
    expect(JSON.parse(String(c2[0]!.init.body))).toEqual({ token: TOKEN, name: 'Sam' });
    expect(config).toMatchObject({ kind: 'hosted', url: hosted.url, readUrl: hosted.readUrl, host: 'Dominique' });
  });
});

describe('the switch in "Add a friend"', () => {
  beforeEach(() => clearSettings());

  it('is on by default, and remembered', () => {
    expect(hostSwitchRemembered()).toBe(true);
    rememberHostSwitch(false);
    expect(hostSwitchRemembered()).toBe(false);
    rememberHostSwitch(true);
    expect(hostSwitchRemembered()).toBe(true);
  });

  it('shows only when my server lets me host; a guest at 0 credits reads "your guest will choose their own storage"', () => {
    const user = { kind: 'user' as const };
    const guest = { kind: 'guest' as const };
    expect(hostSwitchView(null, null)).toBe('hidden');
    expect(hostSwitchView(user, null)).toBe('hidden');
    expect(hostSwitchView(user, { canHost: true, credits: null })).toBe('switch');
    expect(hostSwitchView(user, { canHost: false, credits: null })).toBe('hidden'); // hosting off on the server
    expect(hostSwitchView(guest, { canHost: true, credits: 3 })).toBe('switch');
    expect(hostSwitchView(guest, { canHost: false, credits: 0 })).toBe('noCredits');
    expect(hostsInvitee('switch', true)).toBe(true);
    expect(hostsInvitee('switch', false)).toBe(false);
    expect(hostsInvitee('noCredits', true)).toBe(false);
    expect(hostsInvitee('hidden', true)).toBe(false);
  });
});

describe('the invitee', () => {
  it('redeems only without a storage; with one, gives it back', () => {
    expect(hostedPlan({ offer: false, hasStorage: false })).toBe('none');
    expect(hostedPlan({ offer: true, hasStorage: false })).toBe('redeem');
    expect(hostedPlan({ offer: true, hasStorage: true })).toBe('release');
  });
});

describe('the host\'s tree', () => {
  const g = (id: string, parent: string | null, createdAt: number): HostedGuest => ({ id: id.padEnd(20, '0'), label: id, quota: 1, used: 0, createdAt, lastActive: null, parent: parent?.padEnd(20, '0') ?? null, credits: 3, suspended: false, spaceDeleted: false });
  it('each guest\'s friends right under them; an inviter gone: at the top', () => {
    const list = [g('c', 'a', 3), g('a', null, 1), g('b', null, 2), g('d', 'c', 4), g('e', 'gone', 5)];
    expect(guestTree(list).map((x) => `${x.guest.label}:${x.depth}`)).toEqual(['a:0', 'c:1', 'd:2', 'b:0', 'e:0']);
  });
});

describe('a space I offered: taken?', () => {
  const PUB = `${SERVER}/index.php/apps/triangulair/hosted/${GUEST}/pub/`;

  it('asks my server with my app password, the token in the body', async () => {
    const calls: Call[] = [];
    const t = friendHostTarget(nextcloud, noNc, fake(200, { state: 'redeemed', readUrl: PUB }, calls))!;
    expect(await fetchOfferStatus(t, TOKEN)).toEqual({ state: 'redeemed', readUrl: PUB });
    expect(calls[0]!.url).toBe(`${SERVER}/index.php/apps/triangulair/api/v1/hosting/friend/status`);
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ token: TOKEN });
    expect((calls[0]!.init.headers as Record<string, string>)['Authorization']).toMatch(/^Basic /);
  });

  it('open, unknown, or an older server (404): nothing to adopt', async () => {
    expect(await fetchOfferStatus(friendHostTarget(nextcloud, noNc, fake(200, { state: 'open' }))!, TOKEN)).toEqual({ state: 'open' });
    expect(await fetchOfferStatus(friendHostTarget(nextcloud, noNc, fake(404, {}))!, TOKEN)).toBeNull();
  });

  it('a hosted guest asks its own route on the server that hosts it, with its token (the invitations it made)', async () => {
    const calls: Call[] = [];
    const t = friendHostTarget(hosted, noNc, fake(200, { state: 'redeemed', readUrl: PUB }, calls))!;
    expect(await fetchOfferStatus(t, TOKEN)).toEqual({ state: 'redeemed', readUrl: PUB });
    expect(calls[0]!.url).toMatch(/\/index\.php\/apps\/triangulair\/hosted\/[a-z0-9]{20}\/invite\/status$/);
    expect((calls[0]!.init.headers as Record<string, string>)['X-TrianguLair-Token']).toBeTruthy();
    expect(calls[0]!.init.credentials).toBe('omit');
    // A server older than the route: nothing known.
    expect(await fetchOfferStatus(friendHostTarget(hosted, noNc, fake(404, {}))!, TOKEN)).toBeNull();
  });

  it('only a guest’s read address on my own server', () => {
    expect(parseOfferStatus({ state: 'redeemed', readUrl: PUB }, SERVER)).toEqual({ state: 'redeemed', readUrl: PUB });
    expect(parseOfferStatus({ state: 'redeemed', readUrl: 'https://evil.example/index.php/apps/triangulair/hosted/abcdefghij0123456789/pub/' }, SERVER)).toBeNull();
    expect(parseOfferStatus({ state: 'redeemed', readUrl: `${SERVER}/remote.php/dav/files/x/` }, SERVER)).toBeNull();
    expect(parseOfferStatus({ state: 'redeemed' }, SERVER)).toBeNull();
    expect(parseOfferStatus(null, SERVER)).toBeNull();
  });
});
