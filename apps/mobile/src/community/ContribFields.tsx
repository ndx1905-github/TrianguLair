/**
 * What a contributor says about a place of a community map, the same on the map's public page
 * (suggestions without an account), in moderation ("Edit then accept") and in the app:
 *
 * - `MapTagPicker`: the map's categories (the tags its places carry, with their colours and icons
 *   as on the map, most used first; a sub-tag shows as "Parent › Name"), several may be picked, plus
 *   « Autre » (a short free text: a new category the moderators map to one of the map's, or keep);
 * - `FavToggles`: coup de cœur / to test, mutually exclusive, both optional, with the pins' bubbles
 *   (red heart, "?");
 * - `StatusPicker`: open / temporarily closed / closed for good;
 * - `FavBubble` and `FavCounts`: the same bubbles next to a contributor's comment, and the counts on
 *   a place's card.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { CommunityFav, CommunityStatus, CommunityTag, GuestDetails } from '@triangulair/sync';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { FAVORITE_BUBBLE, ICON_HALO } from '../pins/pinSvg';
import { TagIcon } from '../components/TagIcon';
import { Segmented } from '../components/ui';

/** « Autre »: the longest new category (@triangulair/sync MAX_GUEST_OTHER_CHARS). */
export const OTHER_MAX = 40;
const UNTAGGED = '#6B7280';

export type TagRef = { name: string; parent?: string };

const key = (t: { name: string }) => t.name.trim().toLowerCase();
export const tagLabel = (t: { name: string; parent?: string }): string => (t.parent ? `${t.parent} › ${t.name}` : t.name);

export function MapTagPicker({
  tags,
  selected,
  onChange,
  other,
  onOther,
  required = false,
  testID = 'contrib-tags',
}: {
  /** The map's tags, most used first (`communityTagsByUse`). */
  tags: readonly CommunityTag[];
  selected: readonly TagRef[];
  onChange: (next: TagRef[]) => void;
  /** « Autre » (null: not offered). */
  other?: string | null;
  onOther?: (v: string | null) => void;
  required?: boolean;
  testID?: string;
}) {
  const c = useUiColors();
  const { t } = useI18n();
  const on = new Set(selected.map(key));
  const otherOn = other !== undefined && other !== null;
  const toggle = (tag: CommunityTag) =>
    onChange(on.has(key(tag)) ? selected.filter((x) => key(x) !== key(tag)) : [...selected, { name: tag.name, ...(tag.parent && { parent: tag.parent }) }]);
  return (
    <View style={{ gap: 6 }} testID={testID}>
      <Text style={{ color: c.textMuted, fontSize: 13, fontWeight: '600' }} maxFontSizeMultiplier={2}>
        {required ? t('contrib.categoryRequired') : t('contrib.category')}
      </Text>
      {tags.length === 0 && onOther ? (
        <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2}>
          {t('contrib.noTags')}
        </Text>
      ) : null}
      <View style={styles.wrap}>
        {tags.map((tag) => {
          const sel = on.has(key(tag));
          return (
            <Pressable
              key={key(tag)}
              onPress={() => toggle(tag)}
              style={[styles.chip, { borderColor: sel ? (tag.color ?? c.accent) : c.border, backgroundColor: sel ? c.selectedBg : c.surface }]}
              accessibilityRole="checkbox"
              aria-checked={sel}
              accessibilityLabel={tagLabel(tag)}
              testID={`${testID}-${tag.name}`}
            >
              <TagIcon icon={tag.icon ?? null} color={tag.color ?? UNTAGGED} size={20} />
              <Text style={{ color: c.text, fontSize: 14, fontWeight: sel ? '700' : '500' }} maxFontSizeMultiplier={2}>
                {tagLabel(tag)}
              </Text>
            </Pressable>
          );
        })}
        {onOther && (
          <Pressable
            onPress={() => onOther(otherOn ? null : '')}
            style={[styles.chip, { borderColor: otherOn ? c.accent : c.border, backgroundColor: otherOn ? c.selectedBg : c.surface }]}
            accessibilityRole="checkbox"
            aria-checked={otherOn}
            testID={`${testID}-other`}
          >
            <Text style={{ color: c.text, fontSize: 14, fontWeight: otherOn ? '700' : '500' }} maxFontSizeMultiplier={2}>
              {t('contrib.other')}
            </Text>
          </Pressable>
        )}
      </View>
      {otherOn && onOther && (
        <TextInput
          value={other ?? ''}
          onChangeText={(v) => onOther(v.slice(0, OTHER_MAX))}
          placeholder={t('contrib.otherField')}
          placeholderTextColor={c.textMuted}
          maxLength={OTHER_MAX}
          accessibilityLabel={t('contrib.otherField')}
          style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
          testID={`${testID}-other-input`}
        />
      )}
    </View>
  );
}

/** The details of a suggestion as the forms hold them, and back. */
export function detailsOf(f: { tags: TagRef[]; other: string | null; fav: CommunityFav | null; status: CommunityStatus | null; osm?: string | undefined; cat?: string | undefined }): GuestDetails | null {
  const other = f.other?.trim() ?? '';
  const x: GuestDetails = {
    ...(f.tags.length && { tags: f.tags }),
    ...(other && { other }),
    ...(f.fav && { fav: f.fav }),
    ...(f.status && { status: f.status }),
    ...(f.osm && { osm: f.osm }),
    ...(f.cat && { cat: f.cat }),
  };
  return Object.keys(x).length ? x : null;
}

/** The pins' status bubble: a red heart (coup de cœur) or a "?" (to test), white with a dark ring. */
export function FavBubble({ fav, size = 18 }: { fav: CommunityFav; size?: number }) {
  return (
    <View
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: FAVORITE_BUBBLE.fill, borderWidth: 1, borderColor: ICON_HALO, alignItems: 'center', justifyContent: 'center' }}
      accessible={false}
      testID={`fav-bubble-${fav}`}
    >
      <Text style={{ color: fav === 'love' ? FAVORITE_BUBBLE.mark : ICON_HALO, fontSize: size * 0.62, fontWeight: '800', lineHeight: size * 0.8 }} maxFontSizeMultiplier={1}>
        {fav === 'love' ? '♥' : '?'}
      </Text>
    </View>
  );
}

export function FavToggles({ value, onChange, testID = 'contrib-fav' }: { value: CommunityFav | null; onChange: (v: CommunityFav | null) => void; testID?: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  return (
    <View style={styles.wrap} testID={testID}>
      {(['love', 'try'] as const).map((f) => {
        const on = value === f;
        return (
          <Pressable
            key={f}
            onPress={() => onChange(on ? null : f)}
            style={[styles.chip, { borderColor: on ? (f === 'love' ? FAVORITE_BUBBLE.mark : c.accent) : c.border, backgroundColor: on ? c.selectedBg : c.surface }]}
            accessibilityRole="switch"
            aria-checked={on}
            accessibilityLabel={t(`contrib.${f}`)}
            testID={`${testID}-${f}`}
          >
            <FavBubble fav={f} />
            <Text style={{ color: c.text, fontSize: 14, fontWeight: on ? '700' : '500' }} maxFontSizeMultiplier={2}>
              {t(`contrib.${f}`)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function StatusPicker({ value, onChange, testID = 'contrib-status' }: { value: CommunityStatus | null; onChange: (v: CommunityStatus | null) => void; testID?: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: c.textMuted, fontSize: 13, fontWeight: '600' }} maxFontSizeMultiplier={2}>
        {t('contrib.statusTitle')}
      </Text>
      <Segmented
        options={[
          { value: 'open' as const, label: t('contrib.status.open') },
          { value: 'temp' as const, label: t('contrib.status.temp') },
          { value: 'closed' as const, label: t('contrib.status.closed') },
        ]}
        value={value ?? 'open'}
        onChange={(v) => onChange(v === 'open' ? null : v)}
        testID={testID}
      />
    </View>
  );
}

/** "♥ 2 · ? 1" on a place's card: how many contributors said coup de cœur / to test. */
export function FavCounts({ favs, testID = 'contrib-favs' }: { favs: { love: number; try: number }; testID?: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  if (!favs.love && !favs.try) return null;
  return (
    <View style={styles.wrap} testID={testID}>
      {(['love', 'try'] as const)
        .filter((f) => favs[f] > 0)
        .map((f) => (
          <View key={f} style={styles.count} accessible accessibilityLabel={t(`contrib.${f}Count`, { count: favs[f] })} testID={`${testID}-${f}`}>
            <FavBubble fav={f} />
            <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }} maxFontSizeMultiplier={2}>
              {t(`contrib.${f}Count`, { count: favs[f] })}
            </Text>
          </View>
        ))}
    </View>
  );
}

/** "More details": folded by default, opens once. */
export function MoreDetails({ children, open: openAtFirst = false, testID = 'contrib-more' }: { children: React.ReactNode; open?: boolean; testID?: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  const [open, setOpen] = useState(openAtFirst);
  if (open) return <View style={{ gap: 10 }}>{children}</View>;
  return (
    <Pressable onPress={() => setOpen(true)} accessibilityRole="button" aria-expanded={false} hitSlop={8} style={{ minHeight: 32, justifyContent: 'center', alignSelf: 'flex-start' }} testID={testID}>
      <Text style={{ color: c.accent, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
        {t('contrib.more')}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, minHeight: 34, borderRadius: 999, borderWidth: 1.5 },
  count: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15 },
});
