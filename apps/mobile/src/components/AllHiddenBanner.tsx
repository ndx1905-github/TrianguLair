/**
 * On the map and the list when "Whose places" and the filter together leave no place at all while I
 * have some: says so, with one tap to show everything again ("Clear"). A filter must never make my
 * places look gone (0.9.0-beta.34: a remembered "Whose places" hid them all, read as data loss).
 */
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useData } from '../data/DataProvider';
import { useFactsLookup, useTags } from '../data/usePlaces';
import { hidesEverything } from '../filters/allHidden';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { EMPTY_FILTER, expandTagSelection, isFilterActive } from '../places/filters';
import { useAppState } from '../state/AppState';
import { ALL_FRIENDS, setSelection } from '../sync/friendsSelection';
import { useWhoseFiltered } from '../sync/FriendsPicker';

export function AllHiddenBanner({ style }: { style?: object }) {
  const c = useUiColors();
  const { t, region: country } = useI18n();
  const { repo, version } = useData();
  const { tags } = useTags();
  const lookup = useFactsLookup();
  const { filter, setFilter, highlight, setHighlight } = useAppState();
  const whoseFiltered = useWhoseFiltered();
  const filterActive = isFilterActive(filter) || !!highlight;
  const filtering = whoseFiltered || filterActive;
  // Every place I could see: my saves and my friends' shared ones (trash left out).
  const ids = useMemo(() => {
    if (!filtering) return [];
    try {
      return repo.db
        .all<{ id: string }>(`SELECT DISTINCT place_id AS id FROM saves WHERE deleted_at IS NULL AND (owner_id = ? OR sharing <> 'private') ORDER BY place_id`, [repo.meId])
        .map((r) => r.id);
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, version, filtering]);
  const hidden = useMemo(() => {
    const ctx = { tagSet: expandTagSelection(filter.tagIds, tags), now: new Date(), ...(country ? { country } : {}) };
    return hidesEverything({ ids, lookup, filter, ctx, filtering, filterActive, highlight: highlight ? new Set(highlight.placeIds) : null });
  }, [ids, lookup, filter, tags, country, filtering, filterActive, highlight]);
  if (!hidden) return null;
  const clear = () => {
    setSelection(ALL_FRIENDS);
    setFilter(EMPTY_FILTER);
    setHighlight(null);
  };
  return (
    <View style={[styles.box, { backgroundColor: c.warningBg, borderColor: c.warning }, style]} testID="all-hidden-banner" accessibilityRole="alert">
      <Text style={{ color: c.text, fontSize: 14, flexShrink: 1 }} maxFontSizeMultiplier={2}>
        {t('filters.allHidden')}
      </Text>
      <Pressable onPress={clear} accessibilityRole="button" hitSlop={6} style={[styles.action, { backgroundColor: c.accent }]} testID="all-hidden-clear">
        <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '700' }} maxFontSizeMultiplier={2}>
          {t('filters.allHiddenClear')}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  action: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 999 },
});
