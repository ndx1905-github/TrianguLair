import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { categoryForTag } from '@triangulair/osm';

import { useUiColors } from '../hooks/useUiColors';
import { useMaybeData } from '../data/DataProvider';
import { useI18n } from '../i18n';
import { categoryLabel } from '../places/card';
import type { AppTag } from '../places/model';
import { ICON_GROUPS } from '../tags/iconSet';
import { autoLabels, conceptOf, labelLang, tagLabel } from '../tags/concepts';
import { suggestTagStyle } from '../tags/suggest';
import { MAX_TAG_NAME, parentOptions, PATH_SEPARATOR, tagPath, validateTagName } from '../tags/tree';
import type { IconName } from '../theme/icons';
import { PALETTE } from '../theme/tags';
import { TagIcon } from './TagIcon';
import { TagPicker } from './TagPicker';
import { Button, Pill, SectionTitle } from './ui';

const NO_TAGS: readonly string[] = [];

export interface TagDraft {
  /** The label in the app language. */
  name: string;
  /** Labels per language (an empty one: removed). */
  labels: Record<string, string>;
  parentId: string | null;
  color: string;
  icon: IconName;
  osmCategories: string[];
}

/** OSM categories offered for linking (the tag's own ones are always listed too). */
const OSM_CHOICES = [
  'amenity=restaurant', 'amenity=fast_food', 'amenity=cafe', 'amenity=bar', 'amenity=pub', 'amenity=ice_cream',
  'shop=bakery', 'shop=pastry', 'shop=cheese', 'shop=wine', 'shop=books', 'shop=clothes', 'amenity=marketplace',
  'tourism=museum', 'tourism=gallery', 'historic=monument', 'tourism=viewpoint', 'amenity=theatre', 'amenity=cinema',
  'amenity=music_venue', 'amenity=concert_hall', 'leisure=park', 'leisure=garden', 'natural=beach', 'tourism=hotel',
];

interface Props {
  /** The tag being edited; null for a new tag. */
  tag: AppTag | null;
  /** New tag: its parent ("Add a sub-tag"). */
  initialParentId?: string | null;
  tags: readonly AppTag[];
  onSave: (draft: TagDraft) => void;
  onCancel: () => void;
  onDelete?: () => void;
  /** The confirmation of the deletion (what happens to the places and sub-tags); a generic one when absent. */
  deleteConfirmText?: string;
}

/**
 * Create or edit a tag (T-108): name, parent (sub-tags "Restaurant › Pizza"),
 * color from the spec palette, icon from the curated set (suggested from the
 * name for a new tag until the user picks one), linked OSM categories.
 */
export function TagEditor({ tag, initialParentId = null, tags, onSave, onCancel, onDelete, deleteConfirmText }: Props) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const byId = new Map(tags.map((x) => [x.id, x]));
  const [name, setName] = useState(tag?.name ?? '');
  // The label in the other language (fr ↔ en): filled from the dictionary until the user edits it.
  const other = tr.locale === 'fr' ? 'en' : 'fr';
  const stored = tag ? { name: tag.storedName ?? tag.name, ...(tag.labels && { labels: tag.labels }) } : null;
  const [otherName, setOtherName] = useState(stored ? tagLabel(stored, other) : '');
  const [otherTouched, setOtherTouched] = useState(!!tag);
  // Filled by the background translation (stock.ts): « translated automatically » until I change it.
  const data = useMaybeData();
  const autoOther = !!tag && (() => {
    try {
      return !!data?.store.tagLabelsAuto()[tag.id]?.[other];
    } catch {
      return false;
    }
  })();
  const [otherEdited, setOtherEdited] = useState(false);
  const [parentId, setParentId] = useState<string | null>(tag ? tag.parentId : initialParentId);
  const initial = tag ? { color: tag.color, icon: tag.icon } : suggestTagStyle('', tags, { parentId: initialParentId });
  const [color, setColor] = useState(initial.color);
  const [icon, setIcon] = useState<IconName>(initial.icon);
  const [picked, setPicked] = useState({ color: !!tag, icon: !!tag });
  const [osm, setOsm] = useState<string[]>(tag?.osmCategories ?? []);
  const [touched, setTouched] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const problem = validateTagName(name, parentId, tags, tag?.id);
  // Names that depend on the parent ("Grec" under "Snack" is a kebab).
  const parentConcept = (pid: string | null) => {
    const p = pid ? byId.get(pid) : undefined;
    return p ? conceptOf({ name: p.storedName ?? p.name, ...(p.labels && { labels: p.labels }) }) : null;
  };
  const onName = (v: string) => {
    setName(v);
    if (!otherTouched) setOtherName(autoLabels(v, tr.locale, parentConcept(parentId))[other] ?? '');
    if (!tag && (!picked.color || !picked.icon)) {
      const s = suggestTagStyle(v, tags, { parentId });
      if (!picked.color) setColor(s.color);
      if (!picked.icon) setIcon(s.icon);
    }
  };
  // A new tag's default color follows its parent (a shade of it) until the user picks one.
  const onParent = (id: string | null) => {
    setParentId(id);
    if (!tag && !picked.color) setColor(suggestTagStyle(name, tags, { parentId: id }).color);
  };
  const inPalette = (hex: string) => Object.values(PALETTE).some((p) => p.toUpperCase() === hex.toUpperCase());
  // Colors outside the palette offered next to it: a shade of the parent's color, and the current color.
  const shade = parentId ? suggestTagStyle(name, tags.filter((x) => x.id !== tag?.id), { parentId }).color.toUpperCase() : null;
  const extras: { hex: string; label: string; id: string }[] = [];
  if (shade && !inPalette(shade)) extras.push({ hex: shade, label: t('color.shade'), id: 'shade' });
  for (const hex of [tag?.color, color]) {
    if (hex && !inPalette(hex) && !extras.some((e) => e.hex === hex.toUpperCase())) extras.push({ hex: hex.toUpperCase(), label: t('color.custom'), id: 'custom' });
  }
  const submit = () => {
    setTouched(true);
    if (problem) return;
    const n = name.trim();
    // A new tag typed in the other language ("Ice cream" in French): it is its label in that language.
    const labels = !tag && !otherTouched && labelLang(n) === other ? autoLabels(n, tr.locale, parentConcept(parentId)) : { [tr.locale]: n, [other]: otherName.trim() };
    onSave({ name: n, labels, parentId, color, icon, osmCategories: osm });
  };
  const parents = parentOptions(tag?.id ?? null, tags).map((n) => n.tag);
  const osmList = [...new Set([...osm, ...OSM_CHOICES])];
  const preview = [parentId ? tagPath(parentId, byId) : null, name.trim() || t('tags.name')].filter(Boolean).join(PATH_SEPARATOR);

  return (
    <View testID="tag-editor">
      <View style={styles.previewRow}>
        <TagIcon icon={icon} color={color} size={44} />
        <Text style={[styles.preview, { color: c.text }]} maxFontSizeMultiplier={2} testID="tag-preview">
          {preview}
        </Text>
      </View>

      <SectionTitle>{t('tags.name')}</SectionTitle>
      <TextInput
        value={name}
        onChangeText={onName}
        onBlur={() => setTouched(true)}
        placeholder={t('tags.namePlaceholder')}
        placeholderTextColor={c.textMuted}
        maxLength={MAX_TAG_NAME + 10}
        style={[styles.input, { color: c.text, borderColor: touched && problem ? c.danger : c.border, backgroundColor: c.surface }]}
        accessibilityLabel={t('tags.name')}
        autoFocus={!tag}
        testID="tag-name"
      />
      {touched && problem && (
        <Text style={{ color: c.danger, marginTop: 4 }} maxFontSizeMultiplier={2} testID="tag-name-error">
          {t(`tags.error.${problem}`, { max: MAX_TAG_NAME })}
        </Text>
      )}

      <Text style={[styles.groupLabel, { color: c.textMuted, marginTop: 10 }]} maxFontSizeMultiplier={1.8}>
        {t('tags.nameIn', { lang: t(`tags.lang.${other}`) })}
      </Text>
      <TextInput
        value={otherName}
        onChangeText={(v) => {
          setOtherName(v);
          setOtherTouched(true);
          setOtherEdited(true);
        }}
        placeholderTextColor={c.textMuted}
        maxLength={MAX_TAG_NAME + 10}
        style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
        accessibilityLabel={t('tags.nameIn', { lang: t(`tags.lang.${other}`) })}
        testID="tag-name-other"
      />
      {autoOther && !otherEdited ? (
        <Text style={{ color: c.textMuted, fontSize: 12, marginTop: 4 }} maxFontSizeMultiplier={2} testID="tag-name-other-auto">
          {t('tags.autoTranslated')}
        </Text>
      ) : null}

      <SectionTitle>{t('tags.parent')}</SectionTitle>
      <TagPicker
        tags={parents}
        selected={parentId ? [parentId] : NO_TAGS}
        onToggle={(id) => onParent(id === parentId ? null : id)}
        chipTestID={(x) => `tag-parent-${x.name}`}
        testID="tag-parent-picker"
        leading={<Pill label={t('tags.noParent')} selected={parentId === null} onPress={() => onParent(null)} testID="tag-parent-none" />}
      />

      <SectionTitle>{t('tags.color')}</SectionTitle>
      <View style={styles.wrap} accessibilityRole="radiogroup">
        {extras.map((e) => {
          const on = color.toUpperCase() === e.hex;
          return (
            <Pressable
              key={e.hex}
              onPress={() => {
                setColor(e.hex);
                setPicked((p) => ({ ...p, color: true }));
              }}
              style={[styles.swatchRing, { borderColor: on ? c.text : 'transparent' }]}
              accessibilityRole="radio"
              aria-checked={on}
              accessibilityLabel={t('tags.colorA11y', { name: e.label })}
              testID={`tag-color-${e.id}`}
            >
              <View style={[styles.swatch, { backgroundColor: e.hex }]} />
            </Pressable>
          );
        })}
        {(Object.entries(PALETTE) as [keyof typeof PALETTE, string][]).map(([key, hex]) => {
          const on = color.toUpperCase() === hex.toUpperCase();
          return (
            <Pressable
              key={key}
              onPress={() => {
                setColor(hex);
                setPicked((p) => ({ ...p, color: true }));
              }}
              style={[styles.swatchRing, { borderColor: on ? c.text : 'transparent' }]}
              accessibilityRole="radio"
              aria-checked={on}
              accessibilityLabel={t('tags.colorA11y', { name: t(`color.${key}`) })}
              testID={`tag-color-${key}`}
            >
              <View style={[styles.swatch, { backgroundColor: hex }]} />
            </Pressable>
          );
        })}
      </View>

      <SectionTitle>{t('tags.icon')}</SectionTitle>
      {ICON_GROUPS.map((g) => (
        <View key={g.id} style={styles.iconGroup}>
          <Text style={[styles.groupLabel, { color: c.textMuted }]} maxFontSizeMultiplier={1.8}>
            {t(`iconGroup.${g.id}`)}
          </Text>
          <View style={styles.wrap}>
            {g.icons.map((ic) => {
              const on = ic === icon;
              return (
                <Pressable
                  key={ic}
                  onPress={() => {
                    setIcon(ic);
                    setPicked((p) => ({ ...p, icon: true }));
                  }}
                  style={[styles.iconCell, { borderColor: on ? c.text : c.border, backgroundColor: on ? c.selectedBg : c.surface }]}
                  accessibilityRole="radio"
                  aria-checked={on}
                  accessibilityLabel={t('tags.iconA11y', { name: ic })}
                  testID={`tag-icon-${ic}`}
                >
                  <TagIcon icon={ic} color={on ? color : '#94A3B8'} size={32} />
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}

      <SectionTitle>{t('tags.osm')}</SectionTitle>
      <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
        {t('tags.osmHint')}
      </Text>
      <View style={styles.wrap}>
        {osmList.map((k) => {
          const [key, value = ''] = k.split('=');
          const id = key ? categoryForTag(key, value) : null;
          return (
            <Pill
              key={k}
              label={id ? `${categoryLabel(id, tr)} · ${value}` : k}
              selected={osm.includes(k)}
              onPress={() => setOsm((list) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]))}
              testID={`tag-osm-${k}`}
            />
          );
        })}
      </View>

      <View style={[styles.wrap, { marginTop: 20 }]}>
        <Button label={tag ? t('tags.save') : t('tags.create')} onPress={submit} disabled={touched && !!problem} testID="tag-save" />
        <Button kind="secondary" label={t('common.cancel')} onPress={onCancel} testID="tag-cancel" />
      </View>
      {tag && onDelete && (
        <View style={{ marginTop: 16, gap: 8 }}>
          {confirmDelete ? (
            <>
              <Text style={{ color: c.text }} maxFontSizeMultiplier={2} testID="tag-delete-confirm-text">
                {deleteConfirmText ?? t('tags.confirmDeleteTop', { name: tag.name, count: 0 })}
              </Text>
              <View style={styles.wrap}>
                <Button kind="danger" label={t('tags.delete')} onPress={onDelete} testID="tag-confirm-delete" />
                <Button kind="secondary" label={t('common.cancel')} onPress={() => setConfirmDelete(false)} />
              </View>
            </>
          ) : (
            <View style={styles.wrap}>
              <Button kind="secondary" label={t('tags.delete')} onPress={() => setConfirmDelete(true)} testID="tag-delete" />
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 },
  preview: { fontSize: 20, fontWeight: '700', flexShrink: 1 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  swatchRing: { width: 44, height: 44, borderRadius: 22, borderWidth: 2.5, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 32, height: 32, borderRadius: 16 },
  iconGroup: { marginBottom: 8 },
  groupLabel: { fontSize: 12, fontWeight: '600', marginBottom: 4 },
  iconCell: { width: 48, height: 48, borderRadius: 12, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  hint: { fontSize: 13, marginBottom: 8 },
});
