import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import type { AppTag } from '../places/model';
import { suggestTagStyles } from '../tags/suggest';
import type { IconName } from '../theme/icons';
import { TagIcon } from './TagIcon';
import { Banner, Button } from './ui';

export interface StyleChange {
  id: string;
  color: string;
  icon?: IconName;
}

interface Props {
  tags: readonly AppTag[];
  /** Each of my saves' tag ids (which tags go together). */
  placeTagIds: readonly (readonly string[])[];
  onApply: (changes: StyleChange[]) => void;
  onCancel: () => void;
}

/**
 * "Suggest colors" in tag management: each tag whose default color (or, without an icon, its
 * icon) differs, as current → suggested, ticked. Unticked tags keep theirs, and the other
 * suggestions move away from their colors. "Apply" changes the ticked ones in one change.
 */
export function SuggestColors({ tags, placeTagIds, onApply, onCancel }: Props) {
  const c = useUiColors();
  const { t } = useI18n();
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());

  // The rows: what changes when every tag takes the suggestion.
  const initial = useMemo(() => suggestTagStyles(tags, placeTagIds), [tags, placeTagIds]);
  const rows = useMemo(() => initial.filter((r) => r.changed), [initial]);
  // The live suggestion, given the tags kept as they are.
  const live = useMemo(() => new Map(suggestTagStyles(tags, placeTagIds, unticked).map((r) => [r.tag.id, r])), [tags, placeTagIds, unticked]);
  const ticked = rows.filter((r) => !unticked.has(r.tag.id));
  const changes: StyleChange[] = ticked
    .map((r) => live.get(r.tag.id) ?? r)
    .filter((r) => r.changed)
    .map((r) => ({ id: r.tag.id, color: r.color, ...(r.icon && { icon: r.icon }) }));

  const toggle = (id: string) =>
    setUnticked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <View testID="suggest-colors">
      <Text style={[styles.title, { color: c.text }]} maxFontSizeMultiplier={2}>
        {t('tags.suggest')}
      </Text>
      <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
        {t('tags.suggestHint')}
      </Text>
      {rows.length === 0 ? (
        <Banner testID="suggest-nothing">{t('tags.suggestNothing')}</Banner>
      ) : (
        <View style={styles.wrap}>
          <Button kind="secondary" label={t('tags.suggestAll')} onPress={() => setUnticked(new Set())} testID="suggest-all" />
          <Button kind="secondary" label={t('tags.suggestNone')} onPress={() => setUnticked(new Set(rows.map((r) => r.tag.id)))} testID="suggest-none" />
        </View>
      )}
      {rows.map((r) => {
        const on = !unticked.has(r.tag.id);
        const s = on ? (live.get(r.tag.id) ?? r) : r;
        return (
          <Pressable
            key={r.tag.id}
            onPress={() => toggle(r.tag.id)}
            style={[styles.row, { marginLeft: r.depth * 18, borderColor: c.border, backgroundColor: on ? c.selectedBg : c.surface }]}
            accessibilityRole="checkbox"
            aria-checked={on}
            accessibilityLabel={t('tags.suggestRowA11y', { name: r.tag.name, color: s.color })}
            testID={`suggest-row-${r.tag.name}`}
          >
            <View style={[styles.box, { borderColor: on ? c.accent : c.border, backgroundColor: on ? c.accent : 'transparent' }]}>
              {on && <Text style={styles.check}>✓</Text>}
            </View>
            <TagIcon icon={r.tag.icon} color={r.tag.color} size={28} />
            <Text style={{ color: c.textMuted }} accessible={false}>
              →
            </Text>
            <View style={{ opacity: on ? 1 : 0.45 }} testID={`suggest-to-${r.tag.name}`}>
              <TagIcon icon={s.icon ?? r.tag.icon} color={s.color} size={28} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.name, { color: c.text }]} maxFontSizeMultiplier={2}>
                {r.depth > 0 ? '› ' : ''}
                {r.tag.name}
              </Text>
              {s.icon && (
                <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                  {t('tags.suggestNewIcon')}
                </Text>
              )}
            </View>
          </Pressable>
        );
      })}
      <View style={[styles.wrap, { marginTop: 16 }]}>
        <Button label={t('tags.suggestApply', { count: changes.length })} onPress={() => onApply(changes)} disabled={changes.length === 0} testID="suggest-apply" />
        <Button kind="secondary" label={t('common.cancel')} onPress={onCancel} testID="suggest-cancel" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 20, fontWeight: '700', marginBottom: 6 },
  hint: { fontSize: 13, marginBottom: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 8, marginBottom: 6, minHeight: 48 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  check: { color: '#FFFFFF', fontWeight: '800', fontSize: 14, lineHeight: 16 },
  name: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 12, marginTop: 1 },
});
