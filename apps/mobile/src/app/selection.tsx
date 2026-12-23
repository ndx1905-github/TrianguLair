/**
 * Settings › Advanced › "Edit several places": its own filter (the map's Filters components, with a
 * text search; it does not change the map's filter), the names of the places of mine it shows, then
 * the bulk actions (BulkBar: delete, add to a list, tag, status, OpenStreetMap, spreadsheet). The
 * selection follows the filter live: places moved to the trash leave it. Lists and community maps
 * are made in Friends & lists › My lists ("New list").
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BulkBar } from '../components/BulkBar';
import { DataGate } from '../components/DataGate';
import { FilterBar } from '../components/FilterBar';
import { ScreenHeader } from '../components/ScreenHeader';
import { TrashUndo } from '../components/TrashUndo';
import { Banner } from '../components/ui';
import { useTags } from '../data/usePlaces';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { OsmToCheckLink } from '../osmLink/OsmToCheckLink';
import { EMPTY_FILTER, type FilterState } from '../places/filters';
import { useShownPlaces } from '../places/useShownPlaces';

/** Names listed before "and N more". */
const SHOWN_NAMES = 200;

function SelectionScreen() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { gutter, height } = useLayout();
  const { tags } = useTags();
  const [filter, setFilter] = useState<FilterState>({ ...EMPTY_FILTER });
  const [open, setOpen] = useState(true);
  const shown = useShownPlaces(filter);
  const [notice, setNotice] = useState<string | null>(null);
  const n = shown.mine.length;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings/advanced'));
  return (
    <View style={[styles.root, { backgroundColor: c.background }]} testID="selection-screen">
      <ScreenHeader title={t('bulk.title')} onBack={back} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: gutter, gap: 8 }} keyboardShouldPersistTaps="handled">
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t('bulk.lead')}
        </Text>
        <FilterBar
          summary={shown.summary}
          filter={filter}
          onChange={setFilter}
          open={open}
          onOpenChange={setOpen}
          tags={tags}
          maxHeight={Math.max(240, Math.round(height * 0.45))}
          textSearch
          whose={false}
          embedded
        />
        {notice && <Banner testID="bulk-notice">{notice}</Banner>}
        <TrashUndo />
        <OsmToCheckLink />
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2} testID="selection-count">
          {t('shown.title', { count: n })}
        </Text>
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
