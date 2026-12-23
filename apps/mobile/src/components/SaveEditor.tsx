import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { simpleStatusOf, statusWith, type CommentTranslations, type CommentVisibility, type PriceLevel, type Rating, type SaveStatus, type Sharing } from '@triangulair/data';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import type { AppTag } from '../places/model';
import { makeMain } from '../places/add';
import { toggleIn } from '../places/filters';
import { useMaybeData } from '../data/DataProvider';
import type { NewTagDraft } from '../tags/picker';
import { tagPath } from '../tags/tree';
import { TagPicker } from './TagPicker';
import { RatingStars } from './RatingStars';
import { CommentVersions } from '../translation/CommentVersions';
import { SectionTitle, Segmented } from './ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { hasHiddenFields, quickToggles, useDetailedForm, visibleOptionalFields } from '../places/formMode';

export interface SaveFields {
  tagIds: string[];
  status: SaveStatus | null;
  priceLevel: PriceLevel | null;
  /** My rating; leave it out where a rating is not offered (zones). */
  rating?: Rating | null;
  comment: string;
  commentVisibility: CommentVisibility;
  sharing: Sharing;
  /** "⚠ Read before going" (the card; leave it out where it is not offered). */
  warning?: boolean;
}

interface Props {
  value: SaveFields;
  tags: readonly AppTag[];
  onChange: (patch: Partial<SaveFields>) => void;
  /** Comment edits are reported here on blur (the card saves then, not per keystroke). */
  onCommentCommit?: (comment: string) => void;
  /**
   * Adding to a community map: only what goes into the map (tags, rating, comment); my status,
   * price, comment visibility and sharing are not offered.
   */
  community?: boolean;
  /** The comment's language and my versions in other languages (the place card). */
  languages?: {
    commentLang: string | null;
    versions: CommentTranslations;
    autoVersions?: Readonly<Record<string, string>>;
    onLangChange: (lang: string | null) => void;
    onSaveVersion: (lang: string, text: string | null) => void;
  };
  /**
   * "More details" (simple form): every field for this place. Leave both out to keep the state
   * here; the card passes them, its lists and community maps follow the same choice.
   */
  expanded?: boolean;
  onExpand?: () => void;
  /** Lists and community maps the place is in (simple form: "More details" also reveals those). */
  inLists?: boolean;
  inCommunity?: boolean;
}

const STATUSES: (SaveStatus | 'none')[] = ['none', 'to_try', 'tried', 'favorite'];
const PRICES: (PriceLevel | 0)[] = [0, 1, 2, 3, 4];
const VISIBILITIES: CommentVisibility[] = ['private', 'friends', 'public'];

/**
 * My part of a place, in this order (under the name, add and edit alike): the comment (multi-line,
 * editable at once), "Not tested yet", "⚠ Read first" and ♥, tags (first = main tag, long press to
 * make one main; a new tag can be created while picking), then sharing; my rating (places), price
 * level, status and the comment's visibility when filled, or in the detailed form, or after "More
 * details" (places/formMode.ts).
 */
export function SaveEditor({ value, tags, onChange, onCommentCommit, languages, community = false, expanded: expandedProp, onExpand, inLists, inCommunity }: Props) {
  const c = useUiColors();
  const { t } = useI18n();
  const detailed = useDetailedForm();
  const [expandedHere, setExpandedHere] = useState(false);
  const [commentFocus, setCommentFocus] = useState(false);
  const expanded = expandedProp ?? expandedHere;
  const mode = { detailed, expanded };
  const optional = { rating: value.rating, priceLevel: value.priceLevel, status: value.status, commentVisibility: value.commentVisibility, inLists: !!inLists, inCommunity: !!inCommunity };
  const shown = visibleOptionalFields(optional, mode);
  const simple = simpleStatusOf(value.status);
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  const selected = value.tagIds.map((id) => byId.get(id)).filter((x): x is AppTag => !!x);
  const data = useMaybeData();

  return (
    <View testID="save-editor">
      {/* Simple form order: the comment right under the name, then ♥ / ⚠ / not tested, then tags. */}
      <SectionTitle>{t('save.comment')}</SectionTitle>
      <TextInput
        value={value.comment}
        onChangeText={(comment) => onChange({ comment })}
        onFocus={() => setCommentFocus(true)}
        onBlur={() => {
          setCommentFocus(false);
          onCommentCommit?.(value.comment);
        }}
        placeholder={t('save.commentPlaceholder')}
        placeholderTextColor={c.textMuted}
        multiline
        style={[styles.input, { color: c.text, borderColor: commentFocus ? c.accent : c.border, borderWidth: commentFocus ? 2 : 1, backgroundColor: c.surfaceAlt }]}
        accessibilityLabel={t('save.comment')}
        testID="comment"
      />
      {!community && shown.has('commentVisibility') && (
        <>
          <Text style={[styles.label, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {t('save.commentVisibility')}
          </Text>
          <Segmented
            options={VISIBILITIES.map((v) => ({ value: v, label: t(`visibility.${v}`) }))}
            value={value.commentVisibility}
            onChange={(commentVisibility) => onChange({ commentVisibility })}
            testID="comment-visibility"
          />
        </>
      )}
      {languages ? <CommentVersions comment={value.comment} {...languages} /> : null}

      {!community && (
        // ♥, "⚠ Read first" and "Not tested yet", in one group (places/formMode.ts `quickToggles`): a
        // place is tested unless I say otherwise (packages/data saveStatus.ts); the warning puts the
        // comment first on the card and a bubble on the pin.
        <View style={{ gap: 8, marginTop: 14 }} testID="quick-toggles">
          {quickToggles({ warning: value.warning !== undefined }).map((k) =>
            k === 'favorite' ? (
              <ToggleRow key={k} label={t('save.favorite')} value={simple.favorite} onChange={(on) => onChange({ status: statusWith(value.status, { favorite: on }) })} testID="favorite-toggle" />
            ) : k === 'warning' ? (
              <ToggleRow key={k} label={t('save.warningShort')} help={t('save.warning')} value={!!value.warning} onChange={(warning) => onChange({ warning })} testID="warning-toggle" />
            ) : (
              <ToggleRow key={k} label={t('save.notTested')} help={t('save.notTestedHelp')} value={simple.notTested} onChange={(on) => onChange({ status: statusWith(value.status, { notTested: on }) })} testID="not-tested-toggle" />
            ),
          )}
        </View>
      )}

      <SectionTitle>{t('save.tags')}</SectionTitle>
      {selected.length > 0 && (
        <View style={[styles.wrap, { marginBottom: 8 }]} accessibilityLabel={t('save.selectedA11y')} testID="tags-selected">
          {selected.map((tag, i) => (
            <Pressable
              key={tag.id}
              onPress={() => onChange({ tagIds: toggleIn(value.tagIds, tag.id) })}
              onLongPress={() => onChange({ tagIds: makeMain(value.tagIds, tag.id) })}
              style={[styles.tag, { backgroundColor: tag.color, borderColor: tag.color }]}
              accessibilityRole="checkbox"
              aria-checked={true}
              accessibilityLabel={i === 0 ? t('save.tagMainA11y', { name: tagPath(tag.id, byId) }) : t('save.tagA11y', { name: tagPath(tag.id, byId) })}
              accessibilityHint={t('save.tagHint')}
              testID={`tag-selected-${tag.name}`}
            >
              <Text style={styles.tagOnText} maxFontSizeMultiplier={2}>
                {i === 0 ? `★ ${tagPath(tag.id, byId)}` : tagPath(tag.id, byId)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <TagPicker
        tags={tags}
        selected={value.tagIds}
        onToggle={(id) => onChange({ tagIds: toggleIn(value.tagIds, id) })}
        onLongPress={(id) => onChange({ tagIds: makeMain(value.tagIds, id) })}
        tagHint={t('save.tagHint')}
        {...(data && { onCreate: (d: NewTagDraft) => data.mutate((s) => s.createTag({ name: d.name, parentId: d.parentId, color: d.color, icon: d.icon, ...(d.labels && { labels: d.labels }) })) })}
        chipTestID={(tag) => `tag-option-${tag.name}`}
        testID="tag-picker"
      />
      {selected.length > 1 && (
        <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('save.mainHint')}
        </Text>
      )}

      {!community && shown.has('status') && (
        <>
          <SectionTitle>{t('save.status')}</SectionTitle>
          <Segmented
            options={STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))}
            value={value.status ?? 'none'}
            onChange={(s) => onChange({ status: s === 'none' ? null : s })}
            testID="status"
          />
        </>
      )}

      {value.rating !== undefined && (community || shown.has('rating')) ? (
        <>
          <SectionTitle>{t('save.rating')}</SectionTitle>
          <RatingStars value={value.rating} onChange={(rating) => onChange({ rating })} />
        </>
      ) : null}

      {!community && shown.has('price') && (
        <>
          <SectionTitle>{t('save.price')}</SectionTitle>
          <Segmented
            options={PRICES.map((p) => ({ value: p, label: p === 0 ? t('price.none') : '€'.repeat(p) }))}
            value={value.priceLevel ?? 0}
            onChange={(p) => onChange({ priceLevel: p === 0 ? null : p })}
            testID="price"
          />
        </>
      )}

      {!community && (
        <>
          <SectionTitle>{t('save.sharing')}</SectionTitle>
          <Segmented
            options={(['friends', 'private'] as Sharing[]).map((s) => ({ value: s, label: t(`sharing.${s}`) }))}
            value={value.sharing}
            onChange={(sharing) => onChange({ sharing })}
            testID="sharing"
          />
          <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {value.sharing === 'private' ? t('sharing.privateHint') : t('sharing.friendsHint')}
          </Text>
          {hasHiddenFields(optional, mode) && (
            <Pressable
              onPress={() => (onExpand ? onExpand() : setExpandedHere(true))}
              accessibilityRole="button"
              hitSlop={8}
              style={{ marginTop: 14, minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}
              testID="more-details"
            >
              <Text style={{ color: c.accent, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
                {t('save.moreDetails')}
              </Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 32,
    borderRadius: 999,
    borderWidth: 1.5,
  },
  tagOnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14, textShadowColor: 'rgba(31,41,55,0.6)', textShadowRadius: 2 },
  hint: { fontSize: 13, marginTop: 6 },
  label: { fontSize: 13, marginTop: 10, marginBottom: 6 },
  input: { minHeight: 88, borderWidth: 1, borderRadius: 12, padding: 10, fontSize: 15, textAlignVertical: 'top' },
});
