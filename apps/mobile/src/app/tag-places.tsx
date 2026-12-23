/**
 * The places of a tag, from tag management ("243 places"): every place of mine with the tag or one
 * of its sub-tags (labelled with it), sorted by name, a search field past 20 places, a virtualized
 * list. A place opens its card on the map; "Show on the map" filters the map on the tag.
 */
import { memo, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DataGate } from '../components/DataGate';
import { ScreenHeader } from '../components/ScreenHeader';
import { TagIcon } from '../components/TagIcon';
import { Button } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { EMPTY_FILTER } from '../places/filters';
import { useAppState } from '../state/AppState';
import { filterTagPlaceRows, TAG_PLACES_SEARCH_FROM, tagPlaceRows, type TagPlaceRow } from '../tags/tagPlaces';
import { PATH_SEPARATOR } from '../tags/tree';

const PlaceRow = memo(function PlaceRow({ row, onPress }: { row: TagPlaceRow; onPress: (id: string) => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const { repo } = useData();
  // Read when the row is drawn (the list is virtualized): its address, or failing that its town.
  const where = useMemo(() => {
    const p = repo.getPlace(row.id);
    return p?.address || p?.osmTags?.['addr:city'] || null;
  }, [repo, row.id]);
  const meta = [row.via ? row.via.path.join(PATH_SEPARATOR) : null, where, row.osmMatch ? t('tagPlaces.fromOsm') : null].filter(Boolean);
  return (
    <Pressable
      onPress={() => onPress(row.id)}
      style={[styles.row, { borderColor: c.border, backgroundColor: c.surface }]}
      accessibilityRole="button"
      accessibilityHint={t('card.showOnMap')}
      testID={`tag-place-${row.id}`}
    >
      <Text style={[styles.name, { color: c.text }]} maxFontSizeMultiplier={2} numberOfLines={2}>
        {row.name}
      </Text>
      {meta.length > 0 && (
        <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2} numberOfLines={2}>
          {meta.join(' · ')}
        </Text>
      )}
    </Pressable>
  );
});

function TagPlacesScreen() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { gutter } = useLayout();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { repo, version } = useData();
  const { tags, byId } = useTags();
  const { focusPlace, setFilter } = useAppState();
  const [query, setQuery] = useState('');
  const tag = byId.get(String(id));

  const rows = useMemo(
    () =>
      tagPlaceRows(
        String(id),
        tags,
        repo.queryPlaces({ source: 'mine', limit: 100_000 }).map((h) => ({ id: h.id, name: h.name, category: h.category, tagIds: h.mine?.tagIds ?? [] })),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version, tags, id],
  );
  const shown = useMemo(() => filterTagPlaceRows(rows, query), [rows, query]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/tags'));
  // Back to the map under this screen, or the map in place of it (opened from a link, or the map not in the stack).
  const toMap = () => router.dismissTo('/');
  const open = (placeId: string) => {
    focusPlace(placeId);
    toMap();
  };
  const showAll = () => {
    setFilter({ ...EMPTY_FILTER, tagIds: [String(id)] });
    toMap();
  };

  const header = (
    <View style={{ gap: 10, marginBottom: 10 }}>
      {tag && (
        <View style={styles.title}>
          <TagIcon icon={tag.icon} color={tag.color} />
          <Text style={[styles.tagName, { color: c.text }]} maxFontSizeMultiplier={2} testID="tag-places-count">
            {tag.name} · {t('filters.places', { count: rows.length })}
          </Text>
        </View>
      )}
      {rows.length > 0 && <Button label={t('tagPlaces.showOnMap')} onPress={showAll} testID="tag-places-map" />}
      {tag?.osmCategories.length ? (
        <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('tagPlaces.osmHint')}
        </Text>
      ) : null}
      {rows.length >= TAG_PLACES_SEARCH_FROM && (
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('tagPlaces.search')}
          placeholderTextColor={c.textMuted}
          style={[styles.search, { color: c.text, borderColor: c.border, backgroundColor: c.surfaceAlt }]}
          accessibilityLabel={t('tagPlaces.search')}
          autoCorrect={false}
          autoCapitalize="none"
          testID="tag-places-search"
        />
      )}
      {shown.length === 0 && (
        <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="tag-places-empty">
          {rows.length ? t('tagPlaces.noMatch') : t('tagPlaces.empty')}
        </Text>
      )}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <ScreenHeader title={t('tagPlaces.title')} onBack={back} />
      <FlatList
        data={shown}
        keyExtractor={(r) => r.id}
        renderItem={({ item }) => <PlaceRow row={item} onPress={open} />}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={20}
        windowSize={7}
        contentContainerStyle={{ padding: gutter, paddingBottom: insets.bottom + 24, width: '100%', maxWidth: 680, alignSelf: 'center' }}
        testID="tag-places"
      />
    </View>
  );
}

export default function TagPlacesRoute() {
  return (
    <DataGate>
      <TagPlacesScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  title: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tagName: { fontSize: 17, fontWeight: '700', flex: 1 },
  search: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 },
  row: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 6, minHeight: 48, justifyContent: 'center' },
  name: { fontSize: 16, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 2 },
});
