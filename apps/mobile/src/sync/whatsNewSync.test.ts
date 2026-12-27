/**
 * What's new across my devices: read, handled and ignored are marks in my document, so what I do
 * on one device clears the same entries on the others after a sync (merge), even though each
 * device built its own log (its own ids and times). Also the settings that follow my account
 * (data/accountSettings.ts): the one-time migration, latest wins, marks as a union.
 */
import { afterEach, describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { DataStore } from '@triangulair/data';
import type { FriendReport } from '@triangulair/sync';

import { SqlJsDriver } from '../data/sqljsDriver';
import { accountGet, addAccountMarks, bindAccountStore, hasAccountMark, migrationPatch } from '../data/accountSettings';
import { clearSettings, getSetting, setSetting } from '../data/deviceSettings';
import { MARK_WINDOW_MS, WhatsNewLog, entryKey, storeMarks } from './whatsNew';

const SQL = await initSqlJs();
const DAY = 86_400_000;
const T0 = Date.parse('2026-12-20T10:00:00Z');
const FRIEND = 'f'.repeat(43);

function kv() {
  const m = new Map<string, unknown>();
  return { get: <T,>(k: string) => m.get(k) as T | undefined, set: (k: string, v: unknown) => void m.set(k, v) };
}

let n = 0;
function device(actor: number) {
  const store = DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'me', actor: String(actor).padStart(32, '0'), newId: () => `id${actor}-${++n}` });
  const state = kv();
  const log = new WhatsNewLog(state, storeMarks(store), () => store.closureAnswers());
  return { store, state, log };
}
type Device = ReturnType<typeof device>;

/** Both ways, as two sync passes through my storage would. */
function sync(a: Device, b: Device) {
  a.store.merge(b.store.doc);
  b.store.merge(a.store.doc);
}

function report(added: string[], changed: { placeId: string; fields: string[] }[] = []): FriendReport {
  return { owner: FRIEND, status: 'updated', whatsNew: { added, removed: [], changed: changed.map((c) => ({ ...c, meaningful: true })), photos: [] } } as unknown as FriendReport;
}
const ctx = (now: number) => ({ now, firstRead: new Set<string>(), placeName: () => 'Chez Paulette', theirSave: () => ({ comment: 'Great', status: null }) });
const flag = (placeId: string) => ({ placeId, name: 'Chez Paulette', signals: [{ reason: 'disused', reliability: 'high', observedAt: '2026-12-01T00:00:00Z' }] }) as never;

afterEach(() => clearSettings());

describe("What's new on all my devices", () => {
  it('read on A (What\'s new left) → no longer unread on B after a sync; a later identical event is news again', () => {
    const a = device(1);
    const b = device(2);
    // The same friend's news, seen by each device at its own pass (other ids, other times).
    a.log.record([report(['osm:node/1'])], ctx(T0));
    b.log.record([report(['osm:node/1'])], ctx(T0 + 3_600_000));
    expect(a.log.entries()[0]!.id).not.toBe(b.log.entries()[0]!.id);
    // Each device's summary has its own window (key); the same places tie them together.
    expect(a.log.entries().map((e) => e.kind)).toEqual(['places']);
    expect(entryKey(a.log.entries()[0]!)).not.toBe(entryKey(b.log.entries()[0]!));
    expect(b.log.unseen()).toBe(1);
    a.log.markVisited(T0 + 60_000);
    expect(a.log.unseen()).toBe(0);
    expect(b.log.unseen()).toBe(1);
    sync(a, b);
    expect(b.log.unseen()).toBe(0);
    expect(b.log.seenIds().has(b.log.entries()[0]!.id)).toBe(true);
    // The friend removes then adds the place again weeks later: news again on B.
    b.log.record([report(['osm:node/1'])], ctx(T0 + MARK_WINDOW_MS + 2 * DAY));
    expect(b.log.unseen()).toBe(1);
  });

  it("a friend's first places grouped on one device and listed one by one on the other: read on either clears both", () => {
    const a = device(1);
    const b = device(2);
    const first = { ...ctx(T0), firstRead: new Set([FRIEND]) };
    a.log.record([report(['osm:node/1', 'osm:node/2'])], first);
    b.log.record([report(['osm:node/1'])], ctx(T0 + 10));
    b.log.record([report(['osm:node/2'])], ctx(T0 + 20));
    expect(a.log.entries().map((e) => e.kind)).toEqual(['followed']);
    // B's passes merge into one unread summary of the same two places.
    expect(b.log.entries().map((e) => [e.kind, e.items?.length])).toEqual([['places', 2]]);
    a.log.markVisited(T0 + 30);
    sync(a, b);
    expect(b.log.unseen()).toBe(0);
    // The other way round.
    const c = device(3);
    const d = device(4);
    c.log.record([report(['osm:node/1', 'osm:node/2'])], first);
    d.log.record([report(['osm:node/1'])], ctx(T0 + 10));
    d.log.record([report(['osm:node/2'])], ctx(T0 + 20));
    d.log.markVisited(T0 + 30);
    sync(c, d);
    expect(c.log.unseen()).toBe(0);
  });

  it("a friend's summary read on one device: later summaries of that friend stay unread, here and on the other device", () => {
    const a = device(1);
    const b = device(2);
    a.log.record([report(['osm:node/1'], [{ placeId: 'osm:node/5', fields: ['comment'] }])], ctx(T0));
    b.log.record([report(['osm:node/1'], [{ placeId: 'osm:node/5', fields: ['comment'] }])], ctx(T0 + 10));
    a.log.markVisited(T0 + 20);
    sync(a, b);
    expect(b.log.unseen()).toBe(0);
    // New places from the same friend, the same day: a new window on both, unread on both.
    a.log.record([report(['osm:node/2'])], ctx(T0 + 30));
    b.log.record([report(['osm:node/2'])], ctx(T0 + 40));
    for (const d of [a, b]) {
      expect(d.log.entries().map((e) => [e.kind, e.items?.map((i) => i.placeId)])).toEqual([
        ['places', ['osm:node/2']],
        ['places', ['osm:node/1', 'osm:node/5']],
      ]);
      expect(d.log.unseen()).toBe(1);
    }
    expect(entryKey(a.log.entries()[0]!)).not.toBe(entryKey(a.log.entries()[1]!));
    // Read on B: cleared on A too after a sync.
    b.log.markVisited(T0 + 50);
    sync(a, b);
    expect(a.log.unseen()).toBe(0);
    // Unread on B but read on A since: the next pass on B starts a new window, not a merge into the read one.
    a.log.record([report(['osm:node/3'])], ctx(T0 + 60));
    b.log.record([report(['osm:node/3'])], ctx(T0 + 70));
    a.log.markVisited(T0 + 80);
    sync(a, b);
    b.log.record([report(['osm:node/4'])], ctx(T0 + 90));
    expect(b.log.entries()[0]!.items!.map((i) => i.placeId)).toEqual(['osm:node/4']);
    expect(b.log.unseen()).toBe(1);
  });

  it('ignored on A → no longer to handle on B (a closure flag; an import ignored as a whole clears its places one by one)', () => {
    const a = device(1);
    const b = device(2);
    a.log.closures.recordChecks([flag('osm:node/7')], {}, T0);
    b.log.closures.recordChecks([flag('osm:node/7')], {}, T0 + DAY);
    expect(b.log.toHandle()).toHaveLength(1);
    a.log.dismiss(a.log.toHandle()[0]!.id, T0 + 2 * DAY);
    sync(a, b);
    expect(b.log.toHandle()).toHaveLength(0);
    expect(b.log.dismissed().has(b.log.entries()[0]!.id)).toBe(true);
    expect(b.log.unseen()).toBe(0);

    a.log.closures.recordImport([flag('osm:node/8'), flag('osm:node/9')], {}, T0);
    b.log.closures.recordChecks([flag('osm:node/8')], {}, T0 + DAY);
    a.log.dismiss(a.log.toHandle().find((e) => e.kind === 'closureImport')!.id, T0 + DAY);
    sync(a, b);
    expect(b.log.toHandle()).toHaveLength(0);
  });

  it('a flag raised again after "Still open" is new on every device, though the old one was ignored', () => {
    const a = device(1);
    const b = device(2);
    a.log.closures.recordChecks([flag('osm:node/7')], {}, T0);
    a.log.dismiss(a.log.toHandle()[0]!.id, T0 + 1);
    a.store.editClosureAnswers({ 'osm:node/7': { decision: 'still_open', decidedAt: new Date(T0 + DAY).toISOString() } });
    sync(a, b);
    const answers = { 'osm:node/7': { decision: 'still_open', decidedAt: new Date(T0 + DAY).toISOString() } } as const;
    b.log.closures.recordChecks([flag('osm:node/7')], answers, T0 + 40 * DAY);
    expect(b.log.toHandle()).toHaveLength(1);
  });

  it('handled on A → answered on B', () => {
    const a = device(1);
    const b = device(2);
    a.log.closures.recordOsmFound([{ placeId: 'p1', name: 'Bistro' }], T0);
    b.log.closures.recordOsmFound([{ placeId: 'p1', name: 'Bistro' }], T0 + 5);
    a.log.handle(a.log.toHandle()[0]!.id, T0 + 10);
    sync(a, b);
    expect(b.log.toHandle()).toHaveLength(0);
    expect(b.log.entries()[0]!.answered).toBe(true);
  });

  it('conflicts: read on A and ignored on B while both are offline: both hold after the sync, on both', () => {
    const a = device(1);
    const b = device(2);
    for (const d of [a, b]) {
      d.log.record([report(['osm:node/1'])], ctx(T0));
      d.log.closures.recordChecks([flag('osm:node/7')], {}, T0);
    }
    a.log.markVisited(T0 + 10);
    b.log.dismiss(b.log.toHandle()[0]!.id, T0 + 20);
    sync(a, b);
    for (const d of [a, b]) {
      expect(d.log.unseen()).toBe(0);
      expect(d.log.toHandle()).toHaveLength(0);
    }
    expect(a.store.accountMarks()).toEqual(b.store.accountMarks());
  });

  it('migration: what a device read and ignored before marks existed clears on my other devices', () => {
    const a = device(1);
    const b = device(2);
    for (const d of [a, b]) {
      d.log.record([report(['osm:node/1'])], ctx(T0));
      d.log.closures.recordChecks([flag('osm:node/7')], {}, T0);
    }
    // Device A of an earlier version: its visit and its "Ignore" are only local values.
    a.state.set('app:whatsnew:visit', T0 + 10);
    a.state.set('app:whatsnew:dismissed', [a.log.closures.entries()[0]!.id]);
    expect(Object.keys(a.store.accountMarks())).toHaveLength(0);
    a.log.migrateMarks(T0 + 20);
    a.log.migrateMarks(T0 + 30); // once
    sync(a, b);
    expect(b.log.unseen()).toBe(0);
    expect(b.log.toHandle()).toHaveLength(0);
  });
});

describe('settings that follow my account', () => {
  it('the migration takes what was chosen (defaults and per-device values are left out)', () => {
    const local: Record<string, string> = { theme: 'auto', locale: 'fr', 'translation.autoRead': '0', actor: 'x', 'lock-failures': '2', 'translation.refusedProposals': JSON.stringify(['p1', 'p2']), 'host-offers-handled': '["t1"]' };
    const { prefs, marks } = migrationPatch((k) => local[k] ?? null);
    expect(prefs).toEqual({ locale: 'fr', 'translation.autoRead': '0' });
    expect(marks).toHaveLength(3);
  });

  it('two devices: each migrates silently, the latest wins, refusals are a union; then a change on one reaches the other', () => {
    const a = device(1);
    const b = device(2);
    // Device A (before the update): dark theme, one refused proposal.
    setSetting('theme', 'dark');
    setSetting('translation.refusedProposals', JSON.stringify(['from-a']));
    let off = bindAccountStore(a.store, { now: T0 });
    expect(a.store.accountPrefs()['theme']?.v).toBe('dark');
    expect(hasAccountMark('p', 'from-a')).toBe(true);
    off();
    clearSettings();
    // Device B, migrated later: light theme, another refusal.
    setSetting('theme', 'light');
    setSetting('translation.refusedProposals', JSON.stringify(['from-b']));
    off = bindAccountStore(b.store, { now: T0 + 1000 });
    off();
    sync(a, b);
    for (const d of [a, b]) {
      expect(d.store.accountPrefs()['theme']?.v).toBe('light');
      expect(Object.keys(d.store.accountMarks())).toHaveLength(2);
    }
    // Later on A: a change, read on B after the sync (and copied to B's own values).
    clearSettings();
    off = bindAccountStore(a.store);
    setSetting('translation.autoRead', '0');
    addAccountMarks('o', ['token-1']);
    expect(getSetting('translation.autoRead')).toBe('0');
    off();
    clearSettings();
    sync(a, b);
    off = bindAccountStore(b.store);
    expect(accountGet('translation.autoRead')).toBe('0');
    expect(getSetting('translation.autoRead')).toBe('0');
    expect(hasAccountMark('o', 'token-1')).toBe(true);
    // Per-device values never go to my document.
    setSetting('lock-failures', '3');
    expect(Object.keys(b.store.accountPrefs())).not.toContain('lock-failures');
    off();
  });
});
