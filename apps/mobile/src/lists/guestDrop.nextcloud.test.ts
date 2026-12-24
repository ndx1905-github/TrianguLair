/**
 * Suggestions without an account against a real Nextcloud with the TrianguLair app (CI job
 * "nextcloud app (docker)", from nextcloud/tests/smoke.sh; skipped elsewhere): the creator's app on
 * that Nextcloud (an app password, as a phone or "Add my phone"), its guest inbox and drop made by
 * the controller (`ensureGuestInbox`) after a first attempt that got no answer, the map published
 * to the Nextcloud, the public page reading it through the folder's public link and uploading a
 * maximal suggestion to the drop (the real PUT on public.php/dav), and the creator reading it from
 * its inbox. Then the administrator's sharing rules (outgoing federation off, enforced link
 * password and expiry, public uploads off), and the session way (the page inside Nextcloud: the
 * browser's session cookie and its CSRF token).
 *
 * Environment: TL_NC_URL (http://localhost:8080), TL_NC_USER, TL_NC_PASS (the login password),
 * TL_NC_APPPW (an app password of that user), TL_NC_OCC (the command running occ, e.g.
 * "docker exec -u www-data <container> php occ").
 */
import { execSync } from 'node:child_process';
import initSqlJs from 'sql.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ready } from '@triangulair/crypto';
import { DataStore } from '@triangulair/data';
import { HttpsReadOnlyAdapter, WebDavAdapter, type FetchLike, type StorageAdapter } from '@triangulair/storage';
import { SqliteStateStore, communityReady, listsReady, newGuestInbox, parseCommunityFragment, readCommunityByLink, type Suggestion } from '@triangulair/sync';

import { SqlJsDriver } from '../data/sqljsDriver';
import { createIdentity } from '../identity/create';
import { rotateStoredSharingKey } from '../storage/certify';
import type { StorageConfig } from '../storage/config';
import type { StorageAccess } from '../storage/interfaces';
import { setSessionToken } from '../nextcloud/session';
import { SyncController } from '../sync/controller';
import { openSyncKeys } from '../sync/keys';
import { sendGuestSuggestion } from '../viewer/guest';
import { putToDrop } from '../contacts/dropUpload';
import { upgradeToNextcloud } from '../storage/nextcloudDetect';
import { FolderMovedError, healNextcloudFolder, learnFileId, moveNextcloudFolder, onFolderMoved } from '../storage/nextcloudFolder';
import { writeAdapter } from '../storage/adapters';
import { checkDropHealth, makeDropResult, removeDrop } from './drops';

const NC = process.env['TL_NC_URL']?.replace(/\/+$/, '');
const USER = process.env['TL_NC_USER'] ?? 'admin';
const PASS = process.env['TL_NC_PASS'] ?? '';
const APPPW = process.env['TL_NC_APPPW'] ?? '';
const OCC = process.env['TL_NC_OCC'] ?? '';

const occ = (args: string) => execSync(`${OCC} ${args}`, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const basic = `Basic ${Buffer.from(`${USER}:${APPPW}`).toString('base64')}`;
const ocs = (path: string, init: RequestInit = {}) =>
  fetch(`${NC}/ocs/v2.php/${path}${path.includes('?') ? '&' : '?'}format=json`, { ...init, headers: { Authorization: basic, 'OCS-APIRequest': 'true', Accept: 'application/json', ...(init.headers as Record<string, string>) } });
const dav = (path: string, init: RequestInit = {}) => fetch(`${NC}/remote.php/dav/files/${USER}/${path}`, { ...init, headers: { Authorization: basic, ...(init.headers as Record<string, string>) } });
const sharingRule = (key: string, value: string | null) => occ(value === null ? `config:app:delete core ${key}` : `config:app:set core ${key} --value=${value}`);
/** Recent Nextcloud servers cache app settings for a few seconds: wait until the capabilities show a change made with occ. */
async function until(what: string, ok: (sharing: Record<string, unknown>) => boolean) {
  for (let i = 0; i < 40; i++) {
    const c = (await (await ocs('cloud/capabilities')).json()) as { ocs: { data: { capabilities: { files_sharing?: Record<string, unknown> } } } };
    if (ok(c.ocs.data.capabilities.files_sharing ?? {})) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`the server did not apply: ${what}`);
}
const pub = (s: Record<string, unknown>) => (s['public'] ?? {}) as Record<string, Record<string, unknown> | boolean>;
const outgoing = (s: Record<string, unknown>) => (s['federation'] as { outgoing?: boolean } | undefined)?.outgoing;

function memoryKV() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

/** Every field of a suggestion at its limit (it still seals within the drop's size cap). */
const maximal = (name: string): Suggestion => ({
  v: 1,
  kind: 'place',
  name: `${name} ${'a'.repeat(200 - name.length - 1)}`,
  where: 'w'.repeat(300),
  url: `https://example.org/${'u'.repeat(480)}`,
  text: 't'.repeat(2000),
  lat: 45.7578,
  lon: 4.832,
  from: 'Z'.repeat(80),
  at: '2026-12-23',
});
const details = { tags: Array.from({ length: 8 }, (_, i) => ({ name: `Catégorie ${i} ${'c'.repeat(20)}` })), other: 'o'.repeat(40), fav: 'love' as const, status: 'temp' as const };

let version = 0;

/** The creator's app on this Nextcloud: a new identity whose storage is `cfg()` (an app password), read by friends at `readUrl`. */
async function creatorApp(cfg: () => StorageConfig, location: string, readUrl: string): Promise<SyncController> {
  const SQL = await initSqlJs();
  const created = createIdentity({ primary: true });
  const rot = rotateStoredSharingKey(created.record, created.secrets, { location }, { kind: 'primary' });
  const driver = new SqlJsDriver(new SQL.Database());
  let n = 0;
  const store = DataStore.open({ driver, meId: created.record.owner, actor: '1'.padStart(32, '0'), newId: () => `id${++n}` });
  const storage = new WebDavAdapter({ baseUrl: (cfg() as { url: string }).url, auth: { username: USER, password: APPPW }, publicBaseUrl: readUrl, conditionalWrites: true });
  const access: StorageAccess = {
    config: cfg,
    writeAdapter: () => storage,
    readAdapter: () => new HttpsReadOnlyAdapter({ baseUrl: readUrl }),
    readAddress: () => location,
    redirects: () => [],
    republishPending: () => false,
    markRepublished: async () => {},
  };
  return new SyncController({
    store,
    state: new SqliteStateStore(driver),
    loadKeys: async () => openSyncKeys(created.record, { deviceKeys: created.secrets.deviceKeys, sharingKey: rot.sealedForThisDevice, syncKeys: null }),
    saveKeys: async () => {},
    access,
    readAdapter: (loc: string): StorageAdapter => {
      if (loc === location) return new HttpsReadOnlyAdapter({ baseUrl: readUrl });
      throw new Error(`no server at ${loc}`);
    },
    wipe: { secrets: async () => {}, data: async () => {} },
    onData: () => {},
    onChange: () => {},
    author: () => 'Creator',
  });
}

describe.skipIf(!NC)('suggestions without an account on a real Nextcloud', () => {
  const location = 'https://creator.example/tl/';
  let readUrl = '';
  let ctl: SyncController;
  let config: StorageConfig;
  let failOcs = false;
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    await ready();
    await listsReady();
    await communityReady();
    version = Number(((await (await fetch(`${NC}/status.php`)).json()) as { version: string }).version.split('.')[0]);
    // The user's TrianguLair folder as the Nextcloud app names it (drops are recognised under it), emptied.
    const app = (await (await fetch(`${NC}/index.php/apps/triangulair/api/v1/config`, { headers: { Authorization: basic, 'X-Requested-With': 'XMLHttpRequest' } })).json()) as { user: { folder: string; davUrl: string } };
    const folder = app.user.folder;
    const enc = folder.split('/').map(encodeURIComponent).join('/');
    await dav(enc, { method: 'DELETE' });
    for (let i = 1; i <= folder.split('/').length; i++) await dav(folder.split('/').slice(0, i).map(encodeURIComponent).join('/'), { method: 'MKCOL' });
    const r = await ocs('apps/files_sharing/api/v1/shares', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ path: `/${folder}`, shareType: '3', permissions: '1' }).toString() });
    const token = ((await r.json()) as { ocs: { data: { token: string } } }).ocs.data.token;
    readUrl = `${NC}/public.php/dav/files/${token}/`;
    config = {
      kind: 'webdav',
      flavor: 'nextcloud',
      url: app.user.davUrl,
      username: USER,
      password: APPPW,
      readUrl,
      conditionalWrites: true,
      nextcloud: { server: NC!, user: USER, shareLink: '' },
    };
    // The creator's app (its fetch is the global one: a first attempt is made to get no answer from OCS).
    vi.stubGlobal('fetch', ((i: RequestInfo | URL, init?: RequestInit) => (failOcs && String(i).includes('/ocs/') ? Promise.reject(new TypeError('Failed to fetch')) : realFetch(i, init))) as typeof fetch);
    ctl = await creatorApp(() => config, location, readUrl);
  }, 120_000);

  afterAll(() => {
    vi.unstubAllGlobals();
    if (OCC) for (const k of ['shareapi_enforce_links_password', 'shareapi_default_expire_date', 'shareapi_enforce_expire_date', 'shareapi_expire_after_n_days', 'shareapi_allow_public_upload']) sharingRule(k, null);
  });

  /**
   * The public page: the map as published (through the folder's public link), a suggestion sent to
   * its drops with the page's own code (viewer/guest.ts: X-Requested-With, the drop's password).
   * `origin`: the page's origin as a browser sends it (the page served by this Nextcloud's app: its own).
   */
  async function visitorSends(mapId: string, name: string, o: { app?: SyncController; location?: string; readUrl?: string; origin?: string } = {}) {
    const app = o.app ?? ctl;
    const loc = o.location ?? location;
    const read = o.readUrl ?? readUrl;
    const link = app.communityService()!.linkOf(mapId);
    const page = await readCommunityByLink(link, { readAdapter: (l) => (l === loc ? new HttpsReadOnlyAdapter({ baseUrl: read, fetch: realFetch as FetchLike }) : (undefined as never)) });
    const uuid = (parseCommunityFragment(link) as { uuid: string }).uuid;
    const f: FetchLike = o.origin ? (i, init) => realFetch(i, { ...init, headers: { ...(init?.headers as Record<string, string>), Origin: o.origin! } }) : (realFetch as FetchLike);
    const r = await sendGuestSuggestion(mapId, uuid, page.state.guests, maximal(name), 'https://app.example/', { kv: memoryKV(), x: details, fetch: f });
    return { r, guests: page.state.guests };
  }

  /** The creator's live TrianguLair notifications of drops, as Nextcloud's notifications API gives them. */
  async function dropNotifications() {
    const j = (await (await ocs('apps/notifications/api/v2/notifications')).json()) as { ocs: { data: { app: string; object_id: string; subject: string; message: string; link: string; datetime: string }[] } };
    return j.ocs.data.filter((n) => n.app === 'triangulair' && n.object_id === 'drop');
  }
  const userSetting = (key: string, value?: string): string => {
    try {
      return occ(value === undefined ? `user:setting ${USER} triangulair ${key}` : `user:setting ${USER} triangulair ${key} '${value}'`).trim();
    } catch {
      return '';
    }
  };
  const forgetUserSetting = (key: string) => {
    try {
      occ(`user:setting ${USER} triangulair ${key} --delete`);
    } catch {
      // not set
    }
  };

  it('Nextcloud 28: no public WebDAV, reported (nothing else to test there)', async () => {
    if (version >= 29) return;
    expect(await makeDropResult(config, newGuestInbox().id, { fetch: realFetch as FetchLike })).toEqual({ ok: false, problem: { code: 'noPublicDav' } });
  }, 60_000);

  it('a first attempt with no answer leaves the inbox without a drop; opening the map screen makes it; a maximal suggestion lands; the creator reads it', async () => {
    if (version < 29) return;
    // Outgoing federated shares off: public WebDAV then refuses uploads without X-Requested-With (the bug of beta.54).
    occ('config:app:set files_sharing outgoing_server2server_share_enabled --value=no');
    await until('outgoing federation off', (x) => outgoing(x) === false);
    failOcs = true;
    const mapId = await ctl.createCommunity('Bouchons', 'Admin');
    await ctl.ensureGuestInbox(mapId, { force: true });
    expect(ctl.communityService()!.local(mapId)!.guest!.drop).toBeUndefined();
    expect(ctl.guestDropStatus(mapId)).toMatchObject({ state: 'none', problem: { code: 'unreachable' } });
    failOcs = false;
    // Within the delay after a failure, a sync pass does not try again; the map screen does.
    expect(await ctl.ensureGuestInbox(mapId)).toBe(false);
    await new Promise((r) => setTimeout(r, 5_100));
    expect(await ctl.ensureGuestInbox(mapId, { force: true })).toBe(true);
    expect(ctl.guestDropStatus(mapId)).toMatchObject({ state: 'ready' });
    const drop = ctl.communityService()!.local(mapId)!.guest!.drop!;
    expect(drop).toMatchObject({ kind: 'webdav', url: expect.stringMatching(/\/public\.php\/dav\/files\/[^/]+\/$/), share: expect.stringMatching(/^\d+$/) });
    await ctl.publishNow();

    const { r, guests } = await visitorSends(mapId, 'Chez Léon');
    expect(guests.inboxes[0]!.drop).toEqual({ kind: 'webdav', url: (drop as { url: string }).url });
    expect(r).toEqual({ kind: 'sent' });
    const got = await ctl.refreshGuestSuggestions(mapId);
    expect(got).toHaveLength(1);
    expect(got[0]!.suggestion).toMatchObject({ kind: 'place', from: 'Z'.repeat(80) });
    expect((got[0]!.suggestion as { name: string }).name.startsWith('Chez Léon')).toBe(true);
    expect(got[0]!.details).toMatchObject({ fav: 'love', status: 'temp', other: 'o'.repeat(40) });
    occ('config:app:delete files_sharing outgoing_server2server_share_enabled');
    await until('outgoing federation on', (x) => outgoing(x) !== false);

    // The drop's share deleted in Files: the next check makes a new one, under an enforced link
    // password and expiry; the page sends the password; the creator reads the suggestion.
    sharingRule('shareapi_enforce_links_password', 'yes');
    sharingRule('shareapi_default_expire_date', 'yes');
    sharingRule('shareapi_enforce_expire_date', 'yes');
    sharingRule('shareapi_expire_after_n_days', '7');
    await until('enforced link password and expiry', (x) => (pub(x)['password'] as Record<string, unknown>)?.['enforced'] === true && (pub(x)['expire_date'] as Record<string, unknown>)?.['enforced'] === true);
    expect((await ocs(`apps/files_sharing/api/v1/shares/${(drop as { share: string }).share}`, { method: 'DELETE' })).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 5_100));
    expect(await ctl.ensureGuestInbox(mapId, { force: true })).toBe(true);
    const st = ctl.guestDropStatus(mapId);
    expect(st).toMatchObject({ state: 'ready', passwordEnforced: true, expires: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
    const drop2 = ctl.communityService()!.local(mapId)!.guest!.drop as { url: string; password?: string };
    expect(drop2.url).not.toBe((drop as { url: string }).url);
    expect(drop2.password).toMatch(/^[\x21-\x7e]{24}$/);
    await ctl.publishNow();
    const second = await visitorSends(mapId, 'Chez Paul');
    expect(second.guests.inboxes[0]!.drop).toMatchObject({ password: drop2.password });
    expect(second.r).toEqual({ kind: 'sent' });
    const got2 = await ctl.refreshGuestSuggestions(mapId);
    expect(got2.map((g) => (g.suggestion as { name: string }).name.split(' ').slice(0, 2).join(' ')).sort()).toEqual(['Chez Léon', 'Chez Paul']);
    // Without the password, Nextcloud refuses it (the page would give the link, with the status).
    expect(await putToDrop({ kind: 'webdav', url: drop2.url }, 'lz0abz-AAAAAAAAAAAA.tls', new Uint8Array(10), { fetch: realFetch as FetchLike })).toEqual({ ok: false, status: 401 });
  }, 180_000);

  it('public uploads turned off by the administrator: no drop, and the reason is clear', async () => {
    if (version < 29) return;
    sharingRule('shareapi_allow_public_upload', 'no');
    try {
      await until('public uploads off', (x) => pub(x)['upload'] === false);
      expect(await makeDropResult(config, newGuestInbox().id, { fetch: realFetch as FetchLike })).toMatchObject({ ok: false, problem: { code: 'uploadDisabled' } });
    } finally {
      sharingRule('shareapi_allow_public_upload', null);
      await until('public uploads on', (x) => pub(x)['upload'] !== false);
    }
  }, 120_000);

  it('the page inside Nextcloud (the browser session and its CSRF token): the OCS share is made, the drop takes uploads', async () => {
    if (version < 29) return;
    for (const k of ['shareapi_enforce_links_password', 'shareapi_default_expire_date', 'shareapi_enforce_expire_date']) sharingRule(k, null);
    await until('no enforced link password', (x) => (pub(x)['password'] as Record<string, unknown>)?.['enforced'] !== true);
    const jar = new Map<string, string>();
    const keep = (res: Response) => {
      for (const c of res.headers.getSetCookie()) {
        const [kv] = c.split(';');
        const at = kv!.indexOf('=');
        jar.set(kv!.slice(0, at), kv!.slice(at + 1));
      }
      return res;
    };
    const cookieFetch: FetchLike = async (i, init) => {
      const h = new Headers(init?.headers);
      // `credentials: 'omit'` (a drop upload, as the page sends it): no cookie sent, none kept (as a browser).
      if (init?.credentials === 'omit') return realFetch(i, { ...init, headers: h, redirect: 'manual' });
      if (jar.size) h.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
      return keep(await realFetch(i, { ...init, headers: h, redirect: 'manual' }));
    };
    const login = await (await cookieFetch(`${NC}/index.php/login`, {})).text();
    const ltoken = /data-requesttoken="([^"]+)"/.exec(login)?.[1] ?? '';
    await cookieFetch(`${NC}/index.php/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: NC! },
      body: new URLSearchParams({ user: USER, password: PASS, requesttoken: ltoken, timezone: 'UTC', timezone_offset: '0' }).toString(),
    });
    const conf = (await (await cookieFetch(`${NC}/index.php/apps/triangulair/api/v1/config`, { headers: { 'X-Requested-With': 'XMLHttpRequest' } })).json()) as { user?: { requestToken?: string } };
    const token = conf.user?.requestToken ?? '';
    expect(token).not.toBe('');
    setSessionToken(token, async () => token);
    const session: StorageConfig = { ...config, password: '', nextcloud: { server: NC!, user: USER, shareLink: '', session: true } } as StorageConfig;
    const id = newGuestInbox().id;
    const r = await makeDropResult(session, id, { fetch: cookieFetch });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await checkDropHealth(session, id, r.drop, { fetch: cookieFetch, probe: true })).toMatchObject({ state: 'ok' });
    await removeDrop(session, r.drop, { fetch: cookieFetch });
    expect(await checkDropHealth(session, id, r.drop, { fetch: cookieFetch })).toEqual({ state: 'gone' });
  }, 120_000);

  it('a visitor’s suggestion notifies the creator in Nextcloud and wakes their installed web app: the drop made by the app (self-healing), the page’s upload from the same origin, the app’s storage naming the Nextcloud app’s folder or another one (settings typed as WebDAV)', async () => {
    if (version < 29) return;
    // Another folder than the Nextcloud app's setting, as settings typed as « WebDAV » may name (the report of 0.9.0-beta.57).
    const other = `TL e2e ${Date.now()}/Lieux TL`;
    for (let i = 1; i <= other.split('/').length; i++) await dav(other.split('/').slice(0, i).map(encodeURIComponent).join('/'), { method: 'MKCOL' });
    const share = await ocs('apps/files_sharing/api/v1/shares', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ path: `/${other}`, shareType: '3', permissions: '1' }).toString() });
    const otherRead = `${NC}/public.php/dav/files/${((await share.json()) as { ocs: { data: { token: string } } }).ocs.data.token}/`;
    const otherConfig: StorageConfig = { kind: 'webdav', flavor: 'generic', url: `${NC}/remote.php/dav/files/${USER}/${other.split('/').map(encodeURIComponent).join('/')}/`, username: USER, password: APPPW, readUrl: otherRead, conditionalWrites: true } as StorageConfig;
    const otherLocation = 'https://creator-b.example/tl/';
    const cases = [
      { what: 'the Nextcloud app’s folder', app: ctl, location, readUrl },
      { what: 'another folder (settings typed as WebDAV)', app: await creatorApp(() => otherConfig, otherLocation, otherRead), location: otherLocation, readUrl: otherRead },
    ];
    try {
      for (const c of cases) {
        // A fresh start: the app's What's new seen (DELETE api/v1/notify: no notification, no recent
        // alert that would coalesce the next one), one installed web app subscribed.
        const seen = await fetch(`${NC}/index.php/apps/triangulair/api/v1/notify`, { method: 'DELETE', headers: { Authorization: basic, 'OCS-APIRequest': 'true', 'X-Requested-With': 'XMLHttpRequest' } });
        expect(seen.status, c.what).toBe(200);
        expect(await dropNotifications(), c.what).toEqual([]);
        for (const k of ['notify_drop_count', 'notify_drop_at', 'push_sent_at']) forgetUserSetting(k);
        userSetting('push_subscriptions', JSON.stringify(['https://fcm.googleapis.com/fcm/send/tl-e2e']));
        const start = Math.floor(Date.now() / 1000) - 1;
        const mapId = await c.app.createCommunity(`Carte ${c.what}`, 'Admin');
        expect(await c.app.ensureGuestInbox(mapId, { force: true }), c.what).toBe(true);
        expect(c.app.guestDropStatus(mapId), c.what).toMatchObject({ state: 'ready' });
        await c.app.publishNow();
        const { r } = await visitorSends(mapId, 'Chez Lucie', { app: c.app, location: c.location, readUrl: c.readUrl, origin: NC! });
        expect(r, c.what).toEqual({ kind: 'sent' });
        expect(await c.app.refreshGuestSuggestions(mapId), c.what).toHaveLength(1);
        // The Nextcloud notification (row in oc_notifications, as the notifications API renders it).
        const n = await dropNotifications();
        expect(n, c.what).toHaveLength(1);
        expect(n[0], c.what).toMatchObject({ subject: 'New content to moderate in TrianguLair', message: 'Suggestions or answers waiting: 1', link: expect.stringMatching(/\/index\.php\/apps\/triangulair\/web\/whatsnew$/) });
        expect(Date.parse(n[0]!.datetime) / 1000, c.what).toBeGreaterThanOrEqual(start);
        // The Web Push on the same event (the push service's answer does not matter here).
        expect(Number(userSetting('push_sent_at')), c.what).toBeGreaterThanOrEqual(start);
        await removeDrop(c.app === ctl ? config : otherConfig, c.app.communityService()!.local(mapId)!.guest!.drop, { fetch: realFetch as FetchLike });
      }
    } finally {
      forgetUserSetting('push_subscriptions');
      await dav(encodeURIComponent(other.split('/')[0]!), { method: 'DELETE' });
    }
  }, 180_000);

  it('settings stored as generic WebDAV (no Nextcloud fields, the dav/files or the legacy webdav address) still get a working drop, and are recognized as Nextcloud ones', async () => {
    if (version < 29) return;
    const folder = /\/remote\.php\/dav\/files\/[^/]+\/(.+)$/.exec((config as { url: string }).url)![1]!;
    const { nextcloud: _nc, ...bare } = config as Extract<StorageConfig, { kind: 'webdav' }>;
    const generic: StorageConfig = { ...bare, flavor: 'generic' };
    const legacy: StorageConfig = { ...generic, url: `${NC}/remote.php/webdav/${folder}` };
    for (const c of [generic, legacy]) {
      const id = newGuestInbox().id;
      const r = await makeDropResult(c, id, { fetch: realFetch as FetchLike });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(await checkDropHealth(c, id, r.drop, { fetch: realFetch as FetchLike, probe: true })).toMatchObject({ state: 'ok' });
      await removeDrop(c, r.drop, { fetch: realFetch as FetchLike });
    }
    // Marked as Nextcloud settings when the folder is the one the Nextcloud form makes ("TrianguLair" at the root).
    const up = await upgradeToNextcloud(legacy, { fetch: realFetch as FetchLike });
    if (decodeURIComponent(folder).replace(/\/$/, '') === 'TrianguLair') {
      expect(up).toMatchObject({ flavor: 'nextcloud', url: (config as { url: string }).url, nextcloud: { server: NC } });
    } else {
      expect(up).toBeNull();
    }
  }, 120_000);

  it('the folder moved or renamed after it was made: settings heal by file id, the read link still serves, the drop still takes uploads, the Nextcloud app follows', async () => {
    if (version < 29) return;
    const appFolder = async () => ((await (await fetch(`${NC}/index.php/apps/triangulair/api/v1/config`, { headers: { Authorization: basic, 'X-Requested-With': 'XMLHttpRequest' } })).json()) as { user: { folder: string; davUrl: string } }).user;
    const before = await appFolder();
    const c0 = (await learnFileId(config, { fetch: realFetch as FetchLike })) as Extract<StorageConfig, { kind: 'webdav' }>;
    expect(c0?.nextcloud?.fileId).toMatch(/^\d+$/);
    await realFetch(`${c0.url}moved-probe.txt`, { method: 'PUT', headers: { Authorization: basic }, body: 'still here' });
    const id = newGuestInbox().id;
    const made = await makeDropResult(c0, id, { fetch: realFetch as FetchLike });
    expect(made).toMatchObject({ ok: true });
    if (!made.ok) return;
    const target = `Moved ${Date.now()}/TL renamed`;
    try {
      // 1. Renamed elsewhere (as in Nextcloud Files: a WebDAV MOVE the app does not know about).
      const dest = `${NC}/remote.php/dav/files/${encodeURIComponent(USER)}/${target.split('/').map(encodeURIComponent).join('/')}/`;
      await dav(encodeURIComponent(target.split('/')[0]!), { method: 'MKCOL' });
      expect((await realFetch(c0.url, { method: 'MOVE', headers: { Authorization: basic, Destination: dest, Overwrite: 'F' } })).status).toBe(201);
      // A write at the old address stops and reports the new one (no empty folder made there).
      const seen: string[] = [];
      const off = onFolderMoved((c) => seen.push(c.url));
      try {
        await expect(writeAdapter(c0, { fetch: realFetch as FetchLike }).put('index-probe.bin', new Uint8Array(1))).rejects.toBeInstanceOf(FolderMovedError);
      } finally {
        off();
      }
      expect(seen).toEqual([dest]);
      expect((await realFetch(c0.url, { method: 'PROPFIND', headers: { Authorization: basic, Depth: '0' } })).status).toBe(404);
      const healed = await healNextcloudFolder(c0, { fetch: realFetch as FetchLike });
      expect(healed?.url).toBe(dest);
      // The certified read address (the folder's share) and the drop (a share of its inbox) follow it.
      expect(await (await realFetch(`${readUrl}moved-probe.txt`)).text()).toBe('still here');
      expect(await checkDropHealth(healed!, id, made.drop, { fetch: realFetch as FetchLike, probe: true })).toMatchObject({ state: 'ok' });
      // The Nextcloud app's folder setting follows (by file id).
      expect((await appFolder()).folder).toBe(target);
      // 2. Moved back by the app (« Déplacer ou renommer le dossier »): a MOVE, nothing copied.
      const back = await moveNextcloudFolder(healed, before.folder, { fetch: realFetch as FetchLike });
      expect(back.url).toBe(before.davUrl);
      expect(await (await realFetch(`${readUrl}moved-probe.txt`)).text()).toBe('still here');
      expect((await appFolder()).folder).toBe(before.folder);
    } finally {
      await removeDrop(c0, made.drop, { fetch: realFetch as FetchLike });
      await dav(encodeURIComponent(target.split('/')[0]!), { method: 'DELETE' });
    }
  }, 120_000);
});
