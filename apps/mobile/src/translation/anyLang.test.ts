/**
 * Every comment and tag name in French and in English (stock.ts `langOf`, `buildStock`; detect.ts
 * `classifyLanguage`): another language stays as the original and gets both versions, detected on
 * the device or by the translation source; what a reader sees; the quota; the re-scan.
 */
import { describe, expect, it } from 'vitest';

import { BackgroundTranslator, type Timers } from './background';
import { classifyLanguage } from './detect';
import { commentHash } from './hash';
import { fromLanguage } from './languages';
import { parseDetectAnswer } from './ollama';
import { buildStock, langOf, quotaReached, readKey, readValue, readerDisplay, targetsOf, type StockInput, type StockItem } from './stock';

const NOW = Date.UTC(2026, 11, 26, 12);
const base = (over: Partial<StockInput> = {}): StockInput => ({ reader: 'fr', synced: {}, device: 'A', now: NOW, ...over });
const ES = 'La comida estaba muy rica y el servicio fue excelente, pero hay que reservar.';
const NL = 'Het eten was heel lekker en de bediening erg vriendelijk.';
const DE = 'Das Essen war sehr gut und die Bedienung ist immer freundlich.';
const IT = 'Il cibo è molto buono e il servizio ottimo, prezzi giusti.';
const EN = 'Great food and really friendly staff, we will come back.';
const FR = 'Très bon accueil, les pâtes sont excellentes et pas chères.';

describe('classifyLanguage: French, English, another language, or unknown', () => {
  it('French and English as before', () => {
    expect(classifyLanguage(FR)).toEqual({ kind: 'fr', lang: 'fr' });
    expect(classifyLanguage(EN)).toEqual({ kind: 'en', lang: 'en' });
  });
  it('the main European languages by their common words', () => {
    expect(classifyLanguage(ES)).toEqual({ kind: 'other', lang: 'es' });
    expect(classifyLanguage(NL)).toEqual({ kind: 'other', lang: 'nl' });
    expect(classifyLanguage(DE)).toEqual({ kind: 'other', lang: 'de' });
    expect(classifyLanguage(IT)).toEqual({ kind: 'other', lang: 'it' });
    expect(classifyLanguage('Muy buena comida y el servicio es excelente')).toMatchObject({ kind: 'other', lang: 'es' });
  });
  it('non-Latin scripts', () => {
    expect(classifyLanguage('美味しいラーメン屋さんです')).toEqual({ kind: 'other', lang: 'ja' });
    expect(classifyLanguage('这家餐厅很好吃')).toEqual({ kind: 'other', lang: 'zh' });
    expect(classifyLanguage('정말 맛있는 식당')).toEqual({ kind: 'other', lang: 'ko' });
    expect(classifyLanguage('Очень вкусно, вернёмся ещё')).toEqual({ kind: 'other', lang: 'ru' });
    expect(classifyLanguage('Дуже смачно, і ціни добрі')).toEqual({ kind: 'other', lang: 'uk' });
    // Cyrillic without a letter that tells: the translation source detects it.
    expect(classifyLanguage('Много добро место')).toEqual({ kind: 'other', lang: null });
    expect(classifyLanguage('مطعم رائع جدا')).toEqual({ kind: 'other', lang: 'ar' });
    expect(classifyLanguage('Πολύ ωραίο μέρος')).toEqual({ kind: 'other', lang: 'el' });
  });
  it('too short or ambiguous: unknown', () => {
    for (const s of ['Top', 'Pizza margherita', 'OK', '👍', '', 'Очень', '美', 'Very good. Très bon accueil et pas cher du tout.', 'Gracias']) expect(classifyLanguage(s).kind, s).toBe('unknown');
  });
});

describe('both versions for another language', () => {
  it('langOf and targetsOf: the author’s tag wins; another language needs French and English', () => {
    expect(langOf(ES, null)).toEqual({ source: 'es', other: true, detected: true });
    expect(langOf(FR, 'es')).toEqual({ source: 'es', other: true, detected: false });
    expect(langOf(EN, 'en-GB')).toEqual({ source: 'en', other: false, detected: false });
    expect(langOf('Top', null)).toBeNull();
    expect(targetsOf({ source: 'es', other: true })).toEqual(['fr', 'en']);
    expect(targetsOf({ source: 'fr', other: false })).toEqual(['en']);
    expect(targetsOf({ source: 'en', other: false })).toEqual(['fr']);
  });

  it('mine: a Dutch comment gets French and English; a Cyrillic one without a code is left to the source to detect', () => {
    const s = buildStock(
      base({
        mine: [
          { placeId: 'nl', comment: NL, updatedAt: 2 },
          { placeId: 'cy', comment: 'Много добро место', updatedAt: 1 },
          { placeId: 'fr', comment: FR, updatedAt: 0 },
        ],
      }),
    );
    const by = (p: string) => s.items.filter((i) => i.placeId === p).map((i) => [i.target, i.source, !!i.other, !!i.detected]);
    expect(by('nl')).toEqual([['fr', 'nl', true, true], ['en', 'nl', true, true]]);
    expect(by('cy')).toEqual([['fr', null, true, true], ['en', null, true, true]]);
    expect(by('fr')).toEqual([['en', 'fr', false, true]]);
  });

  it("others': a Spanish comment into both (my language first), an English one into mine only; done once both are synced", () => {
    const others = [
      { placeId: 'p-es', author: 'tom', comment: ES, updatedAt: 1 },
      { placeId: 'p-en', author: 'lea', comment: EN, updatedAt: 1 },
    ];
    const s = buildStock(base({ reader: 'fr', others }));
    // My language first for each comment.
    expect(s.items.map((i) => `${i.placeId}:${i.target}`).sort()).toEqual(['p-en:fr', 'p-es:en', 'p-es:fr']);
    expect(s.items.at(-1)!.target).toBe('en');
    const en = buildStock(base({ reader: 'en', others }));
    // An English reader: the Spanish one into English first; the English one is in my language.
    expect(en.items.map((i) => `${i.placeId}:${i.target}`)).toEqual(['p-es:en', 'p-es:fr']);
    const synced = { [readKey(commentHash(ES), 'fr')]: readValue('FR', 'es', NOW), [readKey(commentHash(ES), 'en')]: readValue('EN', 'es', NOW) };
    const after = buildStock(base({ reader: 'en', others, synced }));
    expect(after.items).toEqual([]);
    expect(after.done).toBe(2);
    // An author's own version in one of them: only the other one.
    const half = buildStock(base({ reader: 'fr', others: [{ ...others[0]!, commentTr: { en: 'Their English' } }] }));
    expect(half.items.map((i) => i.target)).toEqual(['fr']);
  });

  it('re-scan: comments skipped before as another language are queued now, from the comments themselves', () => {
    // What an earlier version left: translations of French and English comments only, nothing for these.
    const synced = { [readKey(commentHash(EN), 'fr')]: readValue('Très bonne cuisine.', 'en', NOW) };
    const s = buildStock(
      base({
        synced,
        others: [
          { placeId: 'a', author: 'lea', comment: EN, updatedAt: 1 },
          { placeId: 'b', author: 'lea', comment: DE, updatedAt: 1 },
          { placeId: 'c', author: 'lea', comment: IT, updatedAt: 1 },
        ],
      }),
    );
    expect(s.items.map((i) => `${i.placeId}:${i.target}`).sort()).toEqual(['b:en', 'b:fr', 'c:en', 'c:fr']);
    expect(s.done).toBe(1);
    expect(s.total).toBe(5);
  });

  it('tags: a name not surely French or English is translated into both, as labels; a short French one too', () => {
    const s = buildStock(
      base({
        tags: [
          { id: 'es', name: 'Tapas y vinos' },
          { id: 'short', name: 'Brunch' },
          { id: 'fr', name: 'Bars à vin', labels: { fr: 'Bars à vin' } },
          { id: 'done', name: 'Tapas y vinos', labels: { fr: 'Tapas et vins', en: 'Tapas and wines' }, auto: { fr: commentHash('Tapas y vinos'), en: commentHash('Tapas y vinos') } },
          { id: 'renamed', name: 'Cervezas', labels: { fr: 'Tapas et vins', en: 'Tapas and wines' }, auto: { fr: commentHash('Tapas y vinos'), en: commentHash('Tapas y vinos') } },
        ],
      }),
    );
    expect(s.items.map((i) => i.key).sort()).toEqual(['tag-es|en', 'tag-es|fr', 'tag-fr|en', 'tag-renamed|en', 'tag-renamed|fr', 'tag-short|en', 'tag-short|fr']);
    expect(s.items.find((i) => i.key === 'tag-short|fr')!.source).toBeNull();
    expect(s.done).toBe(1);
  });
});

describe('what a reader sees, with the language it was translated from', () => {
  const synced: Record<string, string> = {
    [readKey(commentHash(ES), 'fr')]: readValue('La cuisine était très bonne.', 'es', NOW),
    [readKey(commentHash(ES), 'en')]: readValue('The food was very good.', 'es', NOW),
    [readKey(commentHash('Много добро место'), 'fr')]: readValue('Très bon endroit', 'bg', NOW),
  };
  const get = (k: string) => synced[k] ?? null;
  it('a French reader: French for a Spanish comment, « de l’espagnol »; an English reader: English for it, the original for an English one', () => {
    expect(readerDisplay({ text: ES, lang: null }, 'fr', get)).toEqual({ kind: 'mine-auto', text: 'La cuisine était très bonne.', from: 'es' });
    expect(readerDisplay({ text: ES, lang: null }, 'en', get)).toEqual({ kind: 'mine-auto', text: 'The food was very good.', from: 'es' });
    expect(readerDisplay({ text: EN, lang: 'en' }, 'en', get)).toEqual({ kind: 'original', text: EN });
    // The author's device made both: shown as theirs, from Spanish.
    expect(readerDisplay({ text: ES, lang: 'es', versions: { fr: 'FR', en: 'EN' }, autoVersions: ['fr', 'en'] }, 'fr', get)).toEqual({ kind: 'author', text: 'FR', auto: true, from: 'es' });
    // The source detected it: its code comes from my synced entry.
    expect(readerDisplay({ text: 'Много добро место', lang: null }, 'fr', get)).toEqual({ kind: 'mine-auto', text: 'Très bon endroit', from: 'bg' });
    expect(fromLanguage('es', 'fr')).toBe('de l’espagnol');
    expect(fromLanguage('en', 'fr')).toBe('de l’anglais');
    expect(fromLanguage('nl', 'fr')).toBe('du néerlandais');
    expect(fromLanguage('de', 'fr')).toBe('de l’allemand');
    expect(fromLanguage('hu', 'fr')).toBe('du hongrois');
    expect(fromLanguage('es', 'en')).toBe('Spanish');
  });

  it('the source’s detection: strict JSON with the code, else the answer as it is', () => {
    expect(parseDetectAnswer('{"lang": "es", "text": "Very good"}')).toEqual({ lang: 'es', text: 'Very good' });
    expect(parseDetectAnswer('<think>x</think>{"lang":"Spanish","text":"Very good"}')).toEqual({ lang: null, text: 'Very good' });
    expect(parseDetectAnswer('Very good')).toEqual({ lang: null, text: 'Very good' });
  });
});

describe('quota: two translations for a comment in another language', () => {
  it('each version is one unit of the quota; the queue stops at 80 % between the two', async () => {
    const q: { fn: () => void; ms: number }[] = [];
    const timers: Timers = { setTimeout: (fn, ms) => (q.push({ fn, ms }), q.length), clearTimeout: () => undefined };
    const run = async () => {
      const n = q.shift();
      n?.fn();
      for (let i = 0; i < 6; i++) await Promise.resolve();
    };
    let todo: StockItem[] = buildStock(base({ others: [{ placeId: 'p', author: 'tom', comment: ES, updatedAt: 1 }] })).items;
    expect(todo).toHaveLength(2);
    let used = 798;
    const w = new BackgroundTranslator<StockItem>({
      pending: () => todo,
      blocked: () => (quotaReached({ daily: 1000, usedToday: used }) ? { reason: 'quota', until: NOW + 1 } : null),
      translate: async (i) => (used++, `${i.target}: ${i.text}`),
      save: (i) => (todo = todo.filter((x) => x !== i)),
      timers,
      now: () => NOW,
      pauseMs: 10,
    });
    w.start();
    await run();
    await run();
    await run();
    expect(used).toBe(800);
    expect(todo).toEqual([]);
    const more: StockItem[] = buildStock(base({ others: [{ placeId: 'q', author: 'tom', comment: NL, updatedAt: 1 }] })).items;
    todo = more;
    w.nudge();
    await run();
    await run();
    expect(todo).toHaveLength(2);
    expect(w.state).toMatchObject({ kind: 'paused', reason: 'quota' });
  });
});
