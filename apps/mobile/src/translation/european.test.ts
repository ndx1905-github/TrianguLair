/**
 * The European languages of the device's detector (european.ts, detect.ts `classifyLanguage`), the
 * comments it cannot place sent to the translation source to detect (`sourceShouldDetect`, stock.ts
 * `langOf`), what happens without a source that can detect, and the language names of the label.
 */
import { describe, expect, it } from 'vitest';

import { ItemError } from './background';
import { classifyLanguage, sourceShouldDetect } from './detect';
import { cyrillicLang } from './european';
import { itemErrorOf, sourceFailure, unknownLanguageRoute } from './failures';
import { commentHash } from './hash';
import { fromLanguage, languageName } from './languages';
import { OllamaError, ollamaTranslate, parseDetectAnswer } from './ollama';
import { buildStock, knownSource, langOf, newReadable, readKey, readValue, readerDisplay } from './stock';

/** A short review in each language (Latin script). */
const LATIN: Record<string, string> = {
  eu: 'Leku oso polita da eta janaria oso ona, baina zerbitzua motela.',
  ca: 'El menjar és molt bo i el servei amable, però cal reservar.',
  gl: 'A comida é moi boa e o servizo tamén, pero hai que reservar.',
  br: "Boued mat-tre ha priz reizh, ar plac'h a zo brav kenañ.",
  oc: 'Es un restaurant plan bon, la cosina es fòrt bona e pas cara.',
  co: 'U locu hè bellu è a robba hè bona, ma ùn ci hè micca parcheghju.',
  pl: 'Jedzenie było bardzo dobre, obsługa miła, polecam to miejsce.',
  cs: 'Jídlo bylo velmi dobré a obsluha příjemná, doporučuji.',
  sk: 'Jedlo bolo veľmi dobré a obsluha príjemná, odporúčam.',
  sl: 'Hrana je bila zelo dobra in osebje prijazno, priporočam.',
  hr: 'Hrana je bila vrlo dobra, tko voli kruh neka dođe. Preporučujem.',
  sr: 'Hrana je bila veoma dobra, a osoblje ljubazno. Preporučujem ovo mesto.',
  hu: 'Az étel nagyon finom volt, és a kiszolgálás kedves. Ajánlom!',
  ro: 'Mâncarea a fost foarte bună și personalul amabil, recomand.',
  et: 'Toit oli väga hea ja teenindus sõbralik, soovitan.',
  fi: 'Ruoka oli todella hyvää ja palvelu ystävällistä, suosittelen.',
  lv: 'Ēdiens bija ļoti garšīgs un apkalpošana laipna, iesaku.',
  lt: 'Maistas buvo labai skanus, o aptarnavimas malonus, rekomenduoju.',
  mt: 'Il-ikel kien tajjeb ħafna u s-servizz eċċellenti.',
  ga: 'Bhí an bia go han-mhaith agus bhí an fhoireann cairdiúil.',
  cy: 'Roedd y bwyd yn dda iawn ac mae’r staff yn gyfeillgar.',
  da: 'Maden var rigtig god, og personalet var meget venligt.',
  no: 'Maten var veldig god, og personalet var hyggelig.',
  sv: 'Maten var mycket god och personalen är trevlig.',
  is: 'Maturinn var mjög góður og starfsfólkið var vingjarnlegt.',
  lb: 'D’Iessen war ganz gutt an de Service ass flott.',
  sq: 'Ushqimi ishte shumë i mirë dhe stafi ishte i sjellshëm.',
  tr: 'Yemekler çok güzel ve personel çok ilgili, tavsiye ederim.',
  es: 'La comida estaba muy rica y el servicio fue excelente.',
  pt: 'A comida é muito boa e o atendimento também.',
  it: 'Il cibo è molto buono e il servizio ottimo.',
  de: 'Das Essen war sehr gut und die Bedienung freundlich.',
  nl: 'Het eten was heel lekker en de bediening erg vriendelijk.',
};
const OTHER_SCRIPTS: Record<string, string> = {
  el: 'Το φαγητό ήταν πολύ νόστιμο.',
  bg: 'Храната е много вкусна, а къщата е хубава.',
  mk: 'Храната е многу вкусна, ќе дојдеме пак.',
  sr: 'Храна је веома добра, ђаци воле ово место.',
  be: 'Ежа вельмі смачная, абслугоўванне добрае.',
  uk: 'Їжа дуже смачна, і ціни добрі.',
  ru: 'Очень вкусно, вернёмся ещё.',
};
/** The real case: Basque with Spanish words. */
const MIXED_EU = 'Ostatu sinplea : pizza, plato combinado, entsaladak…';

describe('the device detector: European languages', () => {
  for (const [lang, text] of Object.entries(LATIN)) {
    it(`${lang}: ${text}`, () => expect(classifyLanguage(text)).toEqual({ kind: 'other', lang }));
  }
  for (const [lang, text] of Object.entries(OTHER_SCRIPTS)) {
    it(`${lang} (script): ${text}`, () => expect(classifyLanguage(text)).toEqual({ kind: 'other', lang }));
  }
  it('French and English stay themselves', () => {
    expect(classifyLanguage('Très bon accueil, les pâtes sont excellentes et pas chères.').kind).toBe('fr');
    expect(classifyLanguage('Great food and really friendly staff, we will come back.').kind).toBe('en');
  });
  it('Cyrillic letters', () => {
    expect(cyrillicLang('Много добро место')).toBeNull();
    // Russian "ъ" before я/е/ё/ю only; Bulgarian before consonants.
    expect(cyrillicLang('объявление')).toBeNull();
    expect(cyrillicLang('къща')).toBe('bg');
  });
  it('conservative: Bosnian next to Croatian and Serbian, too close to tell, goes to the source', () => {
    const bs = 'Hrana je bila jako dobra, ali je mjesto bilo puno. Šta reći, preporučujem.';
    expect(classifyLanguage(bs).kind).toBe('unknown');
    expect(sourceShouldDetect(bs)).toBe(true);
  });
});

describe('unknown to the device: the translation source detects it', () => {
  it('the mixed Basque sample is not placed here, and is sent to the source', () => {
    expect(classifyLanguage(MIXED_EU).kind).toBe('unknown');
    expect(sourceShouldDetect(MIXED_EU)).toBe(true);
    expect(langOf(MIXED_EU, null)).toEqual({ source: null, other: true, detected: true });
  });
  it('too short (fewer than 3 words): skipped as before', () => {
    for (const s of ['Top', 'Pizza margherita', 'OK !', '👍']) {
      expect(sourceShouldDetect(s), s).toBe(false);
      expect(langOf(s, null), s).toBeNull();
    }
  });
  it("a friend's mixed comment gets both versions, source null (detected by the source), on screen first", () => {
    const s = buildStock({
      reader: 'fr',
      synced: {},
      device: 'A',
      now: 1,
      visible: new Set(['eu']),
      others: [
        { placeId: 'es', author: 'f', comment: LATIN.es!, updatedAt: 9 },
        { placeId: 'eu', author: 'f', comment: MIXED_EU, updatedAt: 1 },
      ],
    });
    expect(s.items.slice(0, 2).map((i) => [i.placeId, i.target, i.source, !!i.other])).toEqual([
      ['eu', 'fr', null, true],
      ['eu', 'en', null, true],
    ]);
  });
  it('the second version reuses the language found for the first', () => {
    const item = { source: null, hash: commentHash(MIXED_EU), text: MIXED_EU, target: 'en' as const, kind: 'other' as const };
    expect(knownSource(item, () => null)).toBeNull();
    expect(knownSource(item, () => null, new Map([[item.hash, 'eu']]))).toBe('eu');
    const synced = { [readKey(item.hash, 'fr')]: readValue('Hébergement simple…', 'eu', 1) };
    expect(knownSource(item, (k) => synced[k])).toBe('eu');
  });
  it('the reader sees « du basque »; a text the source found in the reader’s language stays the original', () => {
    const synced = { [readKey(commentHash(MIXED_EU), 'fr')]: readValue('Hébergement simple : pizza, plat combiné, salades…', 'eu', 1) };
    expect(readerDisplay({ text: MIXED_EU, lang: null }, 'fr', (k) => synced[k])).toEqual({ kind: 'mine-auto', text: 'Hébergement simple : pizza, plat combiné, salades…', from: 'eu' });
    const fr = 'Very good. Très bon accueil et pas cher du tout.';
    const same = { [readKey(commentHash(fr), 'fr')]: readValue(fr, 'fr', 1) };
    expect(readerDisplay({ text: fr, lang: null }, 'fr', (k) => same[k])).toEqual({ kind: 'original', text: fr });
  });
  it('the route: detect with my server or Ollama; wait without a working source; the browser’s translator cannot (« langue inconnue »)', () => {
    expect(unknownLanguageRoute('my-server', true)).toBe('detect');
    expect(unknownLanguageRoute('ollama', true)).toBe('detect');
    expect(unknownLanguageRoute(null, false)).toBe('wait');
    expect(unknownLanguageRoute('my-server', false)).toBe('wait');
    const e = unknownLanguageRoute('on-device', true);
    expect(e).toBeInstanceOf(ItemError);
    expect(e).toMatchObject({ reason: 'unknownLang', final: true });
  });
  it('the source says it cannot tell: given up at once, « langue inconnue », and not the source’s failure', async () => {
    expect(parseDetectAnswer('{"lang": "und", "text": ""}')).toEqual({ lang: 'und', text: '' });
    const fetch = async () => new Response(JSON.stringify({ response: '{"lang": "und", "text": ""}', done: true }) + '\n', { status: 200 });
    const err = await ollamaTranslate({ url: 'http://127.0.0.1:11434', model: 'llama3.2:3b' }, MIXED_EU, '', 'fr', { fetch }).catch((x: unknown) => x);
    expect(err).toBeInstanceOf(OllamaError);
    expect(sourceFailure(err)).toBe(false);
    expect(itemErrorOf(err, '')).toMatchObject({ reason: 'unknownLang', final: true });
  });
  it('comments that just became readable are fresh (the queue looks at once)', () => {
    const a = newReadable(null, [{ key: 'x|fr', kind: 'other' }]);
    expect(newReadable(a.keys, [{ key: 'x|fr', kind: 'other' }, { key: 't|fr', kind: 'tag' }]).fresh).toBe(false);
    expect(newReadable(a.keys, [{ key: 'y|fr', kind: 'other' }, { key: 'x|fr', kind: 'other' }]).fresh).toBe(true);
  });
});

describe('language names for « Traduit automatiquement de… »', () => {
  it('French, with the right elision', () => {
    const fr = (l: string) => fromLanguage(l, 'fr');
    expect(['eu', 'ca', 'gl', 'br', 'oc', 'co', 'en', 'es', 'nl', 'is', 'hu', 'it', 'uk', 'sq', 'ga', 'et', 'de'].map(fr)).toEqual([
      'du basque', 'du catalan', 'du galicien', 'du breton', 'de l’occitan', 'du corse', 'de l’anglais', 'de l’espagnol', 'du néerlandais', 'de l’islandais', 'du hongrois', 'de l’italien', 'de l’ukrainien', 'de l’albanais', 'de l’irlandais', 'de l’estonien', 'de l’allemand',
    ]);
  });
  it('English', () => {
    expect(['eu', 'ca', 'gl', 'br', 'oc', 'co', 'lb', 'mt'].map((l) => languageName(l, 'en'))).toEqual(['Basque', 'Catalan', 'Galician', 'Breton', 'Occitan', 'Corsican', 'Luxembourgish', 'Maltese']);
  });
});
