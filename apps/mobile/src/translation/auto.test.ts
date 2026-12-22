/**
 * Automatic translation: the choice of a provider (and the privacy rule), the reader's cache, the
 * one-at-a-time queue, proposals to the author (stale, accepted, refused, withdrawn), and the
 * background translation of my comments (what remains, pacing, errors, offline).
 */
import { describe, expect, it, vi } from 'vitest';

import { BackgroundTranslator, pendingTranslations, type BackgroundItem, type Timers } from './background';
import { TranslationCache, type CacheBackend } from './cache';
import { commentHash } from './hash';
import { allowedFor, chooseProvider, commentAuthorProvider, orderProviders, type TranslationProvider } from './providers';
import { CancelledError, TranslationQueue } from './queue';
import { pendingProposals, proposalEntry, proposalId, proposalsToWithdraw, type IncomingProposal } from './suggestions';
import { decodeTrSuggestion } from '@triangulair/sync';

const provider = (id: string, scope: TranslationProvider['scope'], can = true): TranslationProvider => ({
  id,
  scope,
  canTranslate: vi.fn(async () => can),
  translate: vi.fn(async (r) => `${id}: ${r.text}`),
});

describe('choosing a provider', () => {
  const req = { text: 'Super pizza', source: 'fr', target: 'en', author: 'friend-a' };

  it('takes the first that can, my own before an author’s server', async () => {
    const onDevice = provider('on-device', 'mine', false);
    const ollama = provider('ollama', 'mine');
    const theirs = provider('their-server', { author: 'friend-a' });
    expect((await chooseProvider(req, [theirs, onDevice, ollama]))?.id).toBe('ollama');
    expect((await chooseProvider(req, [theirs, onDevice]))?.id).toBe('their-server');
    expect(orderProviders([{ p: theirs, priority: 1 }, { p: ollama, priority: 20 }, { p: onDevice, priority: 10 }]).map((p) => p.id)).toEqual(['on-device', 'ollama', 'their-server']);
  });

  it('never sends a comment to someone else’s server: an author’s server translates that author’s comments only', async () => {
    const theirs = provider('their-server', { author: 'friend-a' });
    expect(await chooseProvider({ ...req, author: 'friend-b' }, [theirs])).toBeNull();
    expect(await chooseProvider({ ...req, author: 'public' }, [theirs])).toBeNull();
    expect(await chooseProvider({ ...req, author: null }, [theirs])).toBeNull();
    expect(theirs.canTranslate).not.toHaveBeenCalled();
    expect(allowedFor({ scope: 'mine' }, { author: 'anyone' })).toBe(true);
  });

  it("a friend's own server (comment-author scope): only for that friend's comments, after mine", async () => {
    const legacy = { id: 'owner-server', canTranslate: vi.fn((c: { author: string }) => c.author === 'friend-a'), translate: vi.fn(async (c: { text: string; author: string }) => ({ text: `srv ${c.text}`, via: { kind: 'owner-server' as const, owner: c.author } })) };
    const srv = commentAuthorProvider(legacy);
    expect((await chooseProvider(req, [srv]))?.id).toBe('owner-server');
    expect(await srv.translate(req)).toBe('srv Super pizza');
    expect(await chooseProvider({ ...req, author: 'friend-b' }, [srv])).toBeNull();
    expect(await chooseProvider({ ...req, author: null }, [srv])).toBeNull();
    expect(await chooseProvider({ ...req, author: 'public' }, [srv])).toBeNull();
    expect((await chooseProvider(req, [srv, provider('ollama', 'mine')]))?.id).toBe('ollama');
  });

  it('nothing for the same language or an empty text; a provider that throws is skipped', async () => {
    const p = provider('ollama', 'mine');
    expect(await chooseProvider({ ...req, target: 'fr-CA' }, [p])).toBeNull();
    expect(await chooseProvider({ ...req, text: ' ' }, [p])).toBeNull();
    const broken: TranslationProvider = { ...provider('x', 'mine'), canTranslate: async () => { throw new Error('x'); } };
    expect((await chooseProvider(req, [broken, p]))?.id).toBe('ollama');
  });
});

function memoryBackend(): CacheBackend & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get: async (k) => map.get(k) ?? null,
    set: async (k, v) => void map.set(k, v),
    delete: async (k) => void map.delete(k),
    keys: async () => [...map.keys()],
    clear: async () => map.clear(),
  };
}

describe("the reader's cache", () => {
  it('keeps one entry per (comment hash, target language), on the device, bounded', async () => {
    const b = memoryBackend();
    let now = 1;
    const cache = new TranslationCache(b, 2, () => now++);
    await cache.set('Super pizza', 'en', 'Great pizza');
    expect(await cache.get('Super pizza', 'en')).toBe('Great pizza');
    expect(await cache.get('Super pizza', 'de')).toBeNull();
    expect(await cache.get('Super pizza!', 'en')).toBeNull();
    expect([...b.map.keys()]).toEqual([`${commentHash('Super pizza')}|en`]);
    // Read back by a new session (memory empty).
    expect(await new TranslationCache(b).get('Super pizza', 'en')).toBe('Great pizza');
    await cache.set('B', 'en', 'b');
    await cache.set('C', 'en', 'c');
    expect(b.map.size).toBe(2);
    expect(await new TranslationCache(b).get('Super pizza', 'en')).toBeNull();
    await cache.clear();
    expect(b.map.size).toBe(0);
  });

  it('hashes comments the same way everywhere (22 URL-safe characters, trimmed, NFC)', () => {
    expect(commentHash('Café')).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(commentHash(' Cafe\u0301 ')).toBe(commentHash('Café'));
    expect(commentHash('a')).not.toBe(commentHash('b'));
  });
});

describe('the one-at-a-time queue', () => {
  it('runs jobs one after another; a cancelled waiting job never runs, a running one is aborted', async () => {
    const q = new TranslationQueue();
    const log: string[] = [];
    let release!: () => void;
    const a = q.add('a', () => new Promise<string>((r) => { log.push('a'); release = () => r('A'); }));
    const b = q.add('b', async () => { log.push('b'); return 'B'; });
    const c = q.add('c', async () => { log.push('c'); return 'C'; });
    expect(q.size).toBe(3);
    b.cancel();
    await expect(b.promise).rejects.toBeInstanceOf(CancelledError);
    expect(log).toEqual(['a']);
    release();
    expect(await a.promise).toBe('A');
    expect(await c.promise).toBe('C');
    expect(log).toEqual(['a', 'c']);
    const d = q.add('d', (signal) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
    await Promise.resolve();
    d.cancel();
    await expect(d.promise).rejects.toBeInstanceOf(CancelledError);
    expect(q.size).toBe(0);
  });
});

describe('proposing a translation to the author', () => {
  const original = 'Super pizza, patron sympa.';
  const [key, value] = proposalEntry('friend-a', 'osm:node/1', 'en', original, ' Great pizza ', Date.parse('2026-12-20T10:00:00Z'));
  const s = decodeTrSuggestion(JSON.parse(value))!;

  it('encodes a record keyed by friend, place and language, tied to the hash of the original', () => {
    expect(key).toBe('friend-a\nosm:node/1\nen');
    expect(s).toEqual({ place: 'osm:node/1', lang: 'en', src: commentHash(original), text: 'Great pizza', at: '2026-12-20' });
  });

  it('author side: stale proposals (the original changed) are discarded, accepted and refused ones hidden', () => {
    const p: IncomingProposal = { from: 'friend-b', s };
    const mine = (comment: string, tr: Record<string, string> = {}) => () => ({ comment, commentTr: tr });
    expect(pendingProposals([p], mine(original))).toEqual([p]);
    expect(pendingProposals([p], mine('Super pizza, patron très sympa.'))).toEqual([]);
    expect(pendingProposals([p], mine(original, { en: 'Great pizza' }))).toEqual([]);
    expect(pendingProposals([p], mine(original, { en: 'Something else' }))).toEqual([p]);
    expect(pendingProposals([p], () => null)).toEqual([]);
    expect(pendingProposals([p], mine(original), new Set([proposalId(p)]))).toEqual([]);
    // One per place and language: the newest.
    const newer = { from: 'friend-c', s: { ...s, text: 'Great pizza!', at: '2026-12-21' } };
    expect(pendingProposals([p, newer], mine(original))).toEqual([newer]);
  });

  it('reader side: withdrawn once accepted, stale or gone; kept while unknown', () => {
    const entries = { [key]: value, 'friend-a\nosm:node/2\nen': 'not json' };
    expect(proposalsToWithdraw(entries, () => undefined)).toEqual(['friend-a\nosm:node/2\nen']);
    expect(proposalsToWithdraw({ [key]: value }, () => ({ comment: original }))).toEqual([]);
    expect(proposalsToWithdraw({ [key]: value }, () => ({ comment: original, commentTr: { en: 'Great pizza' } }))).toEqual([key]);
    expect(proposalsToWithdraw({ [key]: value }, () => ({ comment: 'Changed' }))).toEqual([key]);
    expect(proposalsToWithdraw({ [key]: value }, () => null)).toEqual([key]);
  });
});

describe('background translation of my comments', () => {
  const save = (placeId: string, comment: string, extra: Record<string, unknown> = {}) => ({ placeId, comment, commentLang: 'fr', commentTr: {}, commentTrAuto: {}, deletedAt: null, ...extra });

  it('lists comments without a version, and automatic versions made from an older text; never mine', () => {
    const c = 'Super pizza, patron sympa.';
    const list = pendingTranslations(
      [
        save('p1', c),
        save('p2', c, { commentTr: { en: 'Mine' } }),
        save('p3', c, { commentTr: { en: 'Auto' }, commentTrAuto: { en: commentHash(c) } }),
        save('p4', c, { commentTr: { en: 'Old auto' }, commentTrAuto: { en: commentHash('older') } }),
        save('p5', ''),
        save('p6', c, { deletedAt: 5 }),
        save('p7', 'Great pizza', { commentLang: 'en' }),
        save('p8', 'Pizza', { commentLang: null }),
      ],
      ['en', 'de'],
    );
    expect(list.map((i) => `${i.placeId}:${i.lang}`)).toEqual(['p1:en', 'p1:de', 'p2:de', 'p3:de', 'p4:en', 'p4:de', 'p7:de']);
    expect(list[0]).toMatchObject({ source: 'fr', text: c, src: commentHash(c) });
  });

  /** Timers run by hand. */
  function fakeTimers(): Timers & { run: () => Promise<number | null> } {
    const q: { fn: () => void; ms: number; h: number }[] = [];
    let n = 0;
    return {
      setTimeout: (fn, ms) => (q.push({ fn, ms, h: ++n }), n),
      clearTimeout: (h) => {
        const i = q.findIndex((x) => x.h === h);
        if (i >= 0) q.splice(i, 1);
      },
      async run() {
        const next = q.shift();
        if (!next) return null;
        next.fn();
        for (let i = 0; i < 5; i++) await Promise.resolve();
        return next.ms;
      },
    };
  }
  const item = (placeId: string): BackgroundItem => ({ placeId, lang: 'en', source: 'fr', text: placeId, src: 'x'.repeat(22) });

  it('one at a time, a pause between two, idle when done', async () => {
    let todo = [item('a'), item('b')];
    const saved: string[] = [];
    const timers = fakeTimers();
    const translate = vi.fn(async (i: BackgroundItem) => `EN ${i.placeId}`);
    const w = new BackgroundTranslator({ pending: () => todo, translate, save: (i, t) => { saved.push(t); todo = todo.filter((x) => x !== i); }, timers, pauseMs: 3000, idleMs: 60_000 });
    w.start();
    expect(await timers.run()).toBe(0);
    expect(saved).toEqual(['EN a']);
    expect(w.state).toEqual({ kind: 'idle', remaining: 1 });
    w.nudge(); // a change between two: the pause is kept
    expect(await timers.run()).toBe(3000);
    expect(saved).toEqual(['EN a', 'EN b']);
    expect(await timers.run()).toBe(3000);
    expect(w.state).toEqual({ kind: 'idle', remaining: 0 });
    expect(translate).toHaveBeenCalledTimes(2);
    w.stop();
    expect(w.state).toEqual({ kind: 'off' });
    expect(await timers.run()).toBe(null);
  });

  it('stops on an error and tries again later (longer each time); waits while offline', async () => {
    const timers = fakeTimers();
    let fail = true;
    let online = false;
    const saved: string[] = [];
    let todo = [item('a')];
    const w = new BackgroundTranslator({
      pending: () => todo,
      translate: async () => { if (fail) throw new Error('down'); return 'ok'; },
      save: (i, t) => { saved.push(t); todo = []; },
      online: () => online,
      timers,
      retryMs: 1000,
    });
    w.start();
    await timers.run();
    expect(w.state).toEqual({ kind: 'paused', remaining: 1, reason: 'offline' });
    online = true;
    expect(await timers.run()).toBe(1000);
    expect(w.state).toMatchObject({ kind: 'paused', reason: 'error' });
    expect(await timers.run()).toBe(1000);
    expect(w.state).toMatchObject({ kind: 'paused', reason: 'error' });
    fail = false;
    expect(await timers.run()).toBe(2000);
    expect(saved).toEqual(['ok']);
  });
});
