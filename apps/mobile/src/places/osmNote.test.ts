import { describe, expect, it } from 'vitest';
import type { PlaceRecord } from '@triangulair/data';

import { translate, type Params } from '../i18n/core';
import { en } from '../i18n/en';
import { fr } from '../i18n/fr';
import type { Translator } from './card';
import { osmNoteText } from './osmNote';

const tr = (locale: 'en' | 'fr'): Translator => {
  const dict = locale === 'fr' ? fr : en;
  return { t: (k: string, p?: Params) => translate(locale, dict, en, k, p), has: (k) => k in dict, locale };
};
const paulownia = { name: 'Paulownia', category: 'amenity=restaurant' } as PlaceRecord;

describe('the OpenStreetMap note of "Add to OpenStreetMap"', () => {
  it('French: the sentence, the tags, the English sentence, the hashtag', () => {
    expect(osmNoteText(paulownia, tr('fr'))).toBe(
      'Lieu manquant : restaurant « Paulownia », à cet emplacement. Je l’ai vu sur place.\namenity=restaurant\nname=Paulownia\nMissing place: restaurant "Paulownia" at this location, seen on site.\n#TrianguLair',
    );
  });
  it('English: the sentence once; my name for it; no kind when unknown', () => {
    expect(osmNoteText(paulownia, tr('en'))).toBe('Missing place: restaurant "Paulownia" at this location, seen on site.\namenity=restaurant\nname=Paulownia\n#TrianguLair');
    expect(osmNoteText({ name: 'X', myName: 'Chez Lili', category: null } as PlaceRecord, tr('fr'))).toBe(
      'Lieu manquant : « Chez Lili », à cet emplacement. Je l’ai vu sur place.\nname=Chez Lili\nMissing place: "Chez Lili" at this location, seen on site.\n#TrianguLair',
    );
    // Nothing else: no comment, no friend, no TrianguLair sentence.
    expect(osmNoteText(paulownia, tr('fr'))).not.toMatch(/noté avec/);
  });
});
