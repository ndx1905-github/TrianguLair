/**
 * A friend without storage gets one later (sync address-notes.ts, the controller's address drops,
 * hosted/HostOffers.tsx): Hugo accepts Fred, who answered without storage (a contact without read
 * address: « unverifiable », nothing to read); Fred connects a storage afterwards. Without any action
 * of either, Hugo's app learns Fred's certified address, follows him and reads his places; Fred's app
 * sends its note once per drop and certificate. Hugo's storage is S3 (its drops are signed locally);
 * the drop uploads land in Hugo's storage through a fetch stub.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import initSqlJs from 'sql.js';
import { ready } from '@triangulair/crypto';
import { DataStore } from '@triangulair/data';
import { MemoryAdapter, StorageError, type StorageAdapter } from '@triangulair/storage';
import { ADDRESS_DROPS_PREF, SqliteStateStore, parseAddressDrops } from '@triangulair/sync';

import { SqlJsDriver } from '../data/sqljsDriver';
import { createIdentity, type CreatedIdentity } from '../identity/create';
import { rotateStoredSharingKey } from '../storage/certify';
import type { StorageConfig } from '../storage/config';
import type { StorageAccess } from '../storage/interfaces';
import { memoryKV, memorySecrets } from '../contacts/local';
import { createContactsService } from '../contacts/service';
import { SyncController } from './controller';
import { openSyncKeys } from './keys';

await ready();
const SQL = await initSqlJs();
let ids = 0;

const world = new Map<string, StorageAdapter>();
const readAdapter = (loc: string) => {
  const a = world.get(loc);
  if (!a) throw new StorageError('NETWORK', `no server at ${loc}`);
  return a;
};

interface User {
  name: string;
  created: CreatedIdentity;
  sharingKey: string;
  location: string | null;
  storage: MemoryAdapter | null;
  config: StorageConfig | null;
  store: DataStore;
  ctl: SyncController;
}

const S3_PREFIX = 'tl/';

function s3(location: string): StorageConfig {
  return { kind: 's3', endpoint: 'https://s3.example', bucket: 'hugo', region: 'us-east-1', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret', prefix: S3_PREFIX, pathStyle: true, readUrl: location, conditionalWrites: true };
}

function webdav(location: string): StorageConfig {
  return { kind: 'webdav', flavor: 'generic', url: `${location}dav/`, username: 'u', password: 'p', readUrl: location, conditionalWrites: true } as StorageConfig;
}

function makeUser(name: string, withStorage: boolean): User {
  const created = createIdentity({ primary: true });
  const driver = new SqlJsDriver(new SQL.Database());
  const store = DataStore.open({ driver, meId: created.record.owner, actor: (++ids).toString(16).padStart(32, '0'), newId: () => `id${++ids}` });
  const u = { name, created, sharingKey: created.secrets.sharingKey, location: null, storage: null, config: null, store } as unknown as User;
  if (withStorage) connect(u, (l) => s3(l));
  const access: StorageAccess = {
    config: () => u.config,
    writeAdapter: () => u.storage,
    readAdapter: () => u.storage,
    readAddress: () => u.location ?? undefined,
    redirects: () => [],
    republishPending: () => false,
    markRepublished: async () => {},
  } as unknown as StorageAccess;
  u.ctl = new SyncController({
    store,
    state: new SqliteStateStore(driver),
    loadKeys: async () => openSyncKeys(created.record, { deviceKeys: created.secrets.deviceKeys, sharingKey: u.sharingKey, syncKeys: null }),
    saveKeys: async () => {},
    access,
    readAdapter,
    wipe: { secrets: async () => {}, data: async () => {} },
    onData: () => {},
    onChange: () => {},
    author: () => name,
  });
  return u;
}

/** Connecting a storage certifies its read address (rotation + 1), as the storage screens do. */
function connect(u: User, config: (location: string) => StorageConfig): void {
  const location = `https://${u.name}.example/tl/`;
  const rot = rotateStoredSharingKey(u.created.record, { ...u.created.secrets, sharingKey: u.sharingKey }, { location }, { kind: 'primary' });
  u.sharingKey = rot.sealedForThisDevice;
  u.location = location;
  u.storage = new MemoryAdapter();
  u.config = config(location);
  world.set(location, u.storage);
}

/** Uploads to Hugo's S3 drops (a presigned POST) land in his storage; counted. */
function s3Drops(hugo: User): { posts: string[] } {
  const posts: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      if (init?.method === 'POST' && init.body instanceof FormData) {
        const key = String(init.body.get('key'));
        const file = init.body.get('file') as Blob;
        posts.push(key);
        await hugo.storage!.put(key.slice(S3_PREFIX.length), new Uint8Array(await file.arrayBuffer()));
        return new Response(null, { status: 204 });
      }
      return new Response('', { status: 404 });
    }),
  );
  return { posts };
}

const place = (id: number, name: string) => ({
  osm: { type: 'node' as const, id },
  name,
  category: 'amenity=restaurant',
  geometry: { type: 'Point' as const, coordinates: [2.35 + id * 1e-4, 48.85 + id * 1e-4] },
});

const theirPlaces = (u: User, owner: string) => u.store.repo.db.all<{ name: string }>(`SELECT p.name FROM saves s JOIN places p ON p.id = s.place_id WHERE s.owner_id = ? ORDER BY p.name`, [owner]).map((r) => r.name);

afterEach(() => vi.unstubAllGlobals());

describe('a friend accepted without storage gets one', () => {
  it('Hugo learns Fred’s new address, follows him and reads his places, without any action', async () => {
    const hugo = makeUser('hugo-addr', true);
    const fred = makeUser('fred-addr', false);
    const { posts } = s3Drops(hugo);
    hugo.store.putSave({ place: place(1, 'Chez Hugo') });
    await hugo.ctl.refresh();
    await fred.ctl.refresh();
    const hs = await createContactsService({ port: hugo.ctl.port()!, local: memoryKV(), secrets: memorySecrets(), onName: (o, n) => hugo.ctl.nameContact(o, n) });
    const fs = await createContactsService({ port: fred.ctl.port()!, local: memoryKV(), secrets: memorySecrets(), onName: (o, n) => fred.ctl.nameContact(o, n) });
    const inv = await hs.createInvitation({ name: 'Fred' });
    const opened = await fs.openInvitation(inv.link);
    const { link } = await fs.answerInvitation(opened.token, { name: 'Hugo', shareBack: false });
    await hs.receiveAnswer(link);
    const fredId = fred.created.record.owner;
    await hs.acceptAnswer(inv.id, fredId, { name: 'Fred', share: { kind: 'all' }, follow: false });
    expect(hs.contact(fredId)).toMatchObject({ checkable: false, follow: false });
    hs.changed(); // what Hugo's app knows of Fred's key now
    // Hugo's pass: a drop and a request for Fred (sealed to Fred's key, next to Hugo's index).
    await hugo.ctl.refresh();
    const drops = parseAddressDrops(hugo.store.accountPrefs()[ADDRESS_DROPS_PREF]?.v);
    expect(Object.keys(drops)).toEqual([fredId]);
    expect((await hugo.storage!.list('addr/')).length).toBe(1);
    // Fred without storage: nothing to send (his answer to the invitation went to its own drop).
    const toAddress = () => posts.filter((k) => k.startsWith(`${S3_PREFIX}inbox/${drops[fredId]!.id}/`));
    await fred.ctl.refresh();
    expect(toAddress()).toEqual([]);

    // Fred connects a storage (an offered space, his first storage: the same certificate change).
    connect(fred, webdav);
    await fred.ctl.rebuild();
    fred.store.putSave({ place: place(2, 'Chez Fred') });
    // His answer was made by an app that recorded « Hugo sees my places » off without storage (the
    // stuck case): turned on once, published, then the note goes.
    await fred.ctl.refresh();
    expect(fred.ctl.port()!.contacts().find((c) => c.owner === hugo.created.record.owner)?.policy.share).toBe(true);
    await fred.ctl.refresh();
    expect(toAddress()).toHaveLength(1);
    // Once per drop and certificate: the next passes do not send again.
    await fred.ctl.refresh();
    expect(toAddress()).toHaveLength(1);

    // Hugo's next pass: Fred's address adopted (verified at his index), followed, his places read.
    await hugo.ctl.refresh();
    expect(hs.contact(fredId)).toMatchObject({ checkable: true, follow: true, location: fred.location });
    // His first storage is not « Fred changed their key ».
    hs.changed();
    expect(hs.notices()).toEqual([]);
    expect(theirPlaces(hugo, fredId)).toEqual(['Chez Fred']);
    // The drop, its inbox and the request are gone.
    expect(parseAddressDrops(hugo.store.accountPrefs()[ADDRESS_DROPS_PREF]?.v)).toEqual({});
    expect(await hugo.storage!.list('addr/')).toEqual([]);
    expect(await hugo.storage!.list(`inbox/${drops[fredId]!.id}/`)).toEqual([]);
    // Fred still sees Hugo's places.
    expect(theirPlaces(fred, hugo.created.record.owner)).toEqual(['Chez Hugo']);
  });

  it('a forged note (someone else’s certificate) is refused and deleted; Fred stays without address', async () => {
    const hugo = makeUser('hugo-forge', true);
    const fred = makeUser('fred-forge', false);
    const mallory = makeUser('mallory-forge', true);
    s3Drops(hugo);
    await hugo.ctl.refresh();
    await fred.ctl.refresh();
    const hs = await createContactsService({ port: hugo.ctl.port()!, local: memoryKV(), secrets: memorySecrets(), onName: () => {} });
    const fs = await createContactsService({ port: fred.ctl.port()!, local: memoryKV(), secrets: memorySecrets(), onName: () => {} });
    const inv = await hs.createInvitation({ name: 'Fred' });
    const { link } = await fs.answerInvitation((await fs.openInvitation(inv.link)).token, { name: 'Hugo', shareBack: true });
    // Answered without storage: « Hugo sees my places » is on already, for when Fred has one.
    expect(fs.contact(hugo.created.record.owner)?.share).toEqual({ kind: 'all' });
    await hs.receiveAnswer(link);
    const fredId = fred.created.record.owner;
    await hs.acceptAnswer(inv.id, fredId, { name: 'Fred', share: { kind: 'all' }, follow: false });
    await hugo.ctl.refresh();
    const drop = parseAddressDrops(hugo.store.accountPrefs()[ADDRESS_DROPS_PREF]?.v)[fredId]!;
    // Mallory (who learnt the drop) drops her own certificate there.
    await mallory.ctl.refresh();
    const { sealAddressNote } = await import('@triangulair/sync');
    const { parseKey } = await import('@triangulair/crypto');
    const mk = await openSyncKeys(mallory.created.record, { deviceKeys: mallory.created.secrets.deviceKeys, sharingKey: mallory.sharingKey, syncKeys: null });
    const hk = await openSyncKeys(hugo.created.record, { deviceKeys: hugo.created.secrets.deviceKeys, sharingKey: hugo.sharingKey, syncKeys: null });
    await hugo.storage!.put(`inbox/${drop.id}/${Date.now().toString(36)}-AbCdEf012345.tls`, sealAddressNote(mk.sharing.cert, parseKey('x25519', hk.sharing.cert.key)));
    await hugo.ctl.refresh();
    expect(hs.contact(fredId)).toMatchObject({ checkable: false });
    expect(await hugo.storage!.list(`inbox/${drop.id}/`)).toEqual([]);
  });
});
