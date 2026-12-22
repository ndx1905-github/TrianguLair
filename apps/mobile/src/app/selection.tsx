/**
 * "Edit these N places…" (the Filters panel): the places the filters show are the selection (the
 * map is the only view of my places). Their names, then the bulk actions (BulkBar: delete, add to a
 * list, tag, status, OpenStreetMap, spreadsheet). The selection follows the filters live: places
 * moved to the trash leave it. "Create a list with these N places…" makes a list or a community map
 * of them.
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BulkBar } from '../components/BulkBar';
import { DataGate } from '../components/DataGate';
import { ScreenHeader } from '../components/ScreenHeader';
import { TrashUndo } from '../components/TrashUndo';
import { Banner, Button } from '../components/ui';
import { useTags } from '../data/usePlaces';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { OsmToCheckLink } from '../osmLink/OsmToCheckLink';
import { useShownPlaces } from '../places/useShownPlaces';

/** Names listed before "and N more". */
const SHOWN_NAMES = 200;

function SelectionScreen() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { gutter } = useLayout();
  const { tags } = useTags();
  const shown = useShownPlaces();
  const [notice, setNotice] = useState<string | null>(null);
  const n = shown.mine.length;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View style={[styles.root, { backgroundColor: c.background }]} testID="selection-screen">
      <ScreenHeader title={t('shown.title', { count: n })} onBack={back} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: gutter, gap: 8 }}>
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t('shown.lead')}
        </Text>
        {notice && <Banner testID="bulk-notice">{notice}</Banner>}
        <TrashUndo />
        <OsmToCheckLink />
        {n > 0 && (
          <View style={{ alignSelf: 'flex-start' }}>
            <Button kind="secondary" label={t('shown.createList', { count: n })} onPress={() => router.push({ pathname: '/lists/edit', params: { from: 'filters' } })} testID="selection-create-list" />
          </View>
        )}
        <View style={{ gap: 4 }} testID="selection-names">
          {shown.mine.slice(0, SHOWN_NAMES).map((id) => (
            <Text key={id} style={{ color: c.text, fontSize: 15 }} maxFontSizeMultiplier={2} testID={`selection-name-${shown.nameOf(id)}`}>
              {`• ${shown.nameOf(id)}`}
            </Text>
          ))}
          {n > SHOWN_NAMES && (
            <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
              {t('shown.more', { count: n - SHOWN_NAMES })}
            </Text>
          )}
          {n === 0 && (
            <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} testID="selection-none">
              {t('shown.none')}
            </Text>
          )}
        </View>
      </ScrollView>
      <BulkBar mine={shown.mine} friends={shown.friends} tags={tags} nameOf={shown.nameOf} bottomInset={insets.bottom} onDone={setNotice} />
    </View>
  );
}

export default function SelectionRoute() {
  return (
    <DataGate>
      <SelectionScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
