// SPDX-License-Identifier: MPL-2.0
/**
 * Names in the Latin alphabet (latin.ts): script detection, the order of the names chosen,
 * transliteration samples, and search finding a Greek place by its Latin forms.
 */
import { describe, expect, it } from 'vitest';
import { isLatinName, latinForms, latinName, needsLatin, transliterate } from '../src/latin.ts';
import { osmPoint } from './helpers.ts';
import { openStore } from './stores.ts';

describe('script detection', () => {
  it('tells names in another script from Latin ones (accents, digits and punctuation aside)', () => {
    for (const latin of ['Kraków', 'Łódź', 'Phở 24', 'Café de l’Essai', 'Ørestad', 'Đà Nẵng', '24/7', '']) expect(needsLatin(latin)).toBe(false);
    for (const other of ['Μιρμιτζέλι', 'Москва', 'القاهرة', '東京', 'ירושלים', 'กรุงเทพ', 'Café Αθήνα', '서울']) expect(needsLatin(other)).toBe(true);
    expect(isLatinName('Kraków')).toBe(true);
    expect(isLatinName('123')).toBe(false);
    expect(isLatinName('Αθήνα')).toBe(false);
  });
});

describe('transliteration', () => {
  it('Greek (ELOT 743 / UN), with the case of the source', () => {
    expect(transliterate('Μιρμιτζέλι')).toBe('Mirmitzeli');
    expect(transliterate('Αθήνα')).toBe('Athina');
    expect(transliterate('Θεσσαλονίκη')).toBe('Thessaloniki');
    expect(transliterate('Ευαγγελίστρια')).toBe('Evangelistria');
    expect(transliterate('Μπαρ Ψαράς')).toBe('Bar Psaras');
    expect(transliterate('Ταβέρνα του Ψυρρή')).toBe('Taverna tou Psyrri');
    expect(transliterate('Ναύπλιο')).toBe('Nafplio');
    expect(transliterate('Καΐκι')).toBe('Kaiki');
    expect(transliterate('ΧΑΝΙΑ')).toBe('CHANIA');
  });

  it('Cyrillic (Russian, Ukrainian, Serbian)', () => {
    expect(transliterate('Москва')).toBe('Moskva');
    expect(transliterate('Щукинская')).toBe('Shchukinskaya');
    expect(transliterate('Київ')).toBe('Kyiv');
    expect(transliterate('Харків')).toBe('Kharkiv');
    expect(transliterate('Запоріжжя')).toBe('Zaporizhzhia');
    expect(transliterate('Шоколадница')).toBe('Shokoladnitsa');
    expect(transliterate('Београд')).toBe('Beograd');
    expect(transliterate('Љубљана')).toBe('Ljubljana');
    expect(transliterate('Кафе «Пушкин»')).toBe('Kafe «Pushkin»');
  });

  it('other scripts are not transliterated', () => {
    expect(transliterate('東京')).toBeNull();
    expect(transliterate('القاهرة')).toBeNull();
    expect(transliterate('Plain Latin')).toBe('Plain Latin');
  });
});

describe('the name shown', () => {
  const tags = { 'name:fr': 'Athènes', int_name: 'Athens (int)', 'name:en': 'Athens', 'name:latin': 'Athina' };

  it('prefers the app language, then int_name, name:en, name:latin, name:xx-Latn, then a transliteration', () => {
    expect(latinName('Αθήνα', tags, 'fr')).toEqual({ name: 'Athènes', original: 'Αθήνα' });
    expect(latinName('Αθήνα', tags, 'de')).toEqual({ name: 'Athens (int)', original: 'Αθήνα' });
    expect(latinName('Αθήνα', { 'name:en': 'Athens', 'name:latin': 'Athina' }, 'fr')).toEqual({ name: 'Athens', original: 'Αθήνα' });
    expect(latinName('Αθήνα', { 'name:latin': 'Athina' }, 'fr').name).toBe('Athina');
    expect(latinName('東京駅', { 'name:ja-Latn': 'Tōkyō-eki' }, 'fr')).toEqual({ name: 'Tōkyō-eki', original: '東京駅' });
    expect(latinName('Μιρμιτζέλι', null, 'fr')).toEqual({ name: 'Mirmitzeli', original: 'Μιρμιτζέλι' });
  });

  it('skips names that are not Latin either, and keeps a name with no Latin form', () => {
    expect(latinName('Москва', { 'name:fr': 'Москва', 'name:en': 'Moscow' }, 'fr').name).toBe('Moscow');
    expect(latinName('東京', {}, 'en')).toEqual({ name: '東京', original: null });
  });

  it('leaves Latin names and the setting off alone', () => {
    expect(latinName('Kraków', { 'name:fr': 'Cracovie' }, 'fr')).toEqual({ name: 'Kraków', original: null });
    expect(latinName('Αθήνα', tags, 'fr', false)).toEqual({ name: 'Αθήνα', original: null });
  });

  it('lists every Latin form for search', () => {
    expect(latinForms('Αθήνα', { ...tags, 'name:de': 'Athen', 'name:ru': 'Афины' })).toEqual(
      expect.arrayContaining(['Athens', 'Athina', 'Athènes', 'Athen']),
    );
    expect(latinForms('Αθήνα', { 'name:ru': 'Афины' })).not.toContain('Афины');
    expect(latinForms('Kraków', { 'name:fr': 'Cracovie' })).toEqual([]);
  });
});

describe('search', () => {
  it('finds a place named in Greek by its Latin forms, and still by its own name', () => {
    const s = openStore();
    s.putSave({ place: osmPoint(1, 'Μιρμιτζέλι', 37.97, 23.72) });
    expect(s.repo.search('mirmitz').map((h) => h.id)).toEqual(['osm:node/1']);
    expect(s.repo.search('Μιρμιτζέλι').map((h) => h.id)).toEqual(['osm:node/1']);
    // The stored name is untouched.
    expect(s.repo.getPlace('osm:node/1')!.name).toBe('Μιρμιτζέλι');
    s.repo.updatePlaceOsmData('osm:node/1', { osmTags: { amenity: 'restaurant', 'name:en': 'Little Ant' } });
    expect(s.repo.search('little ant').map((h) => h.id)).toEqual(['osm:node/1']);
  });
});
