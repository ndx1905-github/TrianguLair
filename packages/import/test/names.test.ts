// SPDX-License-Identifier: MPL-2.0
/** Name normalisation and similarity for matching (src/names.ts). Invented names only. */
import { describe, expect, it } from 'vitest';

import {
  bestNameSimilarity,
  categoryFit,
  distinctiveWords,
  localityWords,
  nameEvidence,
  NEARBY_SIMILARITY,
  categoryHints,
  headOf,
  looksUnnamed,
  matchText,
  nameForm,
  namesOf,
  namesSimilarity,
  sameStreetAndNumber,
  searchTextOf,
  wordSimilarity,
} from '../src/index.ts';

describe('matchText', () => {
  it('folds case, accents, Polish and Turkish letters, punctuation and &', () => {
    expect(matchText('L’Atelier & Co.')).toBe('l atelier and co');
    expect(matchText('Pierogarnia Złota Kaczka')).toBe('pierogarnia zlota kaczka');
    expect(matchText('Çiya Sofrası')).toBe('ciya sofrasi');
  });

  it('writes Greek and Cyrillic in Latin letters', () => {
    expect(matchText('Ταβέρνα Ο Θανάσης')).toBe('taverna o thanasis');
    expect(matchText('Μπουκιά')).toBe('boukia');
    expect(matchText('Кафе Пушкин')).toBe('kafe pushkin');
  });
});

describe('nameForm', () => {
  it('sets aside articles and category words, keeping what they hint at', () => {
    expect(nameForm('Restaurant Le Petit Zinc')).toEqual({ core: ['petit', 'zinc'], genericOnly: false, hints: ['food'] });
    expect(nameForm('Chez Gaston')).toMatchObject({ core: ['gaston'] });
    expect(nameForm('Le Bar')).toMatchObject({ core: ['bar'], genericOnly: true, hints: ['drink'] });
  });
});

describe('wordSimilarity', () => {
  it('tolerates a typo in a long word, not in a short one', () => {
    expect(wordSimilarity('monbelsol', 'monbelsol')).toBe(1);
    expect(wordSimilarity('monbelsol', 'monbelsal')).toBeGreaterThan(0.85);
    expect(wordSimilarity('monbelsol', 'mobnelsol')).toBeGreaterThan(0.85);
    expect(wordSimilarity('bar', 'bay')).toBe(0);
    expect(wordSimilarity('kawiarni', 'kawiarnia')).toBeGreaterThan(0.9);
  });
});

describe('namesSimilarity', () => {
  it.each([
    ['Restaurant Volubel', 'Volubel'],
    ['Chez Volubel', 'Volubel'],
    ['Volubel', 'Le Volubel'],
    ['VOLUBEL TISARO', 'Tisaro Volubel'],
    ['Volubel-Tisaro', 'Volubel Tisaro'],
    ['Volubeltisaro', 'Volubel Tisaro'],
    ['Pierogarnia Zlota Kaczka', 'Pierogarnia Złota Kaczka'],
    ['Taverna O Thanasis', 'Ταβέρνα Ο Θανάσης'],
    ['Ciya Sofrasi', 'Çiya Sofrası'],
    ['Volubel et Tisaro', 'Volubel & Tisaro'],
  ])('%s ≈ %s (same place)', (a, b) => {
    expect(namesSimilarity(a, b)).toBeGreaterThanOrEqual(0.95);
  });

  it('one name holding the other, with an appended description or city: strong', () => {
    expect(namesSimilarity('Volubel Montpellier', 'Volubel')).toBeGreaterThanOrEqual(0.85);
    expect(bestNameSimilarity('Volubel - Restaurant Méditerranéen Montpellier', { name: 'Volubel' })).toBeGreaterThanOrEqual(0.9);
  });

  it('different places sharing a word or a category word: weak', () => {
    expect(namesSimilarity('Café Volubel Tisaro', 'Café Volubel Rimano')).toBeLessThan(0.6);
    expect(namesSimilarity('Restaurant Volubel', 'Restaurant Tisaro')).toBeLessThan(0.3);
    expect(namesSimilarity('Bar', 'Bar Tisaro')).toBe(0);
    expect(namesSimilarity('Le Bar', 'Le Bar')).toBe(0.9);
  });

  it('a short word inside a long name says little', () => {
    expect(namesSimilarity('Roma', 'Pizzeria Roma Nova Bella Tisaro')).toBeLessThan(0.8);
  });

  it('is symmetric', () => {
    expect(namesSimilarity('Chez Volubel Montpellier', 'Volubel')).toBe(namesSimilarity('Volubel', 'Chez Volubel Montpellier'));
  });
});

describe('every name of the OSM object', () => {
  const c = {
    name: 'Muzeum Tisarowe',
    tags: { name: 'Muzeum Tisarowe', 'name:fr': 'Musée Tisaro', 'name:en': 'Tisaro Museum', alt_name: 'Tisarówka;Dom Tisaro', old_name: 'Volubelówka', brand: 'Rimano' },
  };

  it('lists the name variants (alt names split), the old name and the brand weigh a little less', () => {
    const names = namesOf(c);
    expect(names.map((n) => n.name)).toEqual(expect.arrayContaining(['Muzeum Tisarowe', 'Musée Tisaro', 'Tisaro Museum', 'Tisarówka', 'Dom Tisaro', 'Volubelówka', 'Rimano']));
    expect(names.find((n) => n.name === 'Volubelówka')!.weight).toBeLessThan(1);
  });

  it('my name matches any of them', () => {
    expect(bestNameSimilarity('Musée Tisaro', c)).toBe(1);
    expect(bestNameSimilarity('Tisaro Museum', c)).toBe(1);
    expect(bestNameSimilarity('Tisarowka', c)).toBe(1);
    expect(bestNameSimilarity('Volubelowka', c)).toBeGreaterThan(0.9);
    expect(bestNameSimilarity('Rimano', c)).toBeGreaterThan(0.9);
    expect(bestNameSimilarity('Galeria Nova', c)).toBeLessThan(0.45);
  });
});

describe('pins without a name, descriptions, categories, addresses', () => {
  it('recognises names that are no name', () => {
    for (const n of ['', 'Dropped pin', 'Pin', 'Lieu sans nom', 'Untitled', 'Point 12', '43.61, 3.87']) expect(looksUnnamed(n)).toBe(true);
    for (const n of ['Pinocchio', 'Le Point Rouge', 'Volubel']) expect(looksUnnamed(n)).toBe(false);
    expect(bestNameSimilarity('Dropped pin', { name: 'Dropped Pin Bar' })).toBe(0);
  });

  it('cuts an appended description; the search text is the head of the name', () => {
    expect(headOf('Volubel - Restaurant Méditerranéen Montpellier')).toBe('Volubel');
    expect(headOf('Volubel (Lyon)')).toBe('Volubel');
    expect(headOf('Volubel | Bar à vins')).toBe('Volubel');
    expect(headOf('Restaurant - Bar')).toBe('Restaurant - Bar');
    expect(searchTextOf({ key: 'a', name: 'Volubel - Restaurant Montpellier', tags: [], ids: {} })).toBe('Volubel');
    expect(searchTextOf({ key: 'a', name: 'Dropped pin', tags: [], ids: {} })).toBeNull();
    expect(searchTextOf({ key: 'a', name: 'Restaurant', tags: [], ids: {} })).toBeNull();
  });

  it('category words hint at the kind of place: a tie-breaker', () => {
    expect(categoryHints('Bar Volubel')).toEqual(['drink']);
    expect(categoryFit(categoryHints('Bar Volubel'), 'amenity=pub')).toBe(1);
    expect(categoryFit(categoryHints('Boulangerie Volubel'), 'amenity=bar')).toBe(-1);
    expect(categoryFit(categoryHints('Volubel'), 'amenity=bar')).toBe(0);
    expect(categoryFit(categoryHints('Volubel', 'tourism=hotel'), 'tourism=hostel')).toBe(1);
  });

  it('the same house number and street', () => {
    const tags = { 'addr:housenumber': '12', 'addr:street': 'Rue de la Paix' };
    expect(sameStreetAndNumber('12 rue de la Paix, 34000 Montpellier', tags)).toBe(true);
    expect(sameStreetAndNumber('14 rue de la Paix, 34000 Montpellier', tags)).toBe(false);
    expect(sameStreetAndNumber(undefined, tags)).toBe(false);
  });
});

describe('nameEvidence: place names of the area and generic words are no evidence', () => {
  const stop = new Set(localityWords('1100-001 Lisbon'));

  it('a city name or a generic word alone in common: at most a place nearby', () => {
    expect([...stop]).toEqual(['lisbon']);
    expect(nameEvidence('Red Heron Lisbon', { name: 'Lisbon Burger' }, stop)).toEqual({ similarity: expect.any(Number), shared: [], coverage: 0 });
    expect(nameEvidence('Red Heron Lisbon', { name: 'Lisbon Burger' }, stop).similarity).toBeLessThanOrEqual(NEARBY_SIMILARITY);
    expect(nameEvidence('Red Heron Pizza', { name: 'Pizza Bistro' }).shared).toEqual([]);
  });

  it('the distinctive words in common, the city set aside on both sides', () => {
    expect(nameEvidence('Red Heron Lisbon', { name: 'Red Heron' }, stop)).toMatchObject({ similarity: 1, shared: ['red', 'heron'], coverage: 1 });
    expect(nameEvidence('Red Lisbon Heron', { name: 'Lisbon Red Heron' }, stop)).toMatchObject({ similarity: 1, shared: ['red', 'heron'] });
    // Across word boundaries.
    expect(nameEvidence('Redheron', { name: 'Red Heron' }).shared).toEqual(['redheron']);
    expect(distinctiveWords('Le Kebab de Lisbon', stop)).toEqual([]);
  });

  it('a name of the city and generic words only: the very same words, nothing else', () => {
    expect(nameEvidence('Burger Lisbon', { name: 'Lisbon Burger' }, stop).similarity).toBe(1);
    expect(nameEvidence('Kebab Lisbon', { name: 'Lisbon Bistro' }, stop).shared).toEqual([]);
  });
});

describe('names in another script', () => {
  it('their Latin forms count too (data/latin.ts: int_name, name:xx-Latn, the transliteration)', () => {
    expect(namesOf({ name: 'Μιρμιτζέλι' }).map((n) => n.name)).toContain('Mirmitzeli');
    expect(bestNameSimilarity('Velto Kirani', { name: 'Βέλτο', tags: { 'name:el-Latn': 'Velto Kirani' } })).toBe(1);
  });
});
