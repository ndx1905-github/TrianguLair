// SPDX-License-Identifier: MPL-2.0
/**
 * « Me prévenir de ses nouveautés » (notify-drops.ts): my ping drop for a friend, published in a
 * lists pack sealed to that friend only (no name, no key: only the drop's address), what that
 * friend and another friend read, an older reader, and when the friend's app pings.
 */
import { describe, expect, it } from 'vitest';
import {
  NOTIFY_DROPS_PREF,
  PING_INTERVAL_MS,
  listsReady,
  notifyBody,
  parseLists,
  parseNotifyDrops,
  pingDecision,
  readNotifyMember,
} from '../src/index.ts';
import { addDevice, befriend, makeUser, point, World } from './helpers.ts';

await listsReady();

const DROP = { kind: 'webdav' as const, url: 'https://cloud.example/public.php/dav/files/AbCdEf0123456789/' };

describe('ping drops', () => {
  it('the pack holds the drop and nothing else (lists minor 3); a reader of minor 2 reads it leniently', () => {
    const body = notifyBody({ ...DROP, password: 'Secret-1234' });
    const doc = JSON.parse(new TextDecoder().decode(body));
    expect(doc.triangulair).toEqual({ kind: 'lists', version: 1, minor: 3, lists: [], notify_drop: { kind: 'webdav', url: DROP.url, password: 'Secret-1234' } });
    expect(doc.features).toEqual([]);
    expect(parseLists(body).notifyDrop).toEqual({ ...DROP, password: 'Secret-1234' });
    // The share id stays with me (it is how I remove the link).
    expect(new TextDecoder().decode(notifyBody({ ...DROP, share: '42' } as never))).not.toContain('42"');
    // A later minor with more members still gives the drop.
    const later = { ...doc, triangulair: { ...doc.triangulair, minor: 9, extra: 1 } };
    expect(parseLists(new TextEncoder().encode(JSON.stringify(later))).notifyDrop).toEqual({ ...DROP, password: 'Secret-1234' });
  });

  it('only a Nextcloud drop is accepted (an S3 one notifies nobody); bad entries are skipped', () => {
    expect(readNotifyMember(DROP)).toEqual(DROP);
    expect(readNotifyMember({ kind: 'webdav', url: 'https://cloud.example/x' })).toBeNull();
    expect(readNotifyMember({ kind: 's3', url: 'https://b.example/' })).toBeNull();
    expect(() => notifyBody({ kind: 's3' } as never)).toThrow();
    expect(parseNotifyDrops(JSON.stringify({ a: { id: 'abcdefgh1234', drop: { ...DROP, share: '7' } }, b: { id: 'x', drop: DROP }, c: { id: 'abcdefgh1234', drop: { kind: 's3' } } }))).toEqual({
      a: { id: 'abcdefgh1234', drop: { ...DROP, share: '7' } },
    });
    expect(parseNotifyDrops('nope')).toEqual({});
  });

  it('reaches the one friend it is addressed to while I share with them; gone when the switch is off', async () => {
    const w = new World();
    const anna = addDevice(w, makeUser(w, 'anna'));
    const bob = addDevice(w, makeUser(w, 'bob'));
    const carol = addDevice(w, makeUser(w, 'carol'));
    bob.store.putSave({ place: point(1, 'Napoli') });
    for (const d of [anna, bob, carol]) await d.engine.sync();
    await befriend(w, anna, bob, { mutual: true });
    await befriend(w, anna, carol, { mutual: true });
    await befriend(w, bob, carol, { mutual: true });
    // Anna asks Bob to ping her: her drop for him is in her account preferences.
    anna.store.editAccountPrefs({ [NOTIFY_DROPS_PREF]: JSON.stringify({ [bob.user.owner]: { id: 'abcdefgh1234', drop: { ...DROP, share: '7' } } }) });
    for (const d of [anna, bob, carol]) await d.engine.sync();
    expect(bob.engine.reader.notifyDrop(anna.user.owner)).toEqual(DROP);
    expect(carol.engine.reader.notifyDrop(anna.user.owner)).toBeNull();
    // Nothing in her published files says who it is for, nor the share id.
    for (const [path, e] of (anna.user.storage as unknown as { store: Map<string, { data: Uint8Array }> }).store) {
      const text = new TextDecoder().decode(e.data);
      if (path === 'index.json') expect(text).not.toContain('public.php');
      expect(text).not.toContain('"share":"7"');
    }
    // She stops sharing with Bob: no pack for him any more.
    anna.engine.setPolicy(bob.user.owner, { share: false });
    await anna.engine.sync();
    await bob.engine.sync();
    expect(bob.engine.reader.notifyDrop(anna.user.owner)).toBeNull();
  });

  it("what Bob can see: one digest per contact I share with, changed only by what they see", async () => {
    const w = new World();
    const anna = addDevice(w, makeUser(w, 'anna'));
    const bob = addDevice(w, makeUser(w, 'bob'));
    await anna.engine.sync();
    await bob.engine.sync();
    await befriend(w, bob, anna, { mutual: true });
    const own = bob.engine.own!;
    const d0 = own.visibleDigests().get(anna.user.owner)!;
    bob.store.putSave({ place: point(2, 'Secret'), sharing: 'private' });
    expect(own.visibleDigests().get(anna.user.owner)).toBe(d0);
    bob.store.putSave({ place: point(3, 'Bistro'), comment: 'Mine only', commentVisibility: 'private' });
    const d1 = own.visibleDigests().get(anna.user.owner)!;
    expect(d1).not.toBe(d0);
    bob.store.updateSave('osm:node/3', { comment: 'Still mine only' });
    expect(own.visibleDigests().get(anna.user.owner)).toBe(d1);
    bob.store.updateSave('osm:node/3', { commentVisibility: 'friends' });
    expect(own.visibleDigests().get(anna.user.owner)).not.toBe(d1);
  });

  it('pings at most once per interval per recipient, and only after a change they can see', () => {
    const t = 1_000_000;
    // First digest: the baseline, no ping.
    let r = pingDecision(undefined, 'a', t);
    expect(r.ping).toBe(false);
    r = pingDecision(r.next, 'a', t + 10);
    expect(r.ping).toBe(false);
    r = pingDecision(r.next, 'b', t + 20);
    expect(r.ping).toBe(true);
    // Another change within 3 h: waits, then goes once the interval has passed (even with no new change).
    r = pingDecision(r.next, 'c', t + 30);
    expect(r).toMatchObject({ ping: false, next: { digest: 'c', pending: true } });
    r = pingDecision(r.next, 'c', t + 20 + PING_INTERVAL_MS - 1);
    expect(r.ping).toBe(false);
    r = pingDecision(r.next, 'c', t + 20 + PING_INTERVAL_MS);
    expect(r).toEqual({ ping: true, next: { digest: 'c', at: t + 20 + PING_INTERVAL_MS } });
    r = pingDecision(r.next, 'c', t + 30 + 2 * PING_INTERVAL_MS);
    expect(r.ping).toBe(false);
  });
});
