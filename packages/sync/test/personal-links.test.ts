// SPDX-License-Identifier: MPL-2.0
/**
 * Personal links of a link-only list and their suggestions (personal-links.ts, inbox.ts): one key
 * per link wrapped in every pack of the list, revoking one rotates the packs (new batch keys) and
 * re-wraps them for the others, which keep working; the single link of older versions keeps
 * working alongside; suggestions sealed to the owner's inbox key, size and count limits, the
 * fallback suggestion link, the S3 drop policy.
 */
import { fromB64Url, generateX25519KeyPair, readPackHeader } from '@triangulair/crypto';
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DROP_MAX_BYTES,
  ListGoneError,
  MAX_INBOX_FILES,
  MAX_PERSONAL_LINKS,
  MAX_SUGGESTION_BYTES,
  SuggestionError,
  inboxKeyPair,
  inboxPrefix,
  listLinkFragment,
  listsReady,
  mergeBooks,
  newInboxFile,
  newLinkId,
  newListKey,
  newPersonalSecret,
  openSuggestion,
  parsePersonalLinkFragment,
  parseSuggestionLinkFragment,
  personalLinkFragment,
  previewPersonalLink,
  s3DropFields,
  s3DropPolicy,
  sealSuggestion,
  signS3Drop,
  suggestionLinkFragment,
  type DropTarget,
  type Suggestion,
} from '../src/index.ts';
import { addDevice, makeUser, point, World, type Device } from './helpers.ts';

await listsReady();

function anna(w: World, legacy = false) {
  const a = addDevice(w, makeUser(w, 'anna'), { author: 'Anna' });
  const s = a.store;
  s.putSave({ place: point(1, 'Chez Lili'), comment: 'Public note', commentVisibility: 'public' });
  s.putSave({ place: point(2, 'Bistro') });
  const list = s.createList({ name: 'Brunch', kind: 'manual', visibility: 'link', ...(legacy && { linkKey: newListKey() }) });
  for (const id of ['osm:node/1', 'osm:node/2']) s.addToList(list, id);
  return { a, list };
}

/** Makes a personal link as the app does, and returns its id and page fragment. */
function newLink(d: Device, list: string, name: string, drop?: DropTarget) {
  const id = newLinkId();
  const key = newPersonalSecret();
  const inbox = newPersonalSecret();
  d.engine.putPersonalLink(id, { list, name, key, inbox, created: Date.now(), ...(drop && { drop }) });
  const fragment = personalLinkFragment({
    owner: d.user.owner,
    location: d.user.location,
    secret: fromB64Url(key, 'k', 32),
    inbox: inboxKeyPair(inbox).publicKey,
    ...(drop && { drop }),
  });
  return { id, fragment };
}

const view = (w: World, fragment: string) => previewPersonalLink(fragment, { readAdapter: w.readAdapter });
const today = new Date().toISOString().slice(0, 10);
const place = (extra: Partial<Suggestion> = {}): Suggestion => ({ v: 1, kind: 'place', name: 'Café Oz', where: '3 rue X', from: 'Léa', at: today, ...extra }) as Suggestion;

describe('personal link bytes', () => {
  it('round-trips with and without a drop, and refuses malformed links', () => {
    const owner = makeUser(new World(), 'x').owner;
    const base = { owner, location: 'https://cloud.example/public.php/dav/files/abc/', secret: new Uint8Array(32).fill(1), inbox: new Uint8Array(32).fill(2) };
    const f = personalLinkFragment(base);
    expect(f.startsWith('p.')).toBe(true);
    expect(parsePersonalLinkFragment(f)).toEqual(base);
    const drop: DropTarget = { kind: 'webdav', url: 'https://cloud.example/public.php/dav/files/DropTok3n/' };
    expect(parsePersonalLinkFragment(personalLinkFragment({ ...base, drop }))).toEqual({ ...base, drop });
    expect(personalLinkFragment({ ...base, drop }).length).toBeLessThan(400);
    expect(() => parsePersonalLinkFragment(f.slice(2))).toThrow();
    expect(() => parsePersonalLinkFragment(f.slice(0, 60))).toThrow();
    expect(() => personalLinkFragment({ ...base, drop: { kind: 'webdav', url: 'ftp://x/' } })).toThrow();
    expect(() => personalLinkFragment({ ...base, location: 'http://cloud.example/' })).toThrow();
  });
});

describe('personal links: key per link, rotation on revoke', () => {
  it('each link reads the list; revoking one rotates the packs, the others keep working, the old single link too', async () => {
    const w = new World();
    const { a, list } = anna(w, true);
    const legacy = listLinkFragment({ kind: 'link', owner: a.user.owner, location: a.user.location, secret: fromB64Url(a.store.repo.getList(list)!.linkKey!, 'k', 32) });
    const lea = newLink(a, list, 'Lien de Léa');
    const paul = newLink(a, list, 'Lien de Paul');
    expect((await a.engine.sync()).ok).toBe(true);

    const seen = await view(w, lea.fragment);
    expect(seen.preview).toMatchObject({ name: 'Brunch', count: 2, author: 'Anna' });
    expect((await view(w, paul.fragment)).preview.count).toBe(2);
    const ben = addDevice(w, makeUser(w, 'ben'));
    expect((await ben.engine.previewList(legacy)).count).toBe(2); // backward compatible

    // One pack for the list, wrapped for me, the single link and the two personal links.
    const before = (await a.user.storage.list('packs/')).map((e) => e.path);
    const sizes = await Promise.all(before.map(async (p) => (readPackHeader((await a.user.storage.get(p))!.data).wraps as unknown[]).length));
    expect(sizes).toContain(4);

    a.store.addToList(list, 'osm:node/9'); // not a save: ignored
    await a.engine.revokePersonalLink(lea.id);
    expect(a.engine.personalLinks(list).map((l) => l.name)).toEqual(['Lien de Paul']);
    await a.engine.sync();
    const after = new Set((await a.user.storage.list('packs/')).map((e) => e.path));
    // The list's pack was sealed again (a new content key), the old file deleted.
    expect(before.filter((p) => !after.has(p)).length).toBeGreaterThan(0);

    await expect(view(w, lea.fragment)).rejects.toThrow(ListGoneError);
    await expect(view(w, lea.fragment)).rejects.toMatchObject({ gone: 'link-dead' });
    expect((await view(w, paul.fragment)).preview.count).toBe(2);
    expect((await ben.engine.previewList(legacy)).count).toBe(2);
  });

  it('a personal link works without any single link; my other device seals to it too (vault)', async () => {
    const w = new World();
    const { a, list } = anna(w);
    const a2 = addDevice(w, a.user);
    const lea = newLink(a, list, 'Léa');
    await a.engine.sync();
    expect((await view(w, lea.fragment)).preview.count).toBe(2);
    await a2.engine.sync();
    expect(a2.engine.personalLinks(list).map((l) => l.name)).toEqual(['Léa']);
    a2.store.putSave({ place: point(3, 'Третий') });
    a2.store.addToList(list, 'osm:node/3');
    await a2.engine.sync();
    expect((await view(w, lea.fragment)).preview.count).toBe(3);
    // Revoked on one device: gone on the other after a merge, never brought back.
    const solo = newLink(a2, list, 'Solo');
    await a2.engine.sync();
    await a2.engine.revokePersonalLink(solo.id);
    await a2.engine.sync();
    await expect(view(w, solo.fragment)).rejects.toMatchObject({ gone: 'link-dead' });
    await a2.engine.revokePersonalLink(lea.id);
    await a2.engine.sync();
    await a.engine.sync();
    expect(a.engine.personalLinks()).toEqual([]);
    await expect(view(w, lea.fragment)).rejects.toMatchObject({ gone: 'link-dead' });
  });

  it('merges entries by date, keeps a revocation, refuses malformed entries; at most MAX_PERSONAL_LINKS per list', () => {
    const w = new World();
    const { a, list } = anna(w);
    const l = newLink(a, list, 'Léa');
    const r1 = a.engine.book.records;
    a.engine.book.revokePersonalLink(l.id, Date.now() + 10);
    const r2 = a.engine.book.records;
    const merged = mergeBooks(r1, r2);
    const app = (merged.app as Record<string, { plinks: Record<string, unknown> }>)['triangulair_sync']!;
    expect(app.plinks[l.id]).toMatchObject({ removed: true });
    expect(JSON.stringify(app.plinks[l.id])).not.toContain('key');
    for (let i = 0; i < MAX_PERSONAL_LINKS; i++) newLink(a, 'other', `n${i}`);
    expect(() => newLink(a, 'other', 'one too many')).toThrow(/at most/);
  });
});

describe('suggestions', () => {
  it('are sealed to the inbox key: the right key opens them, any other refuses; strings are cleaned', () => {
    const inbox = generateX25519KeyPair();
    const sealed = sealSuggestion(place({ name: '  Café\u0000 Oz  ', lat: 48.8, lon: 2.3 }), inbox.publicKey);
    expect(sealed.length % 256).toBe(48); // padded
    expect(openSuggestion(sealed, inbox)).toEqual({ v: 1, kind: 'place', name: 'Café  Oz', where: '3 rue X', lat: 48.8, lon: 2.3, from: 'Léa', at: today });
    expect(() => openSuggestion(sealed, generateX25519KeyPair())).toThrow(SuggestionError);
    const flipped = sealed.slice();
    flipped[60]! ^= 1;
    expect(() => openSuggestion(flipped, inbox)).toThrow(/notForMe/);
    const comment = sealSuggestion({ v: 1, kind: 'comment', place: 'osm:node/1', placeName: 'Chez Lili', text: 'Line 1\nLine 2', at: today }, inbox.publicKey);
    expect(openSuggestion(comment, inbox)).toMatchObject({ kind: 'comment', text: 'Line 1\nLine 2' });
    expect(() => sealSuggestion({ v: 1, kind: 'comment', place: 'x', text: '', at: today }, inbox.publicKey)).toThrow(/invalid/);
    expect(() => sealSuggestion(place({ url: 'javascript:alert(1)' }), inbox.publicKey)).not.toThrow();
    expect(openSuggestion(sealSuggestion(place({ url: 'javascript:alert(1)' }), inbox.publicKey), inbox)).not.toHaveProperty('url');
  });

  it('are size-limited', () => {
    const inbox = generateX25519KeyPair();
    // Long fields are cut to their limits (2,000 characters of text)...
    const big = sealSuggestion(place({ text: 'x'.repeat(5000), where: 'x'.repeat(5000) }), inbox.publicKey);
    expect(big.length).toBeLessThanOrEqual(MAX_SUGGESTION_BYTES + 48);
    expect(openSuggestion(big, inbox)).toMatchObject({ text: 'x'.repeat(2000) });
    // ...and the whole is capped in bytes (2,000 two-byte characters are too many).
    expect(() => sealSuggestion(place({ text: 'é'.repeat(2000), where: 'é'.repeat(300) }), inbox.publicKey)).toThrow(/tooLarge/);
    expect(() => openSuggestion(new Uint8Array(MAX_SUGGESTION_BYTES + 49), inbox)).toThrow(/tooLarge/);
    expect(DROP_MAX_BYTES).toBeGreaterThan(MAX_SUGGESTION_BYTES + 48);
  });

  it('reach the owner through the inbox (a drop), count-limited; junk is deleted; nothing without the owner', async () => {
    const w = new World();
    const { a, list } = anna(w);
    const lea = newLink(a, list, 'Lien de Léa');
    const paul = newLink(a, list, 'Lien de Paul');
    await a.engine.sync();
    const link = parsePersonalLinkFragment(lea.fragment);
    // What the drop receives (the viewer's upload): a sealed file in the link's inbox.
    await a.user.storage.put(inboxPrefix(lea.id) + newInboxFile(), sealSuggestion(place(), link.inbox));
    await a.user.storage.put(inboxPrefix(lea.id) + newInboxFile(), new Uint8Array(100)); // junk
    await a.user.storage.put(inboxPrefix(lea.id) + newInboxFile(), sealSuggestion(place(), parsePersonalLinkFragment(paul.fragment).inbox)); // Paul's key in Léa's inbox
    const got = await a.engine.readSuggestions(list);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ link: lea.id, linkName: 'Lien de Léa', list, suggestion: { name: 'Café Oz', from: 'Léa' } });
    expect((await a.user.storage.list(inboxPrefix(lea.id))).length).toBe(1); // the junk went
    expect(a.store.repo.listItems(list)).toHaveLength(2); // nothing entered the list
    await a.engine.dropSuggestion(lea.id, got[0]!.file);
    expect(await a.engine.readSuggestions()).toEqual([]);

    for (let i = 0; i < MAX_INBOX_FILES + 5; i++) await a.user.storage.put(`${inboxPrefix(lea.id)}${(1.7e12 + i).toString(36)}-aaaaaaaaaaaa.tls`, sealSuggestion(place({ name: `P${i}` }), link.inbox));
    expect(await a.engine.readSuggestions()).toHaveLength(MAX_INBOX_FILES);

    // Revoked: its inbox is emptied (its key is gone).
    await a.engine.revokePersonalLink(lea.id);
    expect(await a.user.storage.list(inboxPrefix(lea.id))).toEqual([]);
  });

  it('fallback: a suggestion link opened by the owner lands in the right inbox; another owner’s is refused', async () => {
    const w = new World();
    const { a, list } = anna(w);
    const lea = newLink(a, list, 'Lien de Léa');
    await a.engine.sync();
    const sealed = sealSuggestion({ v: 1, kind: 'comment', place: 'osm:node/1', text: 'Try the cider', from: 'Léa', at: today }, parsePersonalLinkFragment(lea.fragment).inbox);
    const fragment = suggestionLinkFragment(sealed);
    expect(fragment.length).toBeLessThan(800);
    expect(parseSuggestionLinkFragment(fragment)).toEqual(sealed);
    expect(parseSuggestionLinkFragment('nope!')).toBeNull();
    const stored = await a.engine.storeSuggestion(parseSuggestionLinkFragment(fragment)!);
    expect(stored.link.id).toBe(lea.id);
    expect((await a.engine.readSuggestions(list))[0]).toMatchObject({ suggestion: { kind: 'comment', text: 'Try the cider' } });

    const other = addDevice(w, makeUser(w, 'carl'));
    await expect(other.engine.storeSuggestion(sealed)).rejects.toMatchObject({ problem: 'notForMe' });
    await a.engine.revokePersonalLink(lea.id);
    await expect(a.engine.storeSuggestion(sealed)).rejects.toMatchObject({ problem: 'notForMe' });
  });
});

describe('S3 drops', () => {
  it('sign a POST policy limited to the inbox prefix and size, rebuilt identically by the page', () => {
    const mac = (k: Uint8Array, m: string) => new Uint8Array(createHmac('sha256', k).update(m).digest());
    const hmacHex = (k: Uint8Array, m: string) => Buffer.from(mac(k, m)).toString('hex');
    const signingKey = (secret: string, date: string, region: string, service: string) =>
      [date, region, service, 'aws4_request'].reduce<Uint8Array>((k, m) => mac(k, m), new TextEncoder().encode(`AWS4${secret}`));
    const d = signS3Drop({
      url: 'https://s3.example.org/bucket/',
      bucket: 'bucket',
      key: 'tl/inbox/abcdefghijkl/',
      region: 'eu-west-1',
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'secret',
      now: new Date('2026-12-21T10:00:00Z'),
      ttlDays: 365,
      signingKey,
      hmacHex,
    });
    expect(d).toMatchObject({ credential: 'AKIDEXAMPLE/20261221/eu-west-1/s3/aws4_request', date: '20261221T100000Z', expiration: '2027-12-21T10:00:00.000Z', max: DROP_MAX_BYTES });
    const policy = JSON.parse(s3DropPolicy(d));
    expect(policy.conditions).toContainEqual(['starts-with', '$key', 'tl/inbox/abcdefghijkl/']);
    expect(policy.conditions).toContainEqual(['content-length-range', 1, DROP_MAX_BYTES]);
    const fields = Object.fromEntries(s3DropFields(d, 'x.tls'));
    expect(fields['key']).toBe('tl/inbox/abcdefghijkl/x.tls');
    expect(Buffer.from(fields['policy']!, 'base64').toString()).toBe(s3DropPolicy(d));
    expect(fields['x-amz-signature']).toBe(hmacHex(signingKey('secret', '20261221', 'eu-west-1', 's3'), fields['policy']!));
    // It survives the link.
    const owner = makeUser(new World(), 'x').owner;
    const link = { owner, location: 'https://s3.example.org/bucket/tl/', secret: new Uint8Array(32).fill(1), inbox: new Uint8Array(32).fill(2), drop: d };
    expect(parsePersonalLinkFragment(personalLinkFragment(link)).drop).toEqual(d);
  });
});
