/**
 * The card's "⋯ More" (manage mode) for a place of mine not linked to OpenStreetMap: "Add to
 * OpenStreetMap" (AddToOsm.tsx) and "Personal place (not a public place)": my save's `personal` (with
 * `osmAbsentAt`, synced to all my devices; personal.ts), which keeps it out of the OpenStreetMap
 * linking, the re-checks, the Google Maps link and any existence line ("I saw it open", checks,
 * "To check on site"). Undone by "It is a public place".
 */
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { isPersonalPlace, type PlaceRecord } from '@triangulair/data';

import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { markPersonal } from '../osmLink/match';
import { keep, reconsider } from '../osmLink/review';
import { updateReview } from '../osmLink/useReview';
import { AddToOsm } from './AddToOsm';
import { Button } from './ui';

export function PlaceMore({ place }: { place: PlaceRecord }) {
  const c = useUiColors();
  const { t } = useI18n();
  const { mutate } = useData();
  const [open, setOpen] = useState(false);
  if (place.osmType || place.kind === 'zone') return null;
  const personal = isPersonalPlace(place);
  return (
    <View style={{ gap: 8, marginTop: 16 }} testID="card-more">
      <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" aria-expanded={open} hitSlop={8} testID="card-more-toggle">
        <Text style={{ color: c.accent, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
          {`⋯ ${t('card.more')}`}
        </Text>
      </Pressable>
      {open && (
        <View style={{ gap: 8 }}>
          {personal ? (
            <>
              <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} testID="card-personal-on">
                {t('card.personalOn')}
              </Text>
              <View style={{ alignSelf: 'flex-start' }}>
                <Button
                  kind="secondary"
                  label={t('card.personalUndo')}
                  onPress={() => {
                    mutate((s) => markPersonal(s, [place.id], false));
                    updateReview((s) => reconsider(s, [place.id]));
                  }}
                  testID="card-personal-undo"
                />
              </View>
            </>
          ) : (
            <>
              <AddToOsm place={place} />
              <View style={{ alignSelf: 'flex-start' }}>
                <Button
                  kind="secondary"
                  label={t('card.personal')}
                  onPress={() => {
                    mutate((s) => markPersonal(s, [place.id], true));
                    updateReview((s) => keep(s, [place.id]));
                  }}
                  testID="card-personal"
                />
              </View>
              <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                {t('card.personalHelp')}
              </Text>
            </>
          )}
        </View>
      )}
    </View>
  );
}
