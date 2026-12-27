/**
 * The text of the OpenStreetMap note of "Add to OpenStreetMap" (AddToOsm.tsx), in the usual style
 * of mapping apps' notes: « Lieu manquant : restaurant « Paulownia », à cet emplacement. Je l’ai vu
 * sur place. », the suggested tags (`amenity=restaurant`, `name=Paulownia`), the same sentence in
 * English when the app's language is another one, then `#TrianguLair` (osm package `noteText`).
 * Only the name and the kind (what I know first hand): no address, hours, comment or friend.
 * Pure, unit-tested.
 */
import { shownName, type PlaceRecord } from '@triangulair/data';
import { missingPlaceEnglish, noteTags, noteText } from '@triangulair/osm';

import { translate } from '../i18n/core';
import { en } from '../i18n/en';
import { categoryLabel, type Translator } from './card';
import { categoryOf } from './filters';

const EN: Translator = { t: (k, p) => translate('en', en, en, k, p), has: (k) => k in en, locale: 'en' };

export function osmNoteText(place: Pick<PlaceRecord, 'name' | 'category' | 'myName'>, tr: Translator): string {
  const name = shownName(place);
  const cat = categoryOf({ category: place.category, info: null });
  const kindIn = (x: Translator) => (cat && cat.id !== 'other' ? categoryLabel(cat.id, x).toLocaleLowerCase(x.locale) : null);
  const kind = kindIn(tr);
  const line = tr.t(kind ? 'addOsm.noteLine' : 'addOsm.noteLineNoKind', { name, kind: kind ?? '' });
  return noteText({ line, english: missingPlaceEnglish(name, kindIn(EN)), tags: noteTags(name, place.category) });
}
