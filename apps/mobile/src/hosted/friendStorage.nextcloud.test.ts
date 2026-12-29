/**
 * A friend accepted without storage takes the space I offered on my Nextcloud, against a real
 * Nextcloud with the TrianguLair app (CI job "nextcloud app (docker)", from nextcloud/tests/smoke.sh;
 * skipped elsewhere). The user report of 0.9.0-beta.67: Hugo (a user of the Nextcloud) accepted
 * Fred, who answered without storage; Hugo offered Fred a space (« Offrir un espace sur mon
 * Nextcloud »); Fred's app took it and published there, but Hugo's app never learnt Fred's read
 * address: « Offert : son application le prend à sa prochaine mise à jour », « sa clé n'a pas pu être
 * vérifiée », « F n'a pas encore de stockage : rien à lire ».
 *
 * Here, without any action of either after the offer: Hugo's app publishes a request for Fred's
 * address (a drop on his Nextcloud, sealed to Fred's key: Nextcloud 29 and later, which have public
 * WebDAV); Fred's app, once on its space, sends its certificate there; Hugo's next pass adopts Fred's
 * address (his index verified there), follows him and reads his places. Hugo's server also says the
 * offer was redeemed, with the space's read address (the way Hugo's app learns it on Nextcloud 28,
 * and from a friend's app that is older): adopted the same way.
 *
 * Environment: TL_NC_URL (http://localhost:8080), TL_NC_USER, TL_NC_APPPW (an app password of that
 * user, hosting enabled).
 */
import initSqlJs from 'sql.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { ready } from '@triangulair/crypto';
import { DataStore } from '@triangulair/data';
import { HttpsReadOnlyAdapter, WebDavAdapter, type StorageAdapter } from '@triangulair/storage';
import { ADDRESS_DROPS_PREF, SqliteStateStore, communityReady, listsReady, parseAddressDrops } from '@triangulair/sync';

import { SqlJsDriver } from '../data/sqljsDriver';
import { createIdentity, type CreatedIdentity } from '../identity/create';
import { rotateStoredSharingKey } from '../storage/certify';
import type { HostedConfig, StorageConfig } from '../storage/config';
import type { StorageAccess } from '../storage/interfaces';
import { writeAdapter } from '../storage/adapters';
import { memoryKV, memorySecrets } from '../contacts/local';
import { createContactsService } from '../contacts/service';
import { SyncController } from '../sync/controller';
import { openSyncKeys } from '../sync/keys';
import { fetchOfferStatus, friendHostTarget, mintHostedInvite, redeemHostedInvite } from './friendHost';
import { offerAction, offerExpiry } from './hostOffers';

const NC = process.env['TL_NC_URL']?.replace(/\/+$/, '');
const USER = process.env['TL_NC_USER'] ?? 'admin';
const APPPW = process.env['TL_NC_APPPW'] ?? '';
const basic = `Basic ${Buffer.from(`${USER}:${APPPW}`).toString('base64')}`;
const ocs = (path: string, init: RequestInit = {}) =>
  fetch(`${NC}/ocs/v2.php/${path}${path.includes('?') ? '&' : '?'}format=json`, { ...init, headers: { Authorization: basic, 'OCS-APIRequest': 'true', Accept: 'application/json', ...(init.headers as Record<string, string>) } });
const dav = (path: string, init: RequestInit = {}) => fetch(`${NC}/remote.php/dav/files/${USER}/${path}`, { ...init, headers: { Authorization: basic, ...(init.headers as Record<string, string>) } });

/** Certified read addresses are https on a public host: this server under public names. */
const PUBLIC = 'https://cloud-fs.example';
const HUGO = 'https://hugo-fs.example/tl/';
const publicName = (u: string) => u.replace(NC!, PUBLIC);
let hugoReadUrl = '';
const reader = (loc: string): StorageAdapter => {
  if (loc === HUGO) return new HttpsReadOnlyAdapter({ baseUrl: hugoReadUrl });
  if (loc.startsWith(PUBLIC)) return new HttpsReadOnlyAdapter({ baseUrl: loc.replace(PUBLIC, NC!) });
  throw new Error(`no server at ${loc}`);
};

interface App {
  created: CreatedIdentity;
  sharingKey: string;
  config: StorageConfig | null;
  storage: StorageAdapter | null;
  location: string | undefined;
  store: DataStore;
  ctl: SyncController;
}

let ids = 0;
async function app(name: string): Promise<App> {
  const SQL = await initSqlJs();
  const created = createIdentity({ primary: true });
  const driver = new SqlJsDriver(new SQL.Database());
  const store = DataStore.open({ driver, meId: created.record.owner, actor: (++ids).toString(16).padStart(32, '0'), newId: () => `id${name}${++ids}` });
  const a = { created, sharingKey: created.secrets.sharingKey, config: null, storage: null, location: undefined, store } as unknown as App;
  const access: StorageAccess = {
    config: () => a.config,
    writeAdapter: () => a.storage,
    readAdapter: () => (a.location ? reader(a.location) : null),
    readAddress: () => a.location,
    redirects: () => [],
    republishPending: () => false,
    markRepublished: async () => {},
  } as unknown as StorageAccess;
  a.ctl = new SyncController({
    store,
    state: new SqliteStateStore(driver),
    loadKeys: async () => openSyncKeys(created.record, { deviceKeys: created.secrets.deviceKeys, sharingKey: a.sharingKey, syncKeys: null }),
    saveKeys: async () => {},
    access,
    readAdapter: reader,
    wipe: { secrets: async () => {}, data: async () => {} },
    onData: () => {},
    onChange: () => {},
    author: () => name,
  });
  return a;
}

/** A storage connected: its read address certified (rotation + 1), a new engine. */
async function connect(a: App, config: StorageConfig, storage: StorageAdapter, location: string): Promise<void> {
  const rot = rotateStoredSharingKey(a.created.record, { ...a.created.secrets, sharingKey: a.sharingKey }, { location }, { kind: 'primary' });
  a.sharingKey = rot.sealedForThisDevice;
  a.config = config;
  a.storage = storage;
  a.location = location;
  await a.ctl.rebuild();
}

const place = (id: number, name: string) => ({ osm: { type: 'node' as const, id }, name, category: 'amenity=restaurant', geometry: { type: 'Point' as const, coordinates: [2.35 + id * 1e-4, 48.85 + id * 1e-4] } });
const theirPlaces = (a: App, owner: string) => a.store.repo.db.all<{ name: string }>(`SELECT p.name FROM saves s JOIN places p ON p.id = s.place_id WHERE s.owner_id = ? AND s.deleted_at IS NULL ORDER BY p.name`, [owner]).map((r) => r.name);

let version = 0;

describe.skipIf(!NC)('a friend accepted without storage takes the space I offered, on a real Nextcloud', () => {
  let hugoConfig: StorageConfig;

  beforeAll(async () => {
    await ready();
    await listsReady();
    await communityReady();
    version = Number(((await (await fetch(`${NC}/status.php`)).json()) as { version: string }).version.split('.')[0]);
    // The user's TrianguLair folder as the Nextcloud app names it (drops are recognised under it), emptied, shared read-only.
    const cfg = (await (await fetch(`${NC}/index.php/apps/triangulair/api/v1/config`, { headers: { Authorization: basic, 'X-Requested-With': 'XMLHttpRequest' } })).json()) as { user: { folder: string; davUrl: string } };
    const folder = cfg.user.folder;
    await dav(folder.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE' });
    for (let i = 1; i <= folder.split('/').length; i++) await dav(folder.split('/').slice(0, i).map(encodeURIComponent).join('/'), { method: 'MKCOL' });
    const r = await ocs('apps/files_sharing/api/v1/shares', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ path: `/${folder}`, shareType: '3', permissions: '1' }).toString() });
    const token = ((await r.json()) as { ocs: { data: { token: string } } }).ocs.data.token;
    hugoReadUrl = `${NC}/public.php/dav/files/${token}/`;
    hugoConfig = { kind: 'webdav', flavor: 'nextcloud', url: cfg.user.davUrl, username: USER, password: APPPW, readUrl: HUGO, conditionalWrites: true, nextcloud: { server: NC!, user: USER, shareLink: '' } } as StorageConfig;
  }, 120_000);

  it('Hugo learns Fred’s address and reads his places without any action', async () => {
    const hugo = await app('Hugo');
    const fred = await app('Fred');
    // Nextcloud 28 has no public WebDAV: a user's own storage there cannot be read by friends at all
    // (nextcloud/config.ts `publicDavMissing`), so this case does not arise (smoke.sh checks the status route).
    if (version < 29) return;
    const hugoStorage = new WebDavAdapter({ baseUrl: (hugoConfig as { url: string }).url, auth: { username: USER, password: APPPW }, publicBaseUrl: hugoReadUrl, conditionalWrites: true });
    await connect(hugo, hugoConfig, hugoStorage, HUGO);
    hugo.store.putSave({ place: place(1, 'Chez Hugo') });
    await hugo.ctl.refresh();
    await fred.ctl.refresh();
    const hs = await createContactsService({ port: hugo.ctl.port()!, local: memoryKV(), secrets: memorySecrets(), onName: (o, n) => hugo.ctl.nameContact(o, n) });
    const fs = await createContactsService({ port: fred.ctl.port()!, local: memoryKV(), secrets: memorySecrets(), onName: (o, n) => fred.ctl.nameContact(o, n) });

    // Fred answers without storage; Hugo accepts the request: a contact without read address.
    const inv = await hs.createInvitation({ name: 'Fred' });
    const opened = await fs.openInvitation(inv.link);
    const { link } = await fs.answerInvitation(opened.token, { name: 'Hugo', shareBack: true });
    expect(theirPlaces(fred, hugo.created.record.owner)).toEqual(['Chez Hugo']);
    await hs.receiveAnswer(link);
    const fredId = fred.created.record.owner;
    await hs.acceptAnswer(inv.id, fredId, { name: 'Fred', share: { kind: 'all' }, follow: false });
    expect(hs.contact(fredId)).toMatchObject({ checkable: false, follow: false });

    // « Offrir un espace sur mon Nextcloud »: a 30-day hosted invitation sealed to Fred's key next to Hugo's index.
    const target = friendHostTarget(hugoConfig, { urls: null, loggedIn: false })!;
    expect(target.kind).toBe('user');
    const host = await mintHostedInvite(target, 30);
    expect(host).not.toBeNull();
    expect(await hugo.ctl.putHostOffer(fredId, { host: host!, expires: offerExpiry(Date.now()) })).toBe(true);
    expect(await fetchOfferStatus(target, host!.token)).toEqual({ state: 'open' });
    // Hugo's pass: his request for Fred's address (a drop on his Nextcloud, 29 and later).
    await hugo.ctl.refresh();
    expect(Object.keys(parseAddressDrops(hugo.store.accountPrefs()[ADDRESS_DROPS_PREF]?.v))).toEqual([fredId]);

    // Fred's app takes the offer (no storage: applied by itself), its space becomes his storage, he publishes.
    const offers = await fred.ctl.readHostOffers();
    expect(offers.map((o) => o.owner)).toEqual([hugo.created.record.owner]);
    expect(offerAction({ offer: offers[0]!.offer, handled: [], hasStorage: false, now: Date.now() })).toBe('apply');
    const space = await redeemHostedInvite(offers[0]!.offer.host, 'Fred');
    const fredCfg: HostedConfig = { ...space, readUrl: publicName(space.readUrl) };
    await connect(fred, fredCfg, writeAdapter({ ...fredCfg, readUrl: space.readUrl } as StorageConfig), fredCfg.readUrl);
    fred.store.putSave({ place: place(2, 'Chez Fred') });
    await fred.ctl.refresh(); // publishes on the space
    await fred.ctl.refresh(); // and tells Hugo (after this publication)

    // Hugo's server knows the offer was taken, and where.
    const st = await fetchOfferStatus(target, host!.token);
    expect(st).toEqual({ state: 'redeemed', readUrl: space.readUrl });

    // Fred's note in Hugo's drop: Hugo's next pass adopts his address, nothing else needed.
    await hugo.ctl.refresh();
    expect(parseAddressDrops(hugo.store.accountPrefs()[ADDRESS_DROPS_PREF]?.v)).toEqual({});
    // Already known: the server's answer (the way for a friend's app that is older) changes nothing.
    expect(await hugo.ctl.adoptFriendAddress(fredId, publicName(space.readUrl))).toBe(false);
    expect(hs.contact(fredId)).toMatchObject({ checkable: true, follow: true, location: fredCfg.readUrl });
    expect(theirPlaces(hugo, fredId)).toEqual(['Chez Fred']);
    expect(theirPlaces(fred, hugo.created.record.owner)).toEqual(['Chez Hugo']);
  }, 300_000);

  it('from Hugo’s server alone (no note from Fred): the offer redeemed, its space adopted', async () => {
    if (version < 29) return;
    const hugo = await app('Hugo2');
    const fred = await app('Fred2');
    const hugoStorage = new WebDavAdapter({ baseUrl: (hugoConfig as { url: string }).url, auth: { username: USER, password: APPPW }, publicBaseUrl: hugoReadUrl, conditionalWrites: true });
    // The same folder as the first test's Hugo: emptied for this one.
    for (const e of await hugoStorage.list('')) await hugoStorage.delete(e.path).catch(() => undefined);
    await connect(hugo, hugoConfig, hugoStorage, HUGO);
    await hugo.ctl.refresh();
    await fred.ctl.refresh();
    const hs = await createContactsService({ port: hugo.ctl.port()!, local: memoryKV(), secrets: memorySecrets(), onName: () => {} });
    const fs = await createContactsService({ port: fred.ctl.port()!, local: memoryKV(), secrets: memorySecrets(), onName: () => {} });
    const inv = await hs.createInvitation({ name: 'Fred' });
    const { link } = await fs.answerInvitation((await fs.openInvitation(inv.link)).token, { name: 'Hugo', shareBack: true });
    await hs.receiveAnswer(link);
    const fredId = fred.created.record.owner;
    await hs.acceptAnswer(inv.id, fredId, { name: 'Fred', share: { kind: 'all' }, follow: false });
    const target = friendHostTarget(hugoConfig, { urls: null, loggedIn: false })!;
    const host = (await mintHostedInvite(target, 30))!;
    // Fred redeems and publishes before Hugo's app made its request (no pass of Hugo's since): no note.
    const space = await redeemHostedInvite(host, 'Fred');
    const fredCfg: HostedConfig = { ...space, readUrl: publicName(space.readUrl) };
    const fredStorage = writeAdapter({ ...fredCfg, readUrl: space.readUrl } as StorageConfig);
    fred.store.putSave({ place: place(3, 'Chez Fred 2') });
    const rot = rotateStoredSharingKey(fred.created.record, { ...fred.created.secrets, sharingKey: fred.sharingKey }, { location: fredCfg.readUrl }, { kind: 'primary' });
    fred.sharingKey = rot.sealedForThisDevice;
    fred.config = fredCfg;
    fred.storage = fredStorage;
    fred.location = fredCfg.readUrl;
    await fred.ctl.rebuild();
    await fred.ctl.publishNow();
    const st = await fetchOfferStatus(target, host.token);
    expect(st).toEqual({ state: 'redeemed', readUrl: space.readUrl });
    expect(await hugo.ctl.adoptFriendAddress(fredId, publicName(space.readUrl))).toBe(true);
    await hugo.ctl.refresh();
    expect(hs.contact(fredId)).toMatchObject({ checkable: true, follow: true });
    expect(theirPlaces(hugo, fredId)).toEqual(['Chez Fred 2']);
    // Another address than the space's (someone else's index there): refused.
    expect(await hugo.ctl.adoptFriendAddress(hugo.created.record.owner, HUGO).catch(() => false)).toBe(false);
  }, 300_000);
});
