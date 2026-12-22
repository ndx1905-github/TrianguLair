/**
 * At the end of the open Filters panel: what to do with the places the filters show (the map is
 * the only view of my places; "the places shown are the selection"). "Create a list with these N
 * places…" opens the list editor with them (a list or a community map), "Edit these N places…"
 * the bulk actions (delete, tag, status, add to a list, OpenStreetMap, spreadsheet).
 */
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button } from '../components/ui';
import { useI18n } from '../i18n';
import { useShownPlaces } from './useShownPlaces';

export function ShownPlacesActions() {
  const { t } = useI18n();
  const router = useRouter();
  const shown = useShownPlaces();
  const n = shown.mine.length;
  if (n === 0) return null;
  return (
    <View style={styles.box} testID="shown-actions">
      <Button
        label={t('shown.createList', { count: n })}
        onPress={() => router.push({ pathname: '/lists/edit', params: { from: 'filters' } })}
        testID="shown-create-list"
      />
      <Button kind="secondary" label={t('shown.edit', { count: n })} onPress={() => router.push('/selection')} testID="shown-edit" />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 4 },
});
