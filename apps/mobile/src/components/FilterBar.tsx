import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { euros, groupLabel, pillLabel, subLabel } from '../filters/labels';
import { activePills, toggleValue } from '../filters/pills';
import {
  activeFilterCount,
  EMPTY_FILTER,
  subDimensionsFor,
  toggleIn,
  type Criterion,
  type FilterState,
  type FilterSummary,
  type SubDimension,
} from '../places/filters';
import type { AppTag } from '../places/model';
import { PATH_SEPARATOR } from '../tags/tree';
import { FRIEND_TAG_ID, friendPickerTags } from '../tags/friendTags';
import { WhoseRow, WhoseSummaryPill, useWhoseFiltered } from '../sync/FriendsPicker';
import { TagPicker } from './TagPicker';
import { Pill } from './ui';

interface Props {
  summary: FilterSummary;
  filter: FilterState;
  onChange: (f: FilterState) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** All my active tags (labels of sub-tags and of the summary pills). */
  tags?: readonly AppTag[];
  /** Max height of the expanded panel (it scrolls beyond). */
  maxHeight?: number;
  /**
   * Map screen: the header is a search field ("Search", my places and the places around here, by
   * name, tag or comment) with the Filters button at its end, "Filters (n)" with filters on; the
   * count of places shows in the open panel, or next to the active filters when folded.
   */
  onSearch?: () => void;
  /** Map screen: shown between the search field and Filters (the What's new bell, when there is news). */
  searchExtra?: ReactNode;
  /**
   * The places counted in the header ("19 places", "3 of 19 places"), when they differ from the
   * summary's: on the map, the places in the visible area, as displayed.
   */
  count?: { matching: number; total: number };
  /**
   * A text field "Search in name, tags, comments" in the panel: the screens with their own filter
   * (bulk edit, list editor). The map has its search field instead.
   */
  textSearch?: boolean;
  /** "Whose places" (friends shown on the map): the map only. Default true. */
  whose?: boolean;
  /** Inside a screen (no side margin, full width). */
  embedded?: boolean;
}

const SUB_DIMS: SubDimension[] = ['kinds', 'cuisines', 'museums', 'shops'];

/**
 * Filter bar (spec "Filter bar", T-109): my tags (then the sub-tags of a
 * chosen tag), my friends' unmapped tags in their author's color, the
 * categories and their sub-filters (type, cuisine, museum, shop), practical
 * OSM criteria, diets and entry price, then my own data (status, closed
 * places, visibility, price level) and a text search, with the number of
 * matching places and "Clear filters". Collapses into one summary line: one
 * pill per active filter with a cross, and "Filters (n)" to expand again.
 *
 * It only filters what is displayed: no action on the places (lists, bulk edit) and no tag
 * management here (Friends & lists › My lists, Settings › Advanced › "Edit several places",
 * Settings › Tags). The same component is the own filter of those screens.
 */
export function FilterBar({ summary, filter, onChange, open, onOpenChange, tags, maxHeight, onSearch, searchExtra, count, textSearch = false, whose = true, embedded = false }: Props) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const { wide, filterMaxWidth, gutter } = useLayout();
  const n = activeFilterCount(filter);
  const allTags = tags ?? summary.tags.map((x) => x.tag);
  const tagById = new Map(allTags.map((tag) => [tag.id, tag]));
  const counts = new Map(summary.tags.map((x) => [x.tag.id, x.count]));
  const friendByKey = new Map(summary.friendTags.map((f) => [f.key, f]));
  // Friends' tags in the same picker as mine (FRIEND_TAG_ID ids filter on `friendTags`).
  const pickerTags = [...summary.tags.map((x) => x.tag), ...friendPickerTags(summary.friendTags)];
  const pickerCounts = new Map<string, number>([...counts, ...summary.friendTags.map((f) => [FRIEND_TAG_ID + f.key, f.count] as const)]);
  const pickerSelected = [...filter.tagIds, ...(filter.friendTags ?? []).map((k) => FRIEND_TAG_ID + k)];

  const set = (f: FilterState) => onChange(f);
  const toggleTag = (id: string) => set({ ...filter, tagIds: toggleIn(filter.tagIds, id) });
  const togglePicked = (id: string) => (id.startsWith(FRIEND_TAG_ID) ? set(toggleValue(filter, 'friendTags', id.slice(FRIEND_TAG_ID.length))) : toggleTag(id));
  const toggleCriterion = (k: Criterion) => set({ ...filter, criteria: toggleIn(filter.criteria, k) });
  const clear = () => set({ ...EMPTY_FILTER });

  const shown = count ?? { matching: summary.matching, total: summary.total };
  const countText =
    n > 0
      ? t('filters.matching', { count: shown.matching, total: shown.total })
      : t('filters.places', { count: shown.total });

  const dims = subDimensionsFor(filter.categories ?? []);

  const row = (key: string, label: string, children: ReactNode) => (
    <ScrollView
      key={key}
      horizontal={!wide}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.chips, wide && styles.chipsWrap]}
      style={styles.scroll}
      keyboardShouldPersistTaps="handled"
      testID={`filter-row-${key}`}
    >
      <Text style={[styles.rowLabel, { color: c.textMuted }]} maxFontSizeMultiplier={1.8}>
        {label}
      </Text>
      {children}
    </ScrollView>
  );

  const pills = activePills(filter);
  // Empty sections stay hidden (no place to filter on yet).
  const sharingShown = summary.visibility.some(({ value }) => value !== 'friendsOnly' || (filter.visibility ?? []).includes(value)) || summary.priceLevels.length > 0;
  // Whose places are shown (spec "Whose places"): a row at the top of the panel, a pill when folded.
  const friendsHidden = useWhoseFiltered() && whose;

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: c.surface,
          borderColor: c.border,
          shadowColor: c.shadow,
          maxWidth: wide && !embedded ? filterMaxWidth : undefined,
          alignSelf: wide && !embedded ? 'flex-start' : 'stretch',
          marginHorizontal: embedded ? 0 : gutter,
        },
      ]}
      testID="filter-bar"
    >
      {onSearch ? (
        <View style={styles.searchHeader}>
          <Pressable
            onPress={onSearch}
            style={[styles.searchField, { backgroundColor: c.surfaceAlt, borderColor: c.border }]}
            accessibilityRole="button"
            accessibilityLabel={t('search.openA11y')}
            testID="open-search"
          >
            <Text style={[styles.searchIcon, { color: c.textMuted }]} maxFontSizeMultiplier={1.6}>
              ⌕
            </Text>
            <Text style={[styles.searchText, { color: c.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={2}>
              {t('mapbar.search')}
            </Text>
          </Pressable>
          {searchExtra}
          <Pressable
            onPress={() => onOpenChange(!open)}
            style={[styles.filtersButton, { borderColor: n > 0 ? c.accent : c.border, backgroundColor: n > 0 ? c.selectedBg : c.surface }]}
            accessibilityRole="button"
            aria-expanded={open}
            accessibilityLabel={open ? t('filters.collapse') : t('filters.expand')}
            testID="filter-toggle"
          >
            <Text style={[styles.filtersText, { color: n > 0 ? c.accent : c.text }]} maxFontSizeMultiplier={2}>
              {n > 0 ? t('mapbar.filtersCount', { count: n }) : t('mapbar.filters')}
            </Text>
            <Text style={[styles.chevron, { color: c.textMuted }]}>{open ? '▴' : '▾'}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.header}>
          <Pressable
            onPress={() => onOpenChange(!open)}
            style={styles.toggle}
            accessibilityRole="button"
            aria-expanded={open}
            accessibilityLabel={open ? t('filters.collapse') : t('filters.expand')}
            testID="filter-toggle"
          >
            <Text style={[styles.title, { color: c.text }]} maxFontSizeMultiplier={2}>
              {n > 0 ? t('filters.titleCount', { count: n }) : t('filters.title')}
            </Text>
            <Text style={[styles.count, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="filter-count">
              {countText}
            </Text>
            <Text style={[styles.chevron, { color: c.textMuted }]}>{open ? '▴' : '▾'}</Text>
          </Pressable>
        </View>
      )}
      {/* Map: the count, once filters are on or the panel is open. */}
      {onSearch && (open || n > 0) && (
        <Text style={[styles.count, styles.countLine, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="filter-count">
          {countText}
        </Text>
      )}

      {!open && (pills.length > 0 || friendsHidden) && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          style={styles.scroll}
          accessibilityLabel={t('fb.summaryA11y')}
          testID="filter-summary"
        >
          {whose && <WhoseSummaryPill />}
          {pills.map((p) => {
            const { label, color } = pillLabel(p, { tagById, friendTag: (k) => friendByKey.get(k) }, tr);
            return (
              <Pill
                key={p.key}
                label={label}
                {...(color ? { color } : {})}
                selected
                onRemove={() => set(p.without)}
                removeLabel={t('filters.remove', { name: label })}
                testID={`filter-pill-${p.key}`}
              />
            );
          })}
        </ScrollView>
      )}

      {open && (
        <ScrollView style={{ maxHeight: maxHeight ?? 420 }} contentContainerStyle={{ paddingBottom: 4 }} keyboardShouldPersistTaps="handled" testID="filter-panel">
          {whose && <WhoseRow />}
          {(summary.tags.length > 0 || summary.friendTags.length > 0) && (
            <View style={styles.pickerRow} testID="filter-row-tags">
              <Text style={[styles.rowLabel, { color: c.textMuted }]} maxFontSizeMultiplier={1.8}>
                {t('fb.section.tags')}
              </Text>
              {/* My tags and my friends' in one tree: a friend's sub-tag only inside its parent. */}
              <TagPicker
                tags={pickerTags}
                selected={pickerSelected}
                onToggle={togglePicked}
                counts={pickerCounts}
                horizontal={!wide}
                searchable="overflow"
                chipTestID={(tag) => (tag.id.startsWith(FRIEND_TAG_ID) ? `filter-friendtag-${tag.name}` : `filter-tag-${tag.name}`)}
                chipLabel={(it) => {
                  const name = it.path.join(PATH_SEPARATOR);
                  const count = pickerCounts.get(it.tag.id) ?? 0;
                  const base = it.tag.id.startsWith(FRIEND_TAG_ID) ? t('fb.friendTagA11y', { name, count }) : t('filters.tagA11y', { name, count });
                  return it.state === 'partial' ? `${base}. ${t('picker.partialA11y', { name: it.tag.name, count: it.selectedBelow })}` : base;
                }}
                testID="filter-tags"
              />
            </View>
          )}
          {summary.categories.length > 0 &&
            row(
              'category',
              t('fb.section.category'),
              summary.categories.map(({ value, count }) => (
                <Pill
                  key={value}
                  label={groupLabel(value, tr)}
                  count={count}
                  selected={(filter.categories ?? []).includes(value)}
                  onPress={() => set(toggleValue(filter, 'categories', value))}
                  testID={`filter-category-${value}`}
                />
              )),
            )}
          {SUB_DIMS.filter((d) => dims.includes(d)).map((dim) => {
            const values = summary[dim];
            if (values.length === 0) return null;
            return row(
              `sub-${dim}`,
              t(`fb.sub.${dim}`),
              values.map(({ value, count }) => (
                <Pill
                  key={value}
                  label={subLabel(dim, value, tr)}
                  count={count}
                  selected={((filter[dim] ?? []) as string[]).includes(value)}
                  onPress={() => set(toggleValue(filter, dim, value as never))}
                  testID={`filter-sub-${dim}-${value}`}
                />
              )),
            );
          })}
          {(summary.criteria.length > 0 || summary.charges.length > 0) &&
            row('practical', t('fb.section.practical'), [
              ...summary.criteria.map(({ criterion, count }) => (
                <Pill
                  key={criterion}
                  label={t(`criterion.${criterion}`)}
                  count={count}
                  selected={filter.criteria.includes(criterion)}
                  onPress={() => toggleCriterion(criterion)}
                  testID={`filter-criterion-${criterion}`}
                />
              )),
              ...summary.charges.map(({ value, count }) => (
                <Pill
                  key={`charge-${value}`}
                  label={t('fb.charge', { max: value })}
                  count={count}
                  selected={filter.maxCharge === value}
                  onPress={() => {
                    const next = { ...filter };
                    if (filter.maxCharge === value) delete next.maxCharge;
                    else next.maxCharge = value;
                    set(next);
                  }}
                  testID={`filter-charge-${value}`}
                />
              )),
            ])}
          {summary.diets.length > 0 &&
            row(
              'diet',
              t('fb.section.diet'),
              summary.diets.map(({ diet, count }) => (
                <Pill
                  key={diet}
                  label={t(`dietFilter.${diet}`)}
                  count={count}
                  selected={(filter.diets ?? []).includes(diet)}
                  onPress={() => set(toggleValue(filter, 'diets', diet))}
                  testID={`filter-diet-${diet}`}
                />
              )),
            )}
          {summary.statuses.length + summary.placeStatuses.length > 0 && row('mine', t('fb.section.mine'), [
            ...summary.statuses.map(({ value, count }) => (
              <Pill
                key={value}
                label={t(`status.${value}`)}
                count={count}
                selected={(filter.statuses ?? []).includes(value)}
                onPress={() => set(toggleValue(filter, 'statuses', value))}
                testID={`filter-status-${value}`}
              />
            )),
            ...summary.placeStatuses.map(({ value, count }) => (
              <Pill
                key={value}
                // Closed for good: off the map unless asked for ("Show closed places").
                label={value === 'closed' ? t('filters.showClosed') : t(`placeStatus.${value}`)}
                count={count}
                selected={(filter.placeStatuses ?? []).includes(value)}
                onPress={() => set(toggleValue(filter, 'placeStatuses', value))}
                testID={`filter-placeStatus-${value}`}
              />
            )),
          ])}
          {sharingShown && row('sharing', t('fb.section.sharing'), [
            // "Friends' places" is now "Whose places"; still offered to remove it if it is on.
            ...summary.visibility.filter(({ value }) => value !== 'friendsOnly' || (filter.visibility ?? []).includes(value)).map(({ value, count }) => (
              <Pill
                key={value}
                label={t(`visibilityFilter.${value}`)}
                count={count}
                selected={(filter.visibility ?? []).includes(value)}
                onPress={() => set(toggleValue(filter, 'visibility', value))}
                testID={`filter-visibility-${value}`}
              />
            )),
            summary.priceLevels.length > 0 ? <View key="sep" style={[styles.sep, { backgroundColor: c.border }]} /> : null,
            ...summary.priceLevels.map(({ value, count }) => (
              <Pill
                key={`price-${value}`}
                label={euros(value)}
                count={count}
                selected={(filter.priceLevels ?? []).includes(value)}
                onPress={() => set(toggleValue(filter, 'priceLevels', value))}
                testID={`filter-price-${value}`}
              />
            )),
          ])}
          {textSearch && (
          <View style={[styles.textRow, { paddingHorizontal: 12 }]}>
            <TextInput
              value={filter.text ?? ''}
              onChangeText={(text) => {
                const next = { ...filter };
                if (text) next.text = text;
                else delete next.text;
                set(next);
              }}
              placeholder={t('fb.text')}
              placeholderTextColor={c.textMuted}
              style={[styles.text, { color: c.text, borderColor: c.border, backgroundColor: c.surfaceAlt }]}
              accessibilityLabel={t('fb.text')}
              autoCorrect={false}
              testID="filter-text"
            />
          </View>
          )}
          <View style={styles.footer}>
            {summary.unknown > 0 && n > 0 && (
              <Text style={[styles.unknown, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="filter-unknown">
                {t('fb.unknown', { count: summary.unknown })}
              </Text>
            )}
            <View style={styles.footerActions}>
              {n > 0 && (
                <Pressable onPress={clear} style={[styles.reset, { borderColor: c.accent }]} accessibilityRole="button" testID="filter-clear">
                  <Text style={{ color: c.accent, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                    {t('filters.clear')}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingLeft: 14, paddingRight: 8 },
  toggle: { flexGrow: 1, flexShrink: 1, flexBasis: 140, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, paddingVertical: 6, minHeight: 44 },
  searchHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8 },
  searchField: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  searchIcon: { fontSize: 18, fontWeight: '700', minWidth: 16, textAlign: 'center' },
  searchText: { fontSize: 16, flexShrink: 1 },
  filtersButton: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1 },
  filtersText: { fontSize: 15, fontWeight: '700' },
  countLine: { paddingHorizontal: 14, paddingTop: 6 },
  title: { fontSize: 16, fontWeight: '700' },
  count: { fontSize: 13, flexShrink: 1 },
  chevron: { fontSize: 16 },
  scroll: { flexGrow: 0 },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 4 },
  chipsWrap: { flexWrap: 'wrap' },
  pickerRow: { paddingHorizontal: 12, paddingVertical: 4, gap: 4 },
  rowLabel: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4, marginRight: 2 },
  sep: { width: 1, alignSelf: 'stretch', marginHorizontal: 2 },
  textRow: { paddingVertical: 6 },
  text: { minHeight: 40, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, fontSize: 15 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 12, paddingTop: 4, paddingBottom: 4 },
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginLeft: 'auto' },
  unknown: { fontSize: 13, flexShrink: 1 },
  reset: { justifyContent: 'center', paddingHorizontal: 12, minHeight: 36, borderRadius: 999, borderWidth: 1.5 },
});
