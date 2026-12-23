/**
 * The hierarchical tag picker, used wherever tags are chosen (the place card's manage mode, the
 * add form, zones, the filter panel, bulk tagging, the import's tag mapping): the top-level tags
 * first, each with its colour and icon; a tag with sub-tags has a second tap area "12 ›" that opens
 * them, with a breadcrumb ("All tags › Restaurant") and a back button. Tapping a tag toggles it
 * at any level; a tag with some of its sub-tags selected shows as partly selected (dashed border,
 * `aria-checked="mixed"`). A search field looks through every level and lists the matches with
 * their path ("Restaurant › Italian"). Optionally, "+ New tag" creates one at the level shown: a
 * sub-tag of that level's tag (a shade of its colour) or a top-level tag.
 *
 * The model (levels, states, search) is `tags/picker.ts`.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import type { AppTag } from '../places/model';
import { breadcrumb, levelItems, liveLevel, newTagAtLevel, pickerModel, sameNameAtLevel, searchTags, type NewTagDraft, type PickItem, type PickState } from '../tags/picker';
import { MAX_TAG_NAME, PATH_SEPARATOR, type TagNameProblem } from '../tags/tree';
import { TagIcon } from './TagIcon';

export interface TagPickerProps {
  tags: readonly AppTag[];
  /** Selected tag ids. */
  selected: readonly string[];
  onToggle: (id: string) => void;
  /** Long press on a tag (the place's main tag). */
  onLongPress?: (id: string) => void;
  /** Accessibility hint of a tag (e.g. what the long press does). */
  tagHint?: string;
  /** Numbers shown on the tags (places, in the filter panel). */
  counts?: ReadonlyMap<string, number>;
  /** Offers "+ New tag" at the level shown; returns the new tag's id, which is then selected. */
  onCreate?: (draft: NewTagDraft) => string;
  /** Tags in one scrolling line (filter panel, import rows) rather than wrapped. */
  horizontal?: boolean;
  /**
   * The search field; by default when there are more than 6 tags. `'overflow'` (the filter panel):
   * only when the tags at the top level take more than two rows (measured; two screen widths of
   * a scrolling line).
   */
  searchable?: boolean | 'overflow';
  /** Prefix of the picker's own test ids (search, back, breadcrumb, sub-tags, new tag). */
  testID: string;
  /** Test id of a tag's chip (default `${testID}-tag-${name}`). */
  chipTestID?: (tag: AppTag, state: PickState) => string;
  /** Accessible name of a tag (default: its path, and "partly selected"). */
  chipLabel?: (item: PickItem) => string;
  /** Chips before the tags at the top level (the import's "New tag", "Skip"…). */
  leading?: ReactNode;
  /** Chips after the tags. */
  trailing?: ReactNode;
}

export function TagPicker({
  tags,
  selected,
  onToggle,
  onLongPress,
  tagHint,
  counts,
  onCreate,
  horizontal = false,
  searchable,
  testID,
  chipTestID,
  chipLabel,
  leading,
  trailing,
}: TagPickerProps) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const model = useMemo(() => pickerModel(tags, selected), [tags, selected]);
  const [levelId, setLevelId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  const [problem, setProblem] = useState<TagNameProblem | null>(null);

  const level = liveLevel(model, levelId);
  const crumbs = breadcrumb(model, level);
  const current = crumbs[crumbs.length - 1];
  const q = query.trim();
  const results = q ? searchTags(model, q) : null;
  const items = results ?? levelItems(model, level);
  // 'overflow': measured on the top level (no search typed), kept while searching.
  const [overflow, setOverflow] = useState(false);
  const [box, setBox] = useState({ width: 0, content: 0 });
  const measure = searchable === 'overflow' && level === null && !results;
  const showSearch = searchable === 'overflow' ? overflow || !!q : (searchable ?? tags.length > 6);
  const remeasure = (next: { width: number; content: number }) => {
    setBox(next);
    if (measure && next.width > 0) setOverflow(tagsOverflow(next, horizontal));
  };

  const open = (id: string | null) => {
    setLevelId(id);
    setQuery('');
    setAdding(null);
    setProblem(null);
  };
  const create = (name: string) => {
    if (!onCreate) return;
    const same = sameNameAtLevel(model, name, level);
    if (same) {
      // Already there: select it rather than refuse.
      if (same.state !== 'on') onToggle(same.tag.id);
      setAdding(null);
      setQuery('');
      return;
    }
    const r = newTagAtLevel(name, level, tags, locale);
    if ('problem' in r) {
      setProblem(r.problem);
      return;
    }
    const id = onCreate(r.draft);
    onToggle(id);
    setAdding(null);
    setProblem(null);
    setQuery('');
  };

  const chip = (it: PickItem, withPath: boolean) => {
    const { tag, state, childCount } = it;
    const on = state === 'on';
    const label = withPath ? it.path.join(PATH_SEPARATOR) : tag.name;
    const count = counts?.get(tag.id);
    const name = chipLabel
      ? chipLabel(it)
      : state === 'partial'
        ? t('picker.partialA11y', { name: it.path.join(PATH_SEPARATOR), count: it.selectedBelow })
        : it.path.join(PATH_SEPARATOR);
    return (
      <View
        key={tag.id}
        style={[
          styles.chip,
          {
            borderColor: state === 'off' ? c.border : tag.color,
            borderStyle: state === 'partial' ? 'dashed' : 'solid',
            backgroundColor: on ? c.selectedBg : c.surface,
          },
        ]}
      >
        <Pressable
          onPress={() => onToggle(tag.id)}
          {...(onLongPress && { onLongPress: () => onLongPress(tag.id) })}
          style={({ pressed }) => [styles.main, pressed && styles.pressed]}
          accessibilityRole="checkbox"
          aria-checked={state === 'partial' ? 'mixed' : on}
          accessibilityLabel={count !== undefined && !chipLabel ? `${name}, ${count}` : name}
          {...(tagHint && { accessibilityHint: tagHint })}
          hitSlop={4}
          testID={chipTestID ? chipTestID(tag, state) : `${testID}-tag-${tag.name}`}
        >
          <TagIcon icon={tag.icon} color={tag.color} size={22} />
          <Text style={[styles.label, { color: c.text, fontWeight: on ? '700' : state === 'partial' ? '600' : '500' }]} maxFontSizeMultiplier={2}>
            {label}
            {count !== undefined ? <Text style={{ color: c.textMuted, fontWeight: '500' }}>{`  ${count}`}</Text> : null}
          </Text>
          {on ? (
            <Text style={[styles.check, { color: tag.color }]} maxFontSizeMultiplier={1.6}>
              ✓
            </Text>
          ) : null}
        </Pressable>
        {childCount > 0 ? (
          <Pressable
            onPress={() => open(tag.id)}
            style={({ pressed }) => [styles.open, { borderLeftColor: c.border }, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={t('picker.openA11y', { name: tag.name, count: childCount })}
            hitSlop={4}
            testID={`${testID}-open-${tag.name}`}
          >
            <Text style={[styles.openText, { color: c.textMuted }]} maxFontSizeMultiplier={1.8}>
              {`${childCount} ›`}
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const exact = q && onCreate ? sameNameAtLevel(model, q, level) : undefined;
  const newLabel = current ? t('picker.newSub', { name: current.name }) : t('picker.newTag');
  const addControls = onCreate ? (
    adding === null ? (
      <View key="new" style={styles.inline}>
        {q && !exact ? (
          <Pressable
            onPress={() => create(q)}
            style={[styles.addChip, { borderColor: c.accent }]}
            accessibilityRole="button"
            accessibilityLabel={current ? t('picker.createInA11y', { name: q, parent: current.name }) : t('picker.createA11y', { name: q })}
            testID={`${testID}-create-query`}
          >
            <Text style={[styles.addText, { color: c.accent }]} maxFontSizeMultiplier={2}>
              {current ? t('picker.createIn', { name: q, parent: current.name }) : t('picker.create', { name: q })}
            </Text>
          </Pressable>
        ) : null}
        {!q ? (
          <Pressable
            onPress={() => {
              setAdding('');
              setProblem(null);
            }}
            style={[styles.addChip, { borderColor: c.border }]}
            accessibilityRole="button"
            accessibilityLabel={newLabel}
            testID={`${testID}-new`}
          >
            <Text style={[styles.addText, { color: c.text }]} maxFontSizeMultiplier={2}>
              {newLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>
    ) : null
  ) : null;

  const list = (
    <>
      {level === null && !results ? leading : null}
      {items.map((it) => chip(it, !!results))}
      {results && results.length === 0 ? (
        <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID={`${testID}-no-match`}>
          {t('picker.noMatch', { text: q })}
        </Text>
      ) : null}
      {addControls}
      {level === null && !results ? trailing : null}
    </>
  );

  return (
    <View style={styles.root} testID={testID}>
      {showSearch ? (
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('picker.search')}
          placeholderTextColor={c.textMuted}
          style={[styles.search, { color: c.text, borderColor: c.border, backgroundColor: c.surfaceAlt }]}
          accessibilityLabel={t('picker.search')}
          autoCorrect={false}
          autoCapitalize="none"
          onKeyPress={(e) => {
            if (e.nativeEvent.key === 'Escape') setQuery('');
          }}
          testID={`${testID}-search`}
        />
      ) : null}
      {level !== null && !results ? (
        <View style={styles.crumbs} accessibilityRole="toolbar" testID={`${testID}-crumbs`}>
          <Pressable
            onPress={() => open(crumbs.length > 1 ? crumbs[crumbs.length - 2]!.id : null)}
            style={[styles.back, { borderColor: c.border }]}
            accessibilityRole="button"
            accessibilityLabel={t('picker.backA11y', { name: crumbs.length > 1 ? crumbs[crumbs.length - 2]!.name : t('picker.all') })}
            hitSlop={4}
            testID={`${testID}-back`}
          >
            <Text style={[styles.backText, { color: c.text }]} maxFontSizeMultiplier={1.8}>
              ‹
            </Text>
          </Pressable>
          <Pressable onPress={() => open(null)} accessibilityRole="button" hitSlop={4} testID={`${testID}-crumb-root`}>
            <Text style={[styles.crumb, { color: c.accent }]} maxFontSizeMultiplier={2}>
              {t('picker.all')}
            </Text>
          </Pressable>
          {crumbs.map((tag, i) => {
            const last = i === crumbs.length - 1;
            return (
              <View key={tag.id} style={styles.inline}>
                <Text style={[styles.crumbSep, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                  ›
                </Text>
                {last ? (
                  <Text style={[styles.crumb, { color: c.text, fontWeight: '700' }]} maxFontSizeMultiplier={2} aria-current="location" testID={`${testID}-crumb-${tag.name}`}>
                    {tag.name}
                  </Text>
                ) : (
                  <Pressable onPress={() => open(tag.id)} accessibilityRole="button" hitSlop={4} testID={`${testID}-crumb-${tag.name}`}>
                    <Text style={[styles.crumb, { color: c.accent }]} maxFontSizeMultiplier={2}>
                      {tag.name}
                    </Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      ) : null}
      {horizontal ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.row}
          onLayout={measure ? (e) => remeasure({ ...box, width: e.nativeEvent.layout.width }) : undefined}
          onContentSizeChange={measure ? (w) => remeasure({ ...box, content: w }) : undefined}
          keyboardShouldPersistTaps="handled"
          accessibilityLabel={current ? t('picker.levelA11y', { name: current.name }) : t('picker.all')}
          testID={`${testID}-level`}
        >
          {list}
        </ScrollView>
      ) : (
        <View
          style={[styles.row, styles.wrap]}
          onLayout={measure ? (e) => remeasure({ width: e.nativeEvent.layout.width, content: e.nativeEvent.layout.height }) : undefined}
          accessibilityLabel={current ? t('picker.levelA11y', { name: current.name }) : t('picker.all')} testID={`${testID}-level`}>
          {list}
        </View>
      )}
      {adding !== null ? (
        <View style={styles.newRow} testID={`${testID}-new-form`}>
          <TextInput
            value={adding}
            onChangeText={(v) => {
              setAdding(v);
              setProblem(null);
            }}
            onSubmitEditing={() => create(adding)}
            placeholder={current ? t('picker.newSubName', { name: current.name }) : t('picker.newName')}
            placeholderTextColor={c.textMuted}
            maxLength={MAX_TAG_NAME + 10}
            style={[styles.search, styles.newInput, { color: c.text, borderColor: problem ? c.danger : c.border, backgroundColor: c.surface }]}
            accessibilityLabel={current ? t('picker.newSubName', { name: current.name }) : t('picker.newName')}
            autoFocus
            testID={`${testID}-new-name`}
          />
          <Pressable onPress={() => create(adding)} style={[styles.addChip, { borderColor: c.accent, backgroundColor: c.accent }]} accessibilityRole="button" testID={`${testID}-new-save`}>
            <Text style={[styles.addText, { color: '#FFFFFF' }]} maxFontSizeMultiplier={2}>
              {t('picker.add')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setAdding(null);
              setProblem(null);
            }}
            style={[styles.addChip, { borderColor: c.border }]}
            accessibilityRole="button"
            testID={`${testID}-new-cancel`}
          >
            <Text style={[styles.addText, { color: c.text }]} maxFontSizeMultiplier={2}>
              {t('common.cancel')}
            </Text>
          </Pressable>
          {problem ? (
            <Text style={{ color: c.danger, width: '100%' }} maxFontSizeMultiplier={2} testID={`${testID}-new-error`}>
              {t(`tags.error.${problem}`, { max: MAX_TAG_NAME })}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Height of one wrapped row of chips (chip and gap), to tell two rows from more. */
const CHIP_ROW = 40;

/**
 * Whether the tags take more than two rows: a scrolling line longer than two widths, or wrapped
 * rows higher than two (`content`: the line's width, or the wrapped block's height).
 */
export function tagsOverflow(box: { width: number; content: number }, horizontal: boolean): boolean {
  if (box.width <= 0) return false;
  return horizontal ? box.content > box.width * 2 : box.content > CHIP_ROW * 2 + 4;
}

const styles = StyleSheet.create({
  root: { gap: 6 },
  search: { minHeight: 40, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, fontSize: 15 },
  crumbs: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  back: { minWidth: 36, minHeight: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 20, fontWeight: '700', marginTop: -2 },
  crumb: { fontSize: 14, fontWeight: '600', paddingVertical: 6 },
  crumbSep: { fontSize: 14 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  wrap: { flexWrap: 'wrap' },
  chip: { flexDirection: 'row', alignItems: 'stretch', borderRadius: 999, borderWidth: 1.5, maxWidth: '100%', overflow: 'hidden' },
  main: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 4, paddingRight: 10, paddingVertical: 4, minHeight: 32, flexShrink: 1 },
  label: { fontSize: 14, flexShrink: 1 },
  check: { fontSize: 13, fontWeight: '700' },
  open: { justifyContent: 'center', paddingHorizontal: 10, minHeight: 32, borderLeftWidth: StyleSheet.hairlineWidth },
  openText: { fontSize: 13, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  addChip: { justifyContent: 'center', paddingHorizontal: 12, minHeight: 32, borderRadius: 999, borderWidth: 1.5 },
  addText: { fontSize: 14, fontWeight: '600' },
  note: { fontSize: 13 },
  newRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  newInput: { flexGrow: 1, flexBasis: 160 },
});
