/**
 * « Lieux personnels » (Settings › My places, What's new): my places treated as personal places
 * (osmLink/personal.ts), with name, tags and town; per row « C'est un lieu public » (`personal`
 * false; still not on OpenStreetMap: the Google Maps link and « Pas sur OpenStreetMap ·
 * Ajouter à OpenStreetMap » come back) or « Garder personnel » (`personal` true). The undecided
 * ones (marked in an OpenStreetMap review before 0.9.0-beta.64) come first, under a hint. Nothing
 * is ever reclassified without an answer here.
 */
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { DataGate } from '../components/DataGate';
import { Button } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { markPersonal } from '../osmLink/match';
import { personalRows } from '../osmLink/personal';
import { Muted, StorageScreen } from '../storage/components';

function PersonalScreen() {
  const c = useUiColors();
  const { t } = useI18n();
  const { repo, version, mutate } = useData();
  const { byId } = useTags();
  const rows = useMemo(() => personalRows(repo, (id) => byId.get(id)?.name ?? null), [repo, version, byId]);
  const legacy = rows.some((r) => r.legacy);
  return (
    <StorageScreen title={t('personal.title')} testID="personal-places">
      <Muted>{t('personal.intro')}</Muted>
      {legacy && (
        <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }} maxFontSizeMultiplier={2} testID="personal-legacy-hint">
          {t('personal.legacyHint')}
        </Text>
      )}
      {rows.length === 0 && <Muted testID="personal-none">{t('personal.none')}</Muted>}
      {rows.map((r) => (
        <View key={r.id} style={[styles.row, { borderColor: c.border, backgroundColor: c.surface }]} testID={`personal-row-${r.name}`}>
          <View style={{ gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }} maxFontSizeMultiplier={2}>
              {r.name}
            </Text>
            {(r.tags.length > 0 || r.town) && <Muted>{[r.tags.join(', '), r.town].filter(Boolean).join(' · ')}</Muted>}
            {r.legacy && (
              <Text style={{ color: c.warning, fontSize: 13 }} maxFontSizeMultiplier={2} testID="personal-to-check">
                {t('personal.toCheck')}
              </Text>
            )}
          </View>
          <View style={styles.actions}>
            <Button
              kind="secondary"
              label={t('personal.public')}
              onPress={() => {
                // Still not on OpenStreetMap (the review's answer): only no longer personal.
                mutate((s) => markPersonal(s, [r.id], false, { clearAbsent: false }));
              }}
              testID="personal-public"
            />
            {r.legacy && <Button kind="secondary" label={t('personal.keep')} onPress={() => mutate((s) => markPersonal(s, [r.id], true))} testID="personal-keep" />}
          </View>
        </View>
      ))}
    </StorageScreen>
  );
}

export default function PersonalPlacesRoute() {
  return (
    <DataGate>
      <PersonalScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  row: { gap: 10, padding: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
