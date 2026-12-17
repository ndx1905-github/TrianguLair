/**
 * In the one-by-one review and the "Link to OpenStreetMap…" picker: "Delete this place" (confirmed,
 * then the usual trash with its undo: `TrashUndo`, so sync and tombstones are those of any
 * deletion) and "Not on OpenStreetMap" (kept unlinked, never proposed again by the automatic
 * matching on any of my devices: my save's `osmAbsentAt`, match.ts `markNotOnOsm`).
 */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { shownName, type PlaceRecord } from '@triangulair/data';

import { Button } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useAppState } from '../state/AppState';
import { markNotOnOsm } from './match';
import { keep } from './review';
import { updateReview } from './useReview';

interface Props {
  place: PlaceRecord;
  /** After the deletion (the screen moves on). */
  onDeleted?: () => void;
  /** After "Not on OpenStreetMap" (the screen moves on); omitted: not offered. */
  onNotOnOsm?: () => void;
  testPrefix: string;
}

export function PlaceActions({ place, onDeleted, onNotOnOsm, testPrefix }: Props) {
  const c = useUiColors();
  const { t } = useI18n();
  const { mutate } = useData();
  const { setTrashed } = useAppState();
  const [confirm, setConfirm] = useState(false);
  const name = shownName(place);
  if (confirm) {
    return (
      <View style={styles.box} testID={`${testPrefix}-confirm-delete`}>
        <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t('placeActions.confirmDelete', { name })}
        </Text>
        <View style={styles.wrap}>
          <Button
            kind="danger"
            label={t('placeActions.delete')}
            onPress={() => {
              mutate((s) => s.deleteSave(place.id));
              setTrashed({ placeId: place.id, name });
              setConfirm(false);
              onDeleted?.();
            }}
            testID={`${testPrefix}-delete-yes`}
          />
          <Button kind="secondary" label={t('common.cancel')} onPress={() => setConfirm(false)} testID={`${testPrefix}-delete-no`} />
        </View>
      </View>
    );
  }
  return (
    <View style={styles.wrap}>
      {onNotOnOsm && !place.osmType && (
        <Button
          kind="secondary"
          label={t('placeActions.notOnOsm')}
          onPress={() => {
            mutate((s) => markNotOnOsm(s, [place.id], true));
            updateReview((s) => keep(s, [place.id]));
            onNotOnOsm();
          }}
          testID={`${testPrefix}-not-on-osm`}
        />
      )}
      <Button kind="secondary" label={t('placeActions.delete')} onPress={() => setConfirm(true)} testID={`${testPrefix}-delete`} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
});
