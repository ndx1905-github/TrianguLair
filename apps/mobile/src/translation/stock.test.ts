/**
 * The automatic French ↔ English translation of the whole stock (stock.ts, detect.ts
 * `detectFrEn`, background.ts): detection, what is queued and in which order, the quota stop,
 * resuming, claims across devices, edits, tags, and what a reader sees.
 */
import { describe, expect, it, vi } from 'vitest';

import { BackgroundTranslator, type Timers } from './background';
import { detectFrEn } from './detect';
import { commentHash } from './hash';
import {
  CLAIM_MS,
  asLabel,
  autoTrToPrune,
  buildStock,
  claimKey,
  claimValue,
  claimedElsewhere,
  nextUtcDay,
  quotaReached,
  readKey,
  readValue,
  readerDisplay,
  syncedTranslation,
  type StockInput,
  type StockItem,
} from './stock';

const NOW = Date.UTC(2026, 11, 25, 12);
const base = (over: Partial<StockInput> = {}): StockInput => ({ reader: 'fr', synced: {}, device: 'A', now: NOW, ...over });
const FR = 'Très bon accueil, les pâtes sont excellentes et pas chères.';
const EN = 'Great food and really friendly staff, we will come back.';

describe('detectFrEn: French, English or unknown', () => {
  it('French and English sentences', () => {
    for (const s of [FR, 'Le meilleur kebab de la ville', 'Ouvert tard le soir, idéal après un concert', 'Fermé le lundi', "C'est cher"]) expect(detectFrEn(s), s).toBe('fr');
    for (const s of [EN, 'The best kebab in town', 'Open late, perfect after a gig', 'Closed on Mondays', "Don't go", 'Oysters on Sunday morning.']) expect(detectFrEn(s), s).toBe('en');
  });

  it('very short, mixed or another language: unknown', () => {
    for (const s of ['Top', 'Super !', 'Pizza margherita', 'OK', '👍', 'Very good. Très bon accueil et pas cher du tout.', 'Muy buena comida y el servicio es excelente', 'Das Essen ist sehr gut und nicht teuer', 'Привет, как дела у вас', '']) {
      expect(detectFrEn(s), s).toBeNull();
    }
  });
});

describe('buildStock: what is translated, and in which order', () => {
  it('tags first, then places on screen, then the most viewed, then the newest', () => {
    const s = buildStock(
      base({
        reader: 'fr',
        tags: [{ id: 't1', name: 'Rooftop bars', labels: { en: 'Rooftop bars' } }],
        mine: [
          { placeId: 'p-old', comment: FR, updatedAt: 1 },
          { placeId: 'p-new', comment: 'Une petite cave à vins très sympa avec des tapas.', updatedAt: 5 },
        ],
        others: [
          { placeId: 'p-seen', author: 'lea', comment: EN, updatedAt: 2 },
          { placeId: 'p-screen', author: 'tom', comment: 'Cozy place with a nice view, cash only.', updatedAt: 0 },
        ],
        visible: new Set(['p-screen']),
        views: new Map([['p-seen', 3]]),
      }),
    );
    expect(s.items.map((i) => i.tagId ?? i.placeId)).toEqual(['t1', 'p-screen', 'p-seen', 'p-new', 'p-old']);
    expect(s.items.map((i) => `${i.source}>${i.target}`)).toEqual(['en>fr', 'en>fr', 'en>fr', 'fr>en', 'fr>en']);
    expect(s.items.find((i) => i.placeId === 'p-seen')!.author).toBe('lea');
    expect(s.items.find((i) => i.kind === 'mine')!.author).toBeNull();
    expect(s.total).toBe(5);
    expect(s.done).toBe(0);
  });

  it('mine: into the other language; a version I wrote is never replaced; an automatic one is redone after an edit', () => {
    const edited = 'Très bon accueil, les pizzas sont excellentes et pas chères.';
    const s = buildStock(
      base({
        mine: [
          { placeId: 'mine-hand', comment: FR, commentTr: { en: 'My own words' }, updatedAt: 1 },
          { placeId: 'mine-auto-ok', comment: FR, commentTr: { en: 'auto' }, commentTrAuto: { en: commentHash(FR) }, updatedAt: 1 },
          { placeId: 'mine-edited', comment: edited, commentTr: { en: 'old auto' }, commentTrAuto: { en: commentHash(FR) }, updatedAt: 1 },
          { placeId: 'mine-en', comment: EN, updatedAt: 1 },
          { placeId: 'mine-short', comment: 'Top', updatedAt: 1 },
          { placeId: 'mine-de', comment: FR, commentLang: 'de', updatedAt: 1 },
        ],
      }),
    );
    // Tagged German by me: kept as it is, and both French and English made.
    expect(s.items.map((i) => `${i.placeId}:${i.target}`).sort()).toEqual(['mine-de:en', 'mine-de:fr', 'mine-edited:en', 'mine-en:fr']);
    expect(s.items.find((i) => i.placeId === 'mine-edited')!.hash).toBe(commentHash(edited));
    expect(s.done).toBe(2);
  });

  it('my community reviews: translated unless a version is there (an edit drops the automatic ones)', () => {
    const s = buildStock(
      base({
        community: [
          { map: 'm', p: 'local:a', comment: FR, lang: 'fr', tr: {}, tra: [], at: 3 },
          { map: 'm', p: 'local:b', comment: EN, lang: null, tr: { fr: 'auto' }, tra: ['fr'], at: 2 },
        ],
      }),
    );
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ kind: 'community', map: 'm', p: 'local:a', target: 'en' });
    expect(s.done).toBe(1);
  });

  it("others': into my language only, not when their author published one, once per text, and done once synced", () => {
    const h = commentHash(EN);
    const others = [
      { placeId: 'a', author: 'lea', comment: EN, updatedAt: 1 },
      { placeId: 'b', author: 'tom', comment: EN, updatedAt: 1 },
      { placeId: 'c', author: 'ana', comment: 'Cozy place with a nice view, cash only.', commentTr: { 'fr-CA': 'Endroit chaleureux' }, updatedAt: 1 },
      { placeId: 'd', author: 'max', comment: FR, updatedAt: 1 },
    ];
    const first = buildStock(base({ others }));
    expect(first.items.map((i) => i.placeId)).toEqual(['a']);
    expect(first.total).toBe(1);
    const after = buildStock(base({ others, synced: { [readKey(h, 'fr')]: readValue('Super cuisine', 'en', NOW) } }));
    expect(after.items).toEqual([]);
    expect(after.done).toBe(1);
    // An English reader: the French one instead.
    expect(buildStock(base({ others, reader: 'en' })).items.map((i) => i.placeId)).toEqual(['d']);
    // Another app language: nothing of others'.
    expect(buildStock(base({ others, reader: 'de' })).items).toEqual([]);
  });

  it("an edited comment by someone else is a new text: translated again (the old translation stays until pruned)", () => {
    const old = commentHash(EN);
    const edited = `${EN} The terrace is open in summer.`;
    const s = buildStock(base({ others: [{ placeId: 'a', author: 'lea', comment: edited, updatedAt: 1 }], synced: { [readKey(old, 'fr')]: readValue('x', 'en', NOW) } }));
    expect(s.items.map((i) => i.hash)).toEqual([commentHash(edited)]);
  });

  it('my own text read back through a community map is not translated twice', () => {
    const s = buildStock(base({ community: [{ map: 'm', p: 'local:a', comment: FR, lang: 'fr', tr: { en: 'x' }, tra: ['en'], at: 1 }], others: [{ placeId: 'a', author: 'community:me', comment: FR, updatedAt: 1 }], reader: 'en' }));
    expect(s.items).toEqual([]);
  });
});

describe('claims: two devices never translate the same comment', () => {
  const others = [
    { placeId: 'a', author: 'lea', comment: EN, updatedAt: 2 },
    { placeId: 'b', author: 'tom', comment: 'Cozy place with a nice view, cash only.', updatedAt: 1 },
  ];
  it("another device's claim is skipped until it expires; mine is not", () => {
    const first = buildStock(base({ others }));
    const key = claimKey(first.items[0]!);
    const synced = { [key]: claimValue('B', NOW) };
    const onA = buildStock(base({ others, synced }));
    expect(onA.items.map((i) => i.placeId)).toEqual(['b']);
    expect(onA.total).toBe(2);
    expect(buildStock(base({ others, synced, device: 'B' })).items).toHaveLength(2);
    expect(buildStock(base({ others, synced, now: NOW + CLAIM_MS + 1 })).items).toHaveLength(2);
    expect(claimedElsewhere(synced[key], 'A', NOW)).toBe(true);
    expect(claimedElsewhere('not json', 'A', NOW)).toBe(false);
  });

  it('expired claims and the oldest translations beyond the limit are pruned', () => {
    const entries = {
      'c\nh1\nfr': claimValue('B', NOW - CLAIM_MS - 1),
      'c\nh2\nfr': claimValue('B', NOW),
      'r\nh3\nfr': readValue('a', 'en', 1),
      'r\nh4\nfr': readValue('b', 'en', 2),
      'r\nh5\nfr': readValue('c', 'en', 3),
    };
    expect(autoTrToPrune(entries, NOW, 2).sort()).toEqual(['c\nh1\nfr', 'r\nh3\nfr']);
  });
});

describe('quota, pause and resume (BackgroundTranslator)', () => {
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
        for (let i = 0; i < 6; i++) await Promise.resolve();
        return next.ms;
      },
    };
  }
  const item = (k: string): StockItem => ({ key: `${k}|en`, kind: 'mine', hash: k, text: k, source: 'fr', target: 'en', author: null, placeId: k, visible: false, views: 0, at: 0 });

  it('stops at 80% of the daily limit and goes on the next UTC day', async () => {
    expect(quotaReached({ daily: 1000, usedToday: 799 })).toBe(false);
    expect(quotaReached({ daily: 1000, usedToday: 800 })).toBe(true);
    expect(quotaReached(null)).toBe(false);
    expect(nextUtcDay(NOW)).toBe(Date.UTC(2026, 11, 26));

    const timers = fakeTimers();
    let used = 798;
    let now = NOW;
    let todo = [item('a'), item('b'), item('c')];
    const w = new BackgroundTranslator<StockItem>({
      pending: () => todo,
      blocked: () => (quotaReached({ daily: 1000, usedToday: used }) ? { reason: 'quota', until: nextUtcDay(now) } : null),
      translate: async (i) => (used++, `EN ${i.text}`),
      save: (i) => (todo = todo.filter((x) => x !== i)),
      timers,
      now: () => now,
      pauseMs: 10,
    });
    w.start();
    await timers.run();
    await timers.run();
    expect(todo.map((x) => x.hash)).toEqual(['c']);
    const wait = await timers.run();
    expect(wait).toBe(10);
    expect(w.state).toMatchObject({ kind: 'paused', reason: 'quota', until: Date.UTC(2026, 11, 26) });
    // Waits until the next day (at most 6 h at a time, then looks again).
    expect(await timers.run()).toBe(6 * 3600_000);
    now = Date.UTC(2026, 11, 26, 0, 1);
    used = 0;
    await timers.run();
    expect(todo).toEqual([]);
  });

  it('paused by me: nothing is translated until I resume; a claim taken elsewhere is skipped', async () => {
    const timers = fakeTimers();
    let paused = true;
    const translate = vi.fn(async (i: StockItem) => `EN ${i.text}`);
    let todo = [item('a'), item('b')];
    const w = new BackgroundTranslator<StockItem>({
      pending: () => todo,
      blocked: () => (paused ? { reason: 'user' } : null),
      claim: (i) => i.hash !== 'a',
      translate,
      save: (i) => (todo = todo.filter((x) => x !== i)),
      timers,
    });
    w.start();
    await timers.run();
    expect(w.state).toMatchObject({ kind: 'paused', reason: 'user' });
    expect(translate).not.toHaveBeenCalled();
    paused = false;
    await timers.run();
    expect(translate.mock.calls.map((c) => c[0].hash)).toEqual(['b']);
  });

  it('a failure releases the claim and backs off; small batches with a longer pause', async () => {
    const timers = fakeTimers();
    const released: string[] = [];
    let fail = true;
    let todo = [item('a'), item('b'), item('c')];
    const w = new BackgroundTranslator<StockItem>({
      pending: () => todo,
      claim: () => true,
      release: (i) => released.push(i.hash),
      translate: async (i) => {
        if (fail) throw new Error('Ollama down');
        return i.text;
      },
      save: (i) => (todo = todo.filter((x) => x !== i)),
      timers,
      retryMs: 1000,
      pauseMs: 5,
      batchSize: 2,
      batchPauseMs: 500,
    });
    w.start();
    await timers.run();
    expect(released).toEqual(['a']);
    expect(w.state).toMatchObject({ kind: 'paused', reason: 'error' });
    fail = false;
    expect(await timers.run()).toBe(1000);
    expect(await timers.run()).toBe(5);
    // Two in a row: the batch pause.
    expect(await timers.run()).toBe(500);
    expect(todo).toEqual([]);
  });

  it('resumes after a restart (or on another device) from what is stored: only the rest is queued', () => {
    const mine = [
      { placeId: 'a', comment: FR, updatedAt: 1 },
      { placeId: 'b', comment: EN, updatedAt: 2 },
    ];
    const before = buildStock(base({ mine }));
    expect(before.items).toHaveLength(2);
    // "a" got its version before the app was closed: a new device or a restart plans "b" only.
    const after = buildStock(base({ mine: [{ ...mine[0]!, commentTr: { en: 'x' }, commentTrAuto: { en: commentHash(FR) } }, mine[1]!] }));
    expect(after.items.map((i) => i.placeId)).toEqual(['b']);
    expect(after).toMatchObject({ done: 1, total: 2 });
  });
});

describe('tags: the missing French or English name', () => {
  it('fills the missing language, never over a name I set; redone when its source label changed', () => {
    const s = buildStock(
      base({
        tags: [
          { id: 'only-fr', name: 'Glaciers', labels: { fr: 'Glaciers' } },
          { id: 'both', name: 'Bars', labels: { fr: 'Bars', en: 'Bars' } },
          { id: 'auto-ok', name: 'Terrasses', labels: { fr: 'Terrasses', en: 'Terraces' }, auto: { en: commentHash('Terrasses') } },
          { id: 'auto-stale', name: 'Terrasses chauffées', labels: { fr: 'Terrasses chauffées', en: 'Terraces' }, auto: { en: commentHash('Terrasses') } },
          { id: 'none', name: 'Pour le brunch', labels: {} },
          { id: 'gone', name: 'Vieux', labels: { fr: 'Vieux' }, deleted: true },
          { id: 'known', name: 'Pizza', labels: { fr: 'Pizza' } },
        ],
        builtinLabel: (t, lang) => (t.name === 'Pizza' && lang === 'en' ? 'Pizza' : null),
        tagLang: () => 'fr',
      }),
    );
    expect(s.items.map((i) => `${i.tagId}:${i.source}>${i.target}`)).toEqual(['auto-stale:fr>en', 'none:fr>en', 'only-fr:fr>en']);
    expect(s.items.find((i) => i.tagId === 'none')!.sourceLabel).toEqual({ lang: 'fr', text: 'Pour le brunch' });
    expect(s.done).toBe(2);
  });

  it('a translation as a label: one line, no quotes or final punctuation, the source capitalisation', () => {
    expect(asLabel('"Ice cream shops."\nThis is the translation', 'Glaciers')).toBe('Ice cream shops');
    expect(asLabel('ice cream', 'Glaces')).toBe('Ice cream');
    expect(asLabel('Ice cream', 'glaces')).toBe('ice cream');
    expect(asLabel('Ice cream', 'GLACES')).toBe('ICE CREAM');
    expect(asLabel('x'.repeat(150), 'a')).toHaveLength(100);
  });
});

describe('what a reader sees', () => {
  const synced = { [readKey(commentHash(EN), 'fr')]: readValue('Super cuisine et personnel très sympa.', 'en', NOW) };
  const get = (k: string) => synced[k as keyof typeof synced] ?? null;
  it("the original in my language; the author's version; else my synced translation; else the original", () => {
    expect(readerDisplay({ text: FR, lang: 'fr' }, 'fr', get)).toEqual({ kind: 'original', text: FR });
    expect(readerDisplay({ text: EN, lang: 'en', versions: { fr: 'Version de l’auteur' }, autoVersions: ['fr'] }, 'fr', get)).toEqual({ kind: 'author', text: 'Version de l’auteur', auto: true, from: 'en' });
    expect(readerDisplay({ text: EN, lang: 'en', versions: { fr: 'À la main' } }, 'fr-FR', get)).toEqual({ kind: 'author', text: 'À la main', auto: false, from: 'en' });
    expect(readerDisplay({ text: EN, lang: null }, 'fr', get)).toEqual({ kind: 'mine-auto', text: 'Super cuisine et personnel très sympa.', from: 'en' });
    expect(readerDisplay({ text: EN, lang: 'en' }, 'en', get)).toEqual({ kind: 'original', text: EN });
    expect(readerDisplay({ text: 'Cozy place with a nice view, cash only.', lang: null }, 'fr', get)).toEqual({ kind: 'original', text: 'Cozy place with a nice view, cash only.' });
    expect(syncedTranslation(() => 'not json', EN, 'fr')).toBeNull();
  });
});

describe("a friend's comment translated by me: sent to the author, attached by their app", () => {
  const original = 'Le toit est superbe au coucher du soleil, mais il faut venir tôt.';
  const incoming = (text: string, src = commentHash(original), auto = true, at = '2026-12-25') => ({ from: 'me', s: { place: 'osm:node/1', lang: 'en', src, text, at, ...(auto && { auto: true as const }) } });
  it('the author attaches it without being asked, beside the original, never over a version of theirs', async () => {
    const { autoAttachments, autoProposalEntry, pendingProposals, proposalsToWithdraw } = await import('./suggestions');
    const [k, v] = autoProposalEntry('lea', 'osm:node/1', 'en', original, 'The roof is superb at sunset.');
    expect(JSON.parse(v)).toMatchObject({ auto: true, src: commentHash(original) });
    const mine = (tr: Record<string, string> = {}) => () => ({ comment: original, commentTr: tr });
    expect(autoAttachments([incoming('The roof is superb at sunset.')], mine())).toEqual([{ place: 'osm:node/1', lang: 'en', text: 'The roof is superb at sunset.', src: commentHash(original) }]);
    // Not asked: no « To handle » entry.
    expect(pendingProposals([incoming('The roof is superb at sunset.')], mine())).toEqual([]);
    // The author has their own English version: nothing attached, and the sender withdraws it.
    expect(autoAttachments([incoming('x')], mine({ 'en-GB': 'Mine' }))).toEqual([]);
    expect(proposalsToWithdraw({ [k]: v }, () => ({ comment: original, commentTr: { 'en-GB': 'Mine' } }))).toEqual([k]);
    // The comment changed since: stale, never attached.
    expect(autoAttachments([incoming('x', 'otherhash1234567')], mine())).toEqual([]);
    // A proposal written by hand is still asked.
    expect(pendingProposals([incoming('Hand-made', commentHash(original), false)], mine())).toHaveLength(1);
  });
});
