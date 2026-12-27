/**
 * Hosted guests (src/hosted) and "Open full screen on this computer" (src/nextcloud/install.ts):
 * the invitation link, the acceptance answer checked, the guest's storage settings and adapter,
 * the owner's overview, and the computer's own settings and install way.
 */
import { HostedAdapter } from '@triangulair/storage';
import { describe, expect, it } from 'vitest';

import { phoneStorageConfig, sessionStorageConfig } from '../nextcloud/storage';
import { computerStorageConfig, computerUrl, installWay, standaloneReady } from '../nextcloud/install';
import { writeAdapter } from '../storage/adapters';
import { parseConfig, protocolOf, sameStorage } from '../storage/config';
import { parseStorageState, serializeStorageState, LOCAL_ONLY } from '../storage/state';
import { acceptInvite, fetchInviteInfo, hostedConfigFrom, joinTokenOf, joinUrl, JoinError, parseOverview } from './api';
import { isHosted, parsePending } from './pending';

const SERVER = 'https://cloud.example.org/nextcloud';
const API = `${SERVER}/index.php/apps/triangulair/api/v1`;
const WEB = `${SERVER}/index.php/apps/triangulair/web`;
const TOKEN = 'a'.repeat(20) + 'B'.repeat(23);
const GUEST = 'k3j4h5g6f7d8s9a0q1w2';

describe('the invitation link', () => {
  it('takes the token from the fragment (or ?t=), nothing else', () => {
    expect(joinUrl(`${WEB}/`, TOKEN)).toBe(`${WEB}/join#${TOKEN}`);
    expect(joinTokenOf(`#${TOKEN}`)).toBe(TOKEN);
    expect(joinTokenOf('', `?t=${TOKEN}`)).toBe(TOKEN);
    expect(joinTokenOf('#short')).toBeNull();
    expect(joinTokenOf(`#${TOKEN}/../x`)).toBeNull();
    expect(joinTokenOf(null, null)).toBeNull();
  });
});

describe('accepting', () => {
  const answer = { guestId: GUEST, token: TOKEN, owner: 'Dominique', quota: 104857600, writeUrl: 'https://elsewhere.example.net/x', readUrl: 'https://elsewhere.example.net/y' };

  it('builds the addresses on this server, from the guest id only', () => {
    const c = hostedConfigFrom(answer, SERVER);
    expect(c).toEqual({
      kind: 'hosted',
      url: `${SERVER}/index.php/apps/triangulair/hosted/${GUEST}/files/`,
      token: TOKEN,
      readUrl: `${SERVER}/index.php/apps/triangulair/hosted/${GUEST}/pub/`,
      host: 'Dominique',
    });
    expect(() => hostedConfigFrom({ ...answer, guestId: '../x' }, SERVER)).toThrow(JoinError);
    expect(() => hostedConfigFrom({ ...answer, token: 'x' }, SERVER)).toThrow(JoinError);
  });

  it('posts the token in the body, without cookies, and maps refusals', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init! });
      return new Response(JSON.stringify(String(url).endsWith('/info') ? { invite: { owner: 'Dominique', expiresAt: 1, quota: 5 } } : { guest: answer }), { status: 200 });
    };
    expect(await fetchInviteInfo(API, TOKEN, ok)).toEqual({ owner: 'Dominique', expiresAt: 1, quota: 5 });
    const c = await acceptInvite(API, SERVER, TOKEN, ok);
    expect(c.kind).toBe('hosted');
    expect(calls[1]!.url).toBe(`${API}/join/accept`);
    expect(calls[1]!.init.credentials).toBe('omit');
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ token: TOKEN });
    expect(calls.every((x) => !x.url.includes(TOKEN))).toBe(true);
    const status = (s: number, body: object = {}) => async () => new Response(JSON.stringify(body), { status: s });
    await expect(acceptInvite(API, SERVER, TOKEN, status(404, { error: 'invalidInvite' }))).rejects.toMatchObject({ problem: 'invalidInvite' });
    await expect(acceptInvite(API, SERVER, TOKEN, status(404, { error: 'hostingDisabled' }))).rejects.toMatchObject({ problem: 'hostingDisabled' });
    await expect(acceptInvite(API, SERVER, TOKEN, status(429))).rejects.toMatchObject({ problem: 'tooMany' });
  });
});

describe('the guest\'s storage settings', () => {
  const c = hostedConfigFrom({ guestId: GUEST, token: TOKEN, owner: 'Dominique' }, SERVER);

  it('round-trip through the secret store and the pending slot', () => {
    expect(parseConfig(JSON.parse(JSON.stringify(c)))).toEqual(c);
    const st = parseStorageState(serializeStorageState({ ...LOCAL_ONLY, current: c }));
    expect(st.current).toEqual(c);
    expect(parsePending(JSON.stringify(c))).toEqual(c);
    expect(parsePending('{"kind":"https","readUrl":"https://x.example.org/"}')).toBeNull();
    expect(parsePending('nope')).toBeNull();
    expect(isHosted(c)).toBe(true);
    expect(protocolOf(c)).toBe('hosted');
    expect(sameStorage(c, { ...c, token: 'other' })).toBe(true);
  });

  it('write with the hosted adapter (the token, the public read address)', () => {
    const a = writeAdapter(c);
    expect(a).toBeInstanceOf(HostedAdapter);
    expect(a.capabilities.publicUrl('index.json')).toBe(`${c.readUrl}index.json`);
    expect(a.capabilities.conditionalWrites).toBe(true);
  });
});

describe('the owner\'s overview', () => {
  it('keeps what the owner may see, drops broken guests', () => {
    const o = parseOverview({
      settings: { enabled: true, defaultQuota: 1, maxQuota: 2 },
      invites: [{ id: 3, label: 'Sam', expiresAt: 9 }],
      guests: [{ id: GUEST, label: null, quota: 10, used: 4, createdAt: 1, lastActive: null }, { id: '../x' }],
    });
    expect(o.enabled).toBe(true);
    expect(o.invites).toEqual([{ id: 3, label: 'Sam', expiresAt: 9, parent: null }]);
    expect(o.guests).toEqual([{ id: GUEST, label: null, quota: 10, used: 4, createdAt: 1, lastActive: null, parent: null, credits: 0, suspended: false, spaceDeleted: false }]);
    expect(o.defaultCredits).toBe(3);
  });
});

describe('this computer', () => {
  const user = { uid: 'dominique', displayName: 'Dominique', folder: 'TrianguLair', davUrl: `${SERVER}/remote.php/dav/files/dominique/TrianguLair/`, requestToken: 'csrf' };
  const session = sessionStorageConfig(SERVER, user, `${SERVER}/public.php/dav/files/Ab12/`, `${SERVER}/s/Ab12`);
  const creds = { loginName: 'dominique', appPassword: 'App-Password-1' };

  it('gets its own app password for the same folder and read address', () => {
    expect(computerUrl(`${WEB}/`)).toBe(`${WEB}/computer`);
    expect(standaloneReady(session, SERVER)).toBe(false);
    const own = computerStorageConfig(session, SERVER, user, creds);
    expect(own).toEqual(phoneStorageConfig(SERVER, user, session.readUrl, creds, session.nextcloud!.shareLink));
    expect(own.nextcloud?.session).toBeUndefined();
    expect(standaloneReady(own, SERVER)).toBe(true);
    expect(standaloneReady(own, 'https://other.example.org')).toBe(false);
    // Another account (another folder): refused, nothing replaced.
    expect(() => computerStorageConfig(session, SERVER, { ...user, davUrl: `${SERVER}/remote.php/dav/files/sam/TrianguLair/` }, creds)).toThrow('otherFolder');
    expect(() => computerStorageConfig(null, SERVER, user, creds)).toThrow('otherFolder');
  });

  it('knows how each browser installs the app', () => {
    const chrome = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
    const safariMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    expect(installWay({ userAgent: chrome, standalone: true, promptReady: true })).toBe('installed');
    expect(installWay({ userAgent: chrome, standalone: false, promptReady: true })).toBe('prompt');
    expect(installWay({ userAgent: chrome, standalone: false, promptReady: false })).toBe('menu');
    expect(installWay({ userAgent: safariMac, standalone: false, promptReady: false })).toBe('safari-dock');
    expect(installWay({ userAgent: safariMac, standalone: false, promptReady: false, touchPoints: 5 })).toBe('ios-home');
    expect(installWay({ userAgent: iphone, standalone: false, promptReady: false })).toBe('ios-home');
    expect(installWay({ userAgent: firefox, standalone: false, promptReady: false })).toBe('firefox');
  });
});

describe('the folder layout (TrianguLair › My places, TrianguLair › Guests)', () => {
  it('the host sees a guest whose folder was deleted by hand, and the parent folder shared', () => {
    const o = parseOverview({ settings: { enabled: true }, parentShared: true, guests: [{ id: GUEST, quota: 1, used: 0, createdAt: 1, spaceDeleted: true }] });
    expect(o.parentShared).toBe(true);
    expect(o.guests[0]!.spaceDeleted).toBe(true);
    expect(parseOverview({ settings: {} }).parentShared).toBe(false);
  });

  it('the guest learns their space was deleted only from 410 spaceDeleted', async () => {
    const { spaceDeleted } = await import('./spaceCheck');
    const c = hostedConfigFrom({ guestId: GUEST, token: 'T'.repeat(43), owner: 'Dom' }, SERVER);
    const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    expect(await spaceDeleted(c, answer(410, { error: 'spaceDeleted' }))).toBe(true);
    expect(await spaceDeleted(c, answer(200, { canHost: true, credits: 3 }))).toBe(false);
    expect(await spaceDeleted(c, answer(401, { error: 'unauthorized' }))).toBe(false);
    expect(await spaceDeleted(c, async () => Promise.reject(new Error('offline')))).toBe(false);
  });
});
