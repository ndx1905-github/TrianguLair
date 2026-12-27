// SPDX-License-Identifier: MPL-2.0
import { DecryptionError, RollbackError, StorageMovedError, UnsupportedVersionError, emptyVault, generateRecoveryPhrase, identityFromPhrase } from '@triangulair/crypto';
import { NodeSqliteDriver } from '@triangulair/data/node';
import { AuthError, NetworkError, PreconditionFailed, ProtocolError } from '@triangulair/storage';
import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ContactBook, mergeBooks } from '../src/contacts.ts';
import { DeviceRevokedError, NeedsKeyError, PayloadError, classifyError } from '../src/errors.ts';
import { featureFor, parsePlaces, placesCollection, toForeignSave, zOrder, type OwnItem, type PlaceFeature } from '../src/features.ts';
import { listsCollection, parseLists } from '../src/lists.ts';
import { PAYLOAD_PAD_FLOOR, decodePayload, encodePayload, utf8 } from '../src/payload.ts';
import { ByteBudget, LimitError } from '../src/util.ts';
import { planPacks, type DesiredItem, type ExistingPack } from '../src/planner.ts';
import { SyncScheduler, type Timers } from '../src/scheduler.ts';
import { MemoryStateStore, SqliteStateStore } from '../src/state.ts';
import type { SyncReport } from '../src/engine.ts';

let n = 0;
const newId = () => `id${n++}`;
const items = (count: number, fp = 'A', from = 0): Map<string, DesiredItem> =>
  new Map(Array.from({ length: count }, (_, i) => [`p${from + i}`, { id: `p${from + i}`, fp, hash: 'h', sortKey: from + i }]));
const asExisting = (plan: ReturnType<typeof planPacks>, desired: Map<string, DesiredItem>): ExistingPack[] => [
  ...plan.keep,
  ...plan.write.map((w) => ({ id: w.id, fp: w.fp, file: `f-${w.id}-${Math.random()}`, items: Object.fromEntries(w.itemIds.map((i) => [i, desired.get(i)!.hash])) })),
];

describe('planner', () => {
  it('groups by recipient set and cuts packs at capacity, in geographic order', () => {
    const d = new Map([...items(250, 'A'), ...items(30, 'B', 1000)]);
    const p = planPacks([], d, { capacity: 100, newId });
    expect(p.write.map((w) => [w.fp, w.itemIds.length])).toEqual([['A', 100], ['A', 100], ['A', 50], ['B', 30]]);
    expect(p.write[0]!.itemIds).toContain('p0');
    expect(p.drop).toEqual([]);
  });

  it('rewrites only what changed, blurs a single replacement, and puts new items in the least filled pack', () => {
    const d = items(300);
    const first = planPacks([], d, { capacity: 100, newId });
    const existing = asExisting(first, d);
    // Nothing changed.
    expect(planPacks(existing, d, { capacity: 100, newId }).write).toEqual([]);
    // One item changed: its pack plus one blurred pack.
    const d2 = new Map(d);
    d2.set('p150', { ...d.get('p150')!, hash: 'h2' });
    const p2 = planPacks(existing, d2, { capacity: 100, newId, random: () => 0 });
    expect(p2.write.length).toBe(2);
    expect(p2.write.some((w) => w.itemIds.includes('p150'))).toBe(true);
    expect(p2.drop.length).toBe(2);
    expect(planPacks(existing, d2, { capacity: 100, newId, blur: false }).write.length).toBe(1);
    // A new item goes into one existing pack (not a new one).
    const d3 = new Map([...d, ...items(1, 'A', 5000)]);
    const p3 = planPacks(existing, d3, { capacity: 101, newId, blur: false });
    expect(p3.write.length).toBe(1);
    expect(p3.write[0]!.replaces).toBeDefined();
  });

  it('moves an item whose recipients changed, drops emptied packs, and merges small packs', () => {
    const d = items(10);
    const existing = asExisting(planPacks([], d, { capacity: 4, newId }), d); // 4 + 4 + 2
    const d2 = new Map(d);
    for (const id of ['p0', 'p1', 'p2', 'p3']) d2.set(id, { ...d.get(id)!, fp: 'B' });
    const p = planPacks(existing, d2, { capacity: 4, newId, blur: false });
    const byFp = p.write.reduce<Record<string, number>>((m, w) => ((m[w.fp] = (m[w.fp] ?? 0) + w.itemIds.length), m), {});
    expect(byFp['B']).toBe(4);
    expect(p.keep.length + p.write.filter((w) => w.fp === 'A').length).toBeGreaterThan(0);
    // Small packs: 4 packs of 1 item each in one group are merged.
    const smalls: ExistingPack[] = ['a', 'b', 'c', 'd'].map((x, i) => ({ id: x, fp: 'A', file: `f${x}`, items: { [`p${i}`]: 'h' } }));
    const m = planPacks(smalls, items(4), { capacity: 100, newId });
    expect(m.write.length).toBe(1);
    expect(m.write[0]!.itemIds).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(m.drop.sort()).toEqual(['fa', 'fb', 'fc', 'fd']);
  });

  it('a pack with an unknown recipient set is rewritten', () => {
    const d = items(3);
    const p = planPacks([{ id: 'x', fp: null, file: 'fx', items: { p0: 'h', p1: 'h', p2: 'h' } }], d, { capacity: 10, newId });
    expect(p.drop).toEqual(['fx']);
    expect(p.write[0]!.itemIds.length).toBe(3);
  });
});

describe('payload', () => {
  it('round-trips, compresses when it helps, and refuses what it does not know', () => {
    const body = utf8('x'.repeat(10_000));
    const e = encodePayload('places', body, { padFloor: 0 });
    expect(e.length).toBeLessThan(200);
    expect(decodePayload(e)).toEqual({ kind: 'places', body });
    const tiny = encodePayload('manifest', utf8('{}'));
    expect(tiny[6]).toBe(0);
    // Padded to the 4 KiB floor with zeros, which the reader checks.
    expect(tiny.length).toBe(PAYLOAD_PAD_FLOOR);
    expect(decodePayload(tiny).body).toEqual(utf8('{}'));
    const dirty = tiny.slice();
    dirty[PAYLOAD_PAD_FLOOR - 1] = 1;
    expect(() => decodePayload(dirty)).toThrow(/padding/);
    const truncated = tiny.slice();
    truncated[7] = 0xff;
    expect(() => decodePayload(truncated)).toThrow(/truncated/);
    const bad = e.slice();
    bad[4] = 2;
    expect(() => decodePayload(bad)).toThrow(PayloadError);
    expect(() => decodePayload(utf8('nope'))).toThrow(PayloadError);
  });

  it('stops decompression bombs at the limit', () => {
    const bomb = deflateSync(new Uint8Array(50 * 1024 * 1024));
    const env = new Uint8Array(11 + bomb.length);
    env.set([0x54, 0x4c, 0x53, 0x59, 1, 1, 1]);
    new DataView(env.buffer).setUint32(7, bomb.length);
    env.set(bomb, 11);
    expect(bomb.length).toBeLessThan(100_000);
    expect(() => decodePayload(env, { maxBytes: 1024 * 1024 })).toThrow(/limit/);
    // Per kind by default: a places payload stops at 4 MiB, an own document is allowed 64 MiB.
    expect(() => decodePayload(env)).toThrow(LimitError);
    env[5] = 2;
    expect(decodePayload(env).body.length).toBe(50 * 1024 * 1024);
    // A budget (one friend's read, one pass) is charged as the output comes.
    const budget = new ByteBudget(8 * 1024 * 1024, 'read');
    expect(() => decodePayload(env, { budget })).toThrow(/read byte limit/);
  });

  it('places: strict parsing (duplicate keys, unknown fields, bad ids, versions)', () => {
    const f: PlaceFeature = {
      type: 'Feature',
      id: 'osm:node/1',
      geometry: { type: 'Point', coordinates: [2.35, 48.85] },
      properties: { name: 'A', created: '2026-10-13T15:10:00.000Z', updated: '2026-10-13T15:10:00.000Z' },
    };
    expect(parsePlaces(placesCollection([f]))[0]!.feature).toEqual(f);
    const text = new TextDecoder().decode(placesCollection([f]));
    expect(() => parsePlaces(utf8(text.replace('"name":"A"', '"name":"A","name":"B"')))).toThrow(/written form/);
    expect(() => parsePlaces(utf8(text.replace('"name":"A"', '"name":"A","evil":1')))).toThrow(/unknown property/);
    // A higher minor: unknown fields are ignored.
    expect(parsePlaces(utf8(text.replace('"version":1}', '"version":1,"minor":10}').replace('"name":"A"', '"name":"A","future":1'))).length).toBe(1);
    expect(() => parsePlaces(utf8(text.replace('"version":1}', '"version":2}')))).toThrow(expect.objectContaining({ unsupported: true }));
    expect(() => parsePlaces(utf8(text.replace('osm:node/1', '../../etc')))).toThrow(/place id/);
    expect(() => parsePlaces(utf8(text.replace('[2.35,48.85]', '[2.35,"x"]')))).toThrow(PayloadError);
    expect(() => parsePlaces(utf8(text.replace(' ', '')).slice(0, 10))).toThrow(PayloadError);
  });

  it('places: star ratings are never written (0.9.0-beta.49); an earlier pack with one is read and the rating ignored', () => {
    const item: OwnItem = {
      placeId: 'osm:node/1', saveId: 's1', sharing: 'friends', comment: '', commentVisibility: 'friends', status: 'tried',
      priceLevel: null, seenOpenAt: null, commentLang: null, commentTr: {}, createdAt: 0, updatedAt: 0, name: 'A', category: null, kind: 'place', edge: 'sharp',
      geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35, placeStatus: 'open', address: null, tags: [],
    };
    const friends = featureFor(item, 'friends');
    expect(friends.properties).not.toHaveProperty('rating');
    const text = new TextDecoder().decode(placesCollection([friends]));
    expect(text).not.toContain('minor');
    // A pack of an earlier version (minor 2, a rating): read, the place is kept.
    const old = utf8(text.replace('"version":1}', '"version":1,"minor":2}').replace('"status":"tried"', '"status":"tried","rating":4'));
    expect(parsePlaces(old)[0]!.feature.id).toBe('osm:node/1');
    expect(toForeignSave('x', parsePlaces(old)[0]!.feature)).not.toHaveProperty('rating');
  });

  it('places: "seen open on site" goes to friends only, under minor 4 (older readers read the pack without it)', () => {
    const item: OwnItem = {
      placeId: 'local:abcd0001', saveId: 's1', sharing: 'friends', comment: '', commentVisibility: 'friends', status: null,
      priceLevel: null, seenOpenAt: Date.parse('2026-12-01T10:00:00.000Z'), commentLang: null, commentTr: {}, createdAt: 0, updatedAt: 0, name: 'A', category: null, kind: 'place', edge: 'sharp',
      geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35, placeStatus: 'open', address: null, tags: [],
    };
    const friends = featureFor(item, 'friends');
    expect(friends.properties.seen_open).toBe('2026-12-01T10:00:00.000Z');
    expect(featureFor(item, 'public').properties.seen_open).toBeUndefined();
    const body = placesCollection([friends]);
    expect(new TextDecoder().decode(body)).toContain('"minor":4');
    expect(toForeignSave('ed25519:x', parsePlaces(body)[0]!.feature).seenOpenAt).toBe(Date.parse('2026-12-01T10:00:00.000Z'));
    expect(() => parsePlaces(utf8(new TextDecoder().decode(body).replace('2026-12-01T10:00:00.000Z"', 'yesterday"')))).toThrow(PayloadError);
    const lists = utf8(JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'lists', version: 1, lists: [] }, features: [friends] }));
    expect(() => parseLists(lists)).toThrow(/seen_open is not allowed/);
  });

  it('places: "Read before going" goes to friends only, under minor 8 (older readers read the pack without it)', () => {
    const item: OwnItem = {
      placeId: 'local:abcd0009', saveId: 's9', sharing: 'friends', comment: 'Ring twice', commentVisibility: 'friends', status: null,
      priceLevel: null, seenOpenAt: null, warning: true, commentLang: null, commentTr: {}, createdAt: 0, updatedAt: 0, name: 'A', category: null, kind: 'place', edge: 'sharp',
      geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35, placeStatus: 'open', address: null, tags: [],
    };
    const friends = featureFor(item, 'friends');
    expect(friends.properties.warning).toBe(true);
    expect(featureFor(item, 'public').properties.warning).toBeUndefined();
    expect(featureFor({ ...item, warning: false }, 'friends').properties.warning).toBeUndefined();
    const body = placesCollection([friends]);
    expect(new TextDecoder().decode(body)).toContain('"minor":8');
    expect(toForeignSave('ed25519:x', parsePlaces(body)[0]!.feature).warning).toBe(true);
    expect(() => parsePlaces(utf8(new TextDecoder().decode(body).replace('"warning":true', '"warning":"yes"')))).toThrow(/bad warning/);
    const lists = utf8(JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'lists', version: 1, lists: [] }, features: [friends] }));
    expect(() => parseLists(lists)).toThrow(/warning is not allowed/);
  });

  it('places: a personal place goes to friends as `personal`, under minor 9 (older readers read the pack without it)', () => {
    const item: OwnItem = {
      placeId: 'local:abcd0010', saveId: 's10', sharing: 'friends', comment: '', commentVisibility: 'friends', status: null,
      priceLevel: null, seenOpenAt: null, personal: true, commentLang: null, commentTr: {}, createdAt: 0, updatedAt: 0, name: 'Home', category: null, kind: 'place', edge: 'sharp',
      geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35, placeStatus: 'open', address: null, tags: [],
    };
    const friends = featureFor(item, 'friends');
    expect(friends.properties.personal).toBe(true);
    expect(featureFor(item, 'public').properties.personal).toBeUndefined();
    expect(featureFor({ ...item, personal: false }, 'friends').properties.personal).toBeUndefined();
    const body = placesCollection([friends]);
    expect(new TextDecoder().decode(body)).toContain('"minor":9');
    expect(toForeignSave('ed25519:x', parsePlaces(body)[0]!.feature).personal).toBe(true);
    expect(() => parsePlaces(utf8(new TextDecoder().decode(body).replace('"personal":true', '"personal":false')))).toThrow(/bad personal/);
    const lists = utf8(JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'lists', version: 1, lists: [] }, features: [friends] }));
    expect(() => parseLists(lists)).toThrow(/personal is not allowed/);
  });

  it('places: tag labels per language go to friends only, under minor 5 (older readers read the pack without them)', () => {
    const item: OwnItem = {
      placeId: 'osm:node/2', saveId: 's2', sharing: 'friends', comment: '', commentVisibility: 'friends', status: null,
      priceLevel: null, seenOpenAt: null, commentLang: null, commentTr: {}, createdAt: 0, updatedAt: 0, name: 'B', category: null, kind: 'place', edge: 'sharp',
      geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35, placeStatus: 'open', address: null,
      tags: [{ name: 'Glaces', color: '#EF4444', labels: { fr: 'Glaces', en: 'Ice cream' } }, { name: 'Terrasse' }],
    };
    const friends = featureFor(item, 'friends');
    expect(friends.properties.tags).toEqual([{ name: 'Glaces', color: '#EF4444', labels: { en: 'Ice cream', fr: 'Glaces' } }, { name: 'Terrasse' }]);
    // Lists packs and the public file (opted-in tag names): never the labels.
    expect(featureFor(item, 'public', { tagNames: true }).properties.tags).toEqual([{ name: 'Glaces', color: '#EF4444' }, { name: 'Terrasse' }]);
    const body = placesCollection([friends]);
    const text = new TextDecoder().decode(body);
    expect(text).toContain('"minor":5');
    expect(toForeignSave('ed25519:x', parsePlaces(body)[0]!.feature).theirTags).toEqual([
      { name: 'Glaces', color: '#EF4444', labels: { en: 'Ice cream', fr: 'Glaces' } },
      { name: 'Terrasse' },
    ]);
    expect(() => parsePlaces(utf8(text.replace('"en":"Ice cream"', '"EN!":"Ice cream"')))).toThrow(/language/);
    expect(() => parsePlaces(utf8(text.replace('"Ice cream"', `"${'x'.repeat(101)}"`)))).toThrow(PayloadError);
    const lists = utf8(JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'lists', version: 1, lists: [] }, features: [friends] }));
    expect(() => parseLists(lists)).toThrow(/labels are not allowed/);
  });

  it('places and lists: the comment language and versions go with the comment, under minor 3 (lists: minor 1)', () => {
    const item: OwnItem = {
      placeId: 'osm:node/1', saveId: 's1', sharing: 'friends', comment: 'Super pizza', commentVisibility: 'friends', status: null,
      priceLevel: null, seenOpenAt: null, commentLang: 'fr', commentTr: { en: 'Great pizza', de: 'Tolle Pizza' }, createdAt: 0, updatedAt: 0,
      name: 'A', category: null, kind: 'place', edge: 'sharp',
      geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35, placeStatus: 'open', address: null, tags: [],
    };
    const friends = featureFor(item, 'friends');
    expect(friends.properties).toMatchObject({ comment: 'Super pizza', comment_lang: 'fr', comment_tr: { de: 'Tolle Pizza', en: 'Great pizza' } });
    // Visibility: a friends-only comment is not public, nor are its language and versions; a private one goes nowhere.
    expect(featureFor(item, 'public').properties).not.toHaveProperty('comment_tr');
    expect(featureFor(item, 'public').properties).not.toHaveProperty('comment_lang');
    for (const aud of ['friends', 'public'] as const) {
      const p = featureFor({ ...item, commentVisibility: 'private' }, aud).properties;
      expect([p.comment, p.comment_lang, p.comment_tr]).toEqual([undefined, undefined, undefined]);
    }
    expect(featureFor({ ...item, commentVisibility: 'public' }, 'public').properties).toMatchObject({ comment_lang: 'fr', comment_tr: { en: 'Great pizza' } });
    // No comment: no language, no versions.
    expect(featureFor({ ...item, comment: '' }, 'friends').properties).not.toHaveProperty('comment_tr');
    const body = placesCollection([friends]);
    const text = new TextDecoder().decode(body);
    expect(text).toContain('"minor":3');
    expect(parsePlaces(body)[0]!.feature.properties.comment_tr).toEqual({ de: 'Tolle Pizza', en: 'Great pizza' });
    expect(toForeignSave('ed25519:x', parsePlaces(body)[0]!.feature)).toMatchObject({ commentLang: 'fr', commentTr: { en: 'Great pizza' } });
    expect(new TextDecoder().decode(placesCollection([featureFor({ ...item, commentLang: null, commentTr: {} }, 'friends')]))).not.toContain('minor');
    // An earlier reader (minor 2): 3 > 2, so it reads the pack leniently, without them.
    const older = utf8(text.replace('"comment_lang":"fr"', '"comment_lang":"fr","future":1').replace('"minor":3', '"minor":10'));
    expect(parsePlaces(older)).toHaveLength(1);
    for (const [from, to] of [
      ['"comment_lang":"fr"', '"comment_lang":"FR"'],
      ['"comment_lang":"fr"', '"comment_lang":"french"'],
      ['"en":"Great pizza"', '"en":""'],
      ['"en":"Great pizza"', '"en ":"x"'],
      ['"en":"Great pizza"', `"en":"${'x'.repeat(5001)}"`],
    ]) {
      expect(() => parsePlaces(utf8(text.replace(from!, to!)))).toThrow(/comment_/);
    }
    // Link-only lists pack: declared under lists minor 1 only when needed.
    const pub = featureFor({ ...item, commentVisibility: 'public' }, 'public');
    const listBody = listsCollection([], [pub]);
    expect(new TextDecoder().decode(listBody)).toContain('"minor":1');
    expect(parseLists(listBody).features[0]!.feature.properties.comment_lang).toBe('fr');
    expect(new TextDecoder().decode(listsCollection([], [featureFor({ ...item, commentLang: null, commentTr: {} }, 'public')]))).not.toContain('minor');
  });

  it('never serializes text or translations from a private comment after a restrictive merge', () => {
    const merged: OwnItem = {
      placeId: 'osm:node/9', saveId: 's9', sharing: 'friends',
      comment: 'friends text\n\nprivate source words', commentVisibility: 'private', status: null,
      priceLevel: null, seenOpenAt: null, commentLang: 'fr', commentTr: { en: 'private translation' },
      createdAt: 0, updatedAt: 0, name: 'Merged place', category: null, kind: 'place', edge: 'sharp',
      geometry: { type: 'Point', coordinates: [2.35, 48.85] }, lat: 48.85, lon: 2.35,
      placeStatus: 'open', address: null, tags: [],
    };
    for (const audience of ['friends', 'public'] as const) {
      const body = placesCollection([featureFor(merged, audience)]);
      const serialized = new TextDecoder().decode(body);
      expect(serialized).not.toContain('private source words');
      expect(serialized).not.toContain('private translation');
      expect(serialized).not.toContain('"comment"');
      expect(serialized).not.toContain('"comment_tr"');
    }
  });

  it('Z-order keeps neighbours together', () => {
    expect(Math.abs(zOrder(48.85, 2.35) - zOrder(48.851, 2.351))).toBeLessThan(Math.abs(zOrder(48.85, 2.35) - zOrder(43.3, 5.4)));
  });
});

describe('contacts in the vault', () => {
  it('policies merge per contact, latest wins, removal is not undone by a merge', () => {
    const owner = identityFromPhrase(generateRecoveryPhrase()).owner;
    const a = new ContactBook(emptyVault(owner));
    const b = new ContactBook(emptyVault(owner));
    a.setPolicy('ed25519:x', { share: true, follow: true }, 1000);
    b.setPolicy('ed25519:y', { share: false, follow: true }, 1000);
    b.setPolicy('ed25519:x', { share: { lists: ['l1'] } }, 2000);
    const m1 = new ContactBook(mergeBooks(a.records, b.records));
    const m2 = new ContactBook(mergeBooks(b.records, a.records));
    expect(m1.policy('ed25519:x').share).toEqual({ lists: ['l1'] });
    expect(m1.policy('ed25519:y').follow).toBe(true);
    expect(JSON.stringify(m1.records.app)).toBe(JSON.stringify(m2.records.app));
    a.remove('ed25519:x', 3000);
    expect(new ContactBook(mergeBooks(b.records, a.records)).policy('ed25519:x').removed).toBe(true);
  });
});

describe('state stores', () => {
  for (const [name, make] of [
    ['memory', () => new MemoryStateStore()],
    ['sqlite', () => new SqliteStateStore(new NodeSqliteDriver(':memory:'))],
  ] as const) {
    it(name, () => {
      const s = make();
      expect(s.get('a')).toBeUndefined();
      s.set('a:1', { x: [1, 'y'] });
      s.setBytes('a:2', new Uint8Array([1, 2, 3]));
      s.set('b', 1);
      expect(s.get('a:1')).toEqual({ x: [1, 'y'] });
      expect([...s.getBytes('a:2')!]).toEqual([1, 2, 3]);
      expect(s.keys('a:')).toEqual(['a:1', 'a:2']);
      s.delete('a:1');
      expect(s.keys('a:')).toEqual(['a:2']);
    });
  }
});

describe('error cases (spec table)', () => {
  it('maps errors to the rows of the table', () => {
    const k = (e: unknown, about: 'own' | 'friend' = 'own', online = true) => classifyError(e, about, online);
    expect(k(new NetworkError('x'), 'own', false)).toMatchObject({ kind: 'offline', situation: 'No network', retryable: true });
    expect(k(new NetworkError('x'))).toMatchObject({ kind: 'unreachable', situation: 'My storage unreachable', retryable: true });
    expect(k(new NetworkError('x'), 'friend')).toMatchObject({ situation: 'A friend\'s storage unreachable' });
    expect(k(new AuthError('x'))).toMatchObject({ kind: 'auth', situation: 'Credentials rejected', blocksWrites: true, message: 'Reconnect your storage' });
    expect(k(new ProtocolError('x', { status: 507 }))).toMatchObject({ kind: 'quota', situation: 'Quota full' });
    expect(k(new PreconditionFailed('index.json'))).toMatchObject({ kind: 'conflict', situation: 'Two of my devices write at the same time' });
    expect(k(new StorageMovedError('https://new.example/'), 'friend')).toMatchObject({ kind: 'moved', situation: 'A friend changes storage' });
    expect(k(new DecryptionError('x'), 'friend')).toMatchObject({ kind: 'tampered', situation: 'Tampered content (invalid signature)' });
    expect(k(new RollbackError('x'), 'friend')).toMatchObject({ kind: 'rollback' });
    expect(k(new UnsupportedVersionError('x' as never, 5 as never, [4] as never), 'friend')).toMatchObject({ kind: 'unsupported', message: 'Update the app to see {name}\'s places' });
    expect(k(new PayloadError('x', true), 'friend')).toMatchObject({ kind: 'unsupported' });
    expect(k(new NeedsKeyError(2))).toMatchObject({ kind: 'needs-key', situation: 'Key missing from the phone\'s vault', blocksWrites: true });
    expect(k(new DeviceRevokedError())).toMatchObject({ kind: 'device-revoked', blocksWrites: true });
  });
});

describe('scheduler', () => {
  function fakeTimers() {
    let t = 0;
    const q: { at: number; fn: () => void; id: number }[] = [];
    let id = 0;
    const timers: Timers = {
      setTimeout: (fn, ms) => (q.push({ at: t + ms, fn, id: ++id }), id),
      clearTimeout: (h) => {
        const i = q.findIndex((x) => x.id === h);
        if (i >= 0) q.splice(i, 1);
      },
      now: () => t,
    };
    const advance = async (ms: number) => {
      const end = t + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at);
        const next = q[0];
        if (!next || next.at > end) break;
        q.shift();
        t = next.at;
        next.fn();
        await new Promise((r) => setTimeout(r, 0));
      }
      t = end;
    };
    return { timers, advance, pending: () => q.length };
  }
  const ok = (): SyncReport => ({ own: null, friends: [], problems: [], ok: true, startedAt: 0, durationMs: 0 });

  it('a pass that throws is reported as a problem, not as "idle, no problem"', async () => {
    const ft = fakeTimers();
    const errors: unknown[] = [];
    const s = new SyncScheduler({
      run: async () => {
        throw new Error('unexpected');
      },
      timers: ft.timers,
      onError: (e) => errors.push(e),
    });
    await s.appForeground('launch');
    s.localChange();
    await s.pullToRefresh();
    const st = s.getStatus();
    expect(st.problem?.kind).toBe('bug');
    expect(st.problem?.detail).toContain('unexpected');
    expect(st.lastSuccess).toBeNull();
    expect(st.pending).toBe(1);
    expect(errors.length).toBe(2);
    s.stop();
  });

  it('syncs on launch, regularly while in use, debounces changes, finishes on close, then nothing', async () => {
    const ft = fakeTimers();
    const runs: string[] = [];
    const s = new SyncScheduler({ run: async (r) => (runs.push(r), ok()), timers: ft.timers, intervalMs: 60_000, debounceMs: 3000 });
    await s.appForeground('launch');
    expect(runs).toEqual(['launch']);
    await ft.advance(60_000);
    expect(runs).toEqual(['launch', 'interval']);
    s.localChange();
    s.localChange();
    expect(s.getStatus().pending).toBe(2);
    await ft.advance(2000);
    s.localChange();
    await ft.advance(3000);
    expect(runs.filter((r) => r === 'change').length).toBe(1);
    expect(s.getStatus().pending).toBe(0);
    s.localChange();
    await s.appBackground();
    expect(runs.at(-1)).toBe('background');
    expect(ft.pending()).toBe(0); // no periodic task after closing
    await ft.advance(24 * 3600_000);
    expect(runs.at(-1)).toBe('background');
  });

  it('offline: changes wait, a pass runs when the network is back', async () => {
    const ft = fakeTimers();
    const runs: string[] = [];
    const s = new SyncScheduler({ run: async (r) => (runs.push(r), ok()), timers: ft.timers });
    await s.appForeground('launch');
    s.setOnline(false);
    s.localChange();
    s.localChange();
    await ft.advance(10_000);
    expect(s.getStatus()).toMatchObject({ state: 'offline', pending: 2 });
    expect(runs).toEqual(['launch']);
    s.setOnline(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(runs).toEqual(['launch', 'online']);
    expect(s.getStatus().pending).toBe(0);
  });

  it('retries transient failures with backoff, shows the banner after 24 h, stops on blocking problems', async () => {
    const ft = fakeTimers();
    let fail: 'network' | 'auth' | null = 'network';
    const runs: number[] = [];
    const s = new SyncScheduler({
      timers: ft.timers,
      backoffMs: [1000, 3_600_000],
      run: async () => {
        runs.push(ft.timers.now());
        if (!fail) return ok();
        const problem = classifyError(fail === 'network' ? new NetworkError('down') : new AuthError('401'), 'own');
        return { ...ok(), ok: false, problems: [{ about: 'own', problem }] };
      },
    });
    await s.appForeground('launch');
    await ft.advance(1000);
    expect(runs).toEqual([0, 1000]);
    await ft.advance(25 * 3_600_000);
    expect(s.getStatus().banner).toBe(true);
    fail = 'auth';
    await ft.advance(3_600_000);
    expect(s.getStatus()).toMatchObject({ state: 'blocked' });
    const count = runs.length;
    s.localChange();
    await ft.advance(10 * 3_600_000);
    expect(runs.length).toBe(count); // writes stop until the user reconnects
    fail = null;
    await s.resume();
    expect(s.getStatus()).toMatchObject({ state: 'idle', banner: false, problem: null });
  });
});
