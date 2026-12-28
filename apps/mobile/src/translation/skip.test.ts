/**
 * The background queue never stalls on bad items (0.9.0-beta.65 report: « 691 / 694 commentaires
 * traduits » that never moved): a failing item waits and the next one is tried; after
 * MAX_ITEM_FAILURES (or at once when it is too long, of an unknown language) it is given up,
 * « non traduisible » with its reason, and the counter (stock.ts, from my synced document) is the
 * same on all my devices.
 */
import { describe, expect, it, vi } from 'vitest';

import { BackgroundTranslator, ItemError, MAX_ITEM_FAILURES, nextFailure, type ItemFailure, type Timers } from './background';
import { itemErrorOf, sourceFailure } from './failures';
import { commentHash } from './hash';
import { OwnerServerError } from './ownerServer';
import { CLAIM_MS, FAILURE_KEEP_MS, autoTrToPrune, buildStock, claimValue, claimedElsewhere, failKey, failureValue, parseFailure, type StockInput, type StockItem } from './stock';


const NOW = Date.UTC(2026, 11, 28, 12);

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
      for (let i = 0; i < 12; i++) await Promise.resolve();
      return next.ms;
    },
  };
}

const item = (k: string): StockItem => ({ key: `${k}|en`, kind: 'mine', hash: k, text: k, source: 'fr', target: 'en', author: null, placeId: k, visible: false, views: 0, at: 0 });

/** A queue over `todo` with its failure records in `records` (as agent.tsx keeps them in my document). */
function queue(opts: { todo: StockItem[]; translate: (i: StockItem) => Promise<string>; now?: () => number; sourceWorks?: () => Promise<boolean>; keep?: (i: StockItem) => boolean }) {
  const records = new Map<string, ItemFailure>();
  const saved: string[] = [];
  const timers = fakeTimers();
  let todo = opts.todo;
  const w = new BackgroundTranslator<StockItem>({
    pending: () => todo,
    translate: opts.translate,
    save: (i, t) => {
      saved.push(t);
      if (opts.keep?.(i) !== false) todo = todo.filter((x) => x !== i);
    },
    failureOf: (i) => records.get(i.key) ?? null,
    recordFailure: (i, f) => (f ? records.set(i.key, f) : records.delete(i.key)),
    keyOf: (i) => i.key,
    isGlobal: sourceFailure,
    ...(opts.sourceWorks && { sourceWorks: opts.sourceWorks }),
    timers,
    now: opts.now ?? (() => NOW),
    pauseMs: 10,
    retryMs: 1000,
    itemRetryMs: 60_000,
  });
  return { w, timers, records, saved };
}

describe('the queue never stalls on a bad item', () => {
  it('a comment that is too long is given up at once, and the next one is translated', async () => {
    const translate = vi.fn(async (i: StockItem) => {
      if (i.hash === 'long') throw new ItemError('tooLong', true);
      return `EN ${i.text}`;
    });
    const q = queue({ todo: [item('long'), item('b'), item('c')], translate });
    q.w.start();
    await q.timers.run();
    expect(q.records.get('long|en')).toMatchObject({ final: true, reason: 'tooLong' });
    expect(q.w.state).toMatchObject({ kind: 'idle' });
    await q.timers.run();
    await q.timers.run();
    expect(q.saved).toEqual(['EN b', 'EN c']);
    // Only the given up item is left: never tried again.
    await q.timers.run();
    expect(translate).toHaveBeenCalledTimes(3);
    expect(q.w.state).toEqual({ kind: 'idle', remaining: 0 });
  });

  it('an item that keeps failing waits longer each time, then is given up after MAX_ITEM_FAILURES; the others go on', async () => {
    // A clock that moves a little at each reading (successes come after the failure before them).
    let now = NOW;
    const q = queue({
      todo: [item('bad'), item('b'), item('c'), item('d')],
      now: () => now++,
      // Only the bad item left: its failures count once the source answers its own test.
      sourceWorks: async () => true,
      translate: async (i) => {
        if (i.hash === 'bad') throw new OwnerServerError('http', 500);
        return `EN ${i.text}`;
      },
    });
    q.w.start();
    await q.timers.run();
    expect(q.records.get('bad|en')).toMatchObject({ n: 1, final: false });
    for (let i = 0; i < 3; i++) await q.timers.run();
    expect(q.saved).toEqual(['EN b', 'EN c', 'EN d']);
    const waits: number[] = [q.records.get('bad|en')!.next - q.records.get('bad|en')!.at];
    for (let k = 2; k <= MAX_ITEM_FAILURES; k++) {
      const before = q.records.get('bad|en')!;
      expect(before.final).toBe(false);
      // Not tried before its time: the queue only waits.
      expect(q.w.state).toMatchObject({ kind: 'idle', remaining: 1 });
      now = before.next;
      for (let i = 0; i < 3 && q.records.get('bad|en')!.n < k; i++) await q.timers.run();
      const after = q.records.get('bad|en')!;
      expect(after.n).toBe(k);
      waits.push(after.next - after.at);
    }
    expect(q.records.get('bad|en')).toMatchObject({ final: true, reason: 'error', n: MAX_ITEM_FAILURES });
    // Doubled each time (the last one is final).
    expect(waits[1]).toBe(2 * waits[0]!);
  });

  it('nothing succeeded yet: a failure counts only when the source answers its own test', async () => {
    const works = vi.fn(async () => true);
    const q = queue({ todo: [item('only')], translate: async () => Promise.reject(new OwnerServerError('empty')), sourceWorks: works });
    q.w.start();
    await q.timers.run();
    expect(works).toHaveBeenCalled();
    expect(q.records.get('only|en')).toMatchObject({ n: 1 });

    const down = queue({ todo: [item('only')], translate: async () => Promise.reject(new OwnerServerError('empty')), sourceWorks: async () => false });
    down.w.start();
    await down.timers.run();
    expect(down.records.get('only|en')).toMatchObject({ n: 0, final: false });
  });

  it('the source down (unreachable): the whole queue waits, the item is not held responsible', async () => {
    const q = queue({ todo: [item('a'), item('b')], translate: async () => Promise.reject(new OwnerServerError('unreachable')), sourceWorks: async () => false });
    q.w.start();
    await q.timers.run();
    expect(q.w.state).toMatchObject({ kind: 'paused', reason: 'error' });
    expect(q.records.get('a|en')).toMatchObject({ n: 0, final: false });
  });

  it('a translation saved but still to do (the save kept nothing) is a failure of that item', async () => {
    const q = queue({ todo: [item('ghost'), item('b')], translate: async (i) => `EN ${i.text}`, keep: (i) => i.hash !== 'ghost' });
    q.w.start();
    await q.timers.run();
    await q.timers.run();
    expect(q.records.get('ghost|en')).toMatchObject({ n: 1, reason: 'error' });
    expect(q.saved).toEqual(['EN ghost', 'EN b']);
  });

  it('a success clears the item’s record', async () => {
    let fail = true;
    let now = NOW;
    const q = queue({ todo: [item('a')], now: () => now, translate: async () => (fail ? Promise.reject(new Error('boom')) : 'ok'), sourceWorks: async () => true });
    q.w.start();
    await q.timers.run();
    expect(q.records.has('a|en')).toBe(true);
    fail = false;
    now += 60_000;
    await q.timers.run();
    expect(q.saved).toEqual(['ok']);
    expect(q.records.has('a|en')).toBe(false);
  });

  it('the failure record: backoff doubled, a failure that does not count keeps the count', () => {
    const a = nextFailure(null, 'error', { final: false, counts: true, now: 0, retryMs: 100 });
    expect(a).toEqual({ n: 1, reason: 'error', at: 0, next: 100, final: false });
    const b = nextFailure(a, 'error', { final: false, counts: true, now: 1000, retryMs: 100 });
    expect(b.next).toBe(1200);
    expect(nextFailure(b, 'error', { final: false, counts: false, now: 2000, retryMs: 100 })).toMatchObject({ n: 2, final: false });
    expect(nextFailure(b, 'error', { final: false, counts: true, now: 2000 })).toMatchObject({ n: 3, final: true });
    expect(nextFailure(null, 'unknownLang', { final: true, counts: true, now: 0 })).toMatchObject({ final: true, reason: 'unknownLang' });
  });

  it("which errors are the item's (length, language, this text only) and which the source's", () => {
    expect(itemErrorOf(new OwnerServerError('tooLong', 413), 'fr')).toMatchObject({ reason: 'tooLong', final: true });
    expect(itemErrorOf(new OwnerServerError('http', 422, { code: 'languageNotOffered' }), '')).toMatchObject({ reason: 'unknownLang', final: true });
    expect(itemErrorOf(new OwnerServerError('http', 422, { code: 'languageNotOffered' }), 'es')).toMatchObject({ reason: 'unsupportedLang', final: true });
    expect(itemErrorOf(new OwnerServerError('unavailable', 502, { code: 'nextcloudFailed', textOnly: true }), 'fr')).toMatchObject({ reason: 'error', final: false, sure: false });
    expect(itemErrorOf(new OwnerServerError('unreachable'), 'fr')).toBeNull();
    expect(sourceFailure(new OwnerServerError('unreachable'))).toBe(true);
    expect(sourceFailure(new OwnerServerError('limit', 429))).toBe(true);
    expect(sourceFailure(new OwnerServerError('unavailable', 502, { textOnly: true }))).toBe(false);
    expect(sourceFailure(new Error('no translator'))).toBe(true);
    expect(sourceFailure(new TypeError('Failed to fetch'))).toBe(true);
    expect(sourceFailure(new Error('autoTr: too many'))).toBe(false);
  });
});

describe('the counter: « 691 / 694 commentaires traduits, 3 impossibles », the same on every device', () => {
  const comments = ['Très bon restaurant, service rapide et gentil.', 'Une petite terrasse au soleil, parfaite le matin.', 'Le meilleur café du quartier, sans hésiter.', 'Trop de monde le samedi, mieux vaut réserver.'];
  const mine = comments.map((c, i) => ({ placeId: `p${i}`, comment: c, commentLang: 'fr', updatedAt: i }));
  const key = (i: number) => `p${i}:${commentHash(comments[i]!)}|en`;
  const base = (over: Partial<StockInput>): StockInput => ({ reader: 'fr', mine, synced: {}, device: 'A', now: NOW, ...over });

  it('given up items are counted as impossible with their reason, waiting ones as remaining', () => {
    const synced = {
      [failKey({ key: key(0) })]: failureValue({ n: 1, reason: 'tooLong', at: NOW - 1000, next: 0, final: true }),
      [failKey({ key: key(1) })]: failureValue({ n: 3, reason: 'error', at: NOW - 1000, next: 0, final: true }),
      [failKey({ key: key(2) })]: failureValue({ n: 1, reason: 'error', at: NOW - 1000, next: NOW + 60_000, final: false }),
    };
    const s = buildStock(base({ synced }));
    expect(s.impossible).toBe(2);
    expect(s.skipped.map((x) => [x.placeId, x.reason])).toEqual([
      ['p0', 'tooLong'],
      ['p1', 'error'],
    ]);
    expect(s.items.map((x) => x.placeId)).toEqual(['p3']);
    expect(s.total).toBe(4);
    expect(s.done).toBe(0);
    // Another device of mine, with the same synced document: the same counts.
    const b = buildStock(base({ synced, device: 'B' }));
    expect([b.done, b.impossible, b.total]).toEqual([s.done, s.impossible, s.total]);
  });

  it('a comment that already holds the most versions is not queued (its save would be refused at every pass)', () => {
    const full = { de: 'a', es: 'b', it: 'c', nl: 'd', pt: 'e', ja: 'f' };
    const s = buildStock(base({ mine: [{ placeId: 'p', comment: comments[0]!, commentLang: 'fr', commentTr: full, updatedAt: 0 }] }));
    expect(s.items).toEqual([]);
  });

  it('records parse defensively; old ones are pruned (the item is tried again)', () => {
    expect(parseFailure('{"n":2,"r":"unknownLang","at":5,"nx":9}')).toEqual({ n: 2, reason: 'unknownLang', at: 5, next: 9, final: false });
    expect(parseFailure('{"n":3,"r":"weird","at":5,"g":1}')).toMatchObject({ reason: 'error', final: true });
    expect(parseFailure('nope')).toBeNull();
    const entries = { 'f\nold\nen': failureValue({ n: 3, reason: 'error', at: NOW - FAILURE_KEEP_MS - 1, next: 0, final: true }), 'f\nnew\nen': failureValue({ n: 1, reason: 'error', at: NOW, next: NOW + 1, final: false }) };
    expect(autoTrToPrune(entries, NOW, 100)).toEqual(['f\nold\nen']);
  });

  it('a claim far beyond its length (a device with a wrong clock) does not hold an item forever', () => {
    expect(claimedElsewhere(claimValue('B', NOW), 'A', NOW)).toBe(true);
    expect(claimedElsewhere(JSON.stringify({ d: 'B', x: NOW + 10 * CLAIM_MS }), 'A', NOW)).toBe(false);
  });
});
