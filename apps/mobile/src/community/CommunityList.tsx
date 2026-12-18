/**
 * The community maps I follow, contribute to or created (spec "Community maps"), as rows: name,
 * my role, places and contributors; a tap opens the map's screen. Shown on the friends screen
 * (with friends and followed lists) and on the community maps screen.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import type { CommunityInfo } from '@triangulair/sync';

import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { FriendDot } from '../sync/FriendsPicker';
import { useFriendColors } from '../sync/friendColors';
import { useSync } from '../sync/SyncProvider';

/** My community maps (redrawn after each pass and each edit). */
export function useCommunities(): CommunityInfo[] {
  const sync = useSync();
  useData(); // redraw when the data changes
  void sync.snapshot;
  return sync.controller()?.communities() ?? [];
}

export function communityMeta(t: (k: string, p?: Record<string, string | number>) => string, m: CommunityInfo): string {
  return [t(`community.role.${m.role}`), t('filters.places', { count: m.places }), t('community.members', { count: m.members }), m.hidden ? t('community.hidden') : null].filter(Boolean).join(' · ');
}

export function CommunityRow({ m }: { m: CommunityInfo }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const colorOf = useFriendColors();
  const name = m.name || t('community.unnamed');
  return (
    <Pressable
      onPress={() => router.push(`/community/${encodeURIComponent(m.id)}` as Href)}
      style={({ pressed }) => [styles.row, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface, opacity: m.hidden ? 0.7 : 1 }]}
      accessibilityRole="button"
      accessibilityLabel={t('community.asSource', { name })}
      testID={`community-row-${name}`}
    >
      <View style={[styles.mark, { borderColor: colorOf(m.id) }]}>
        <FriendDot color={colorOf(m.id)} size={10} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }} maxFontSizeMultiplier={2}>
          {name}
        </Text>
        <Text style={{ color: m.gone ? c.warning : c.textMuted, fontSize: 13, marginTop: 2 }} maxFontSizeMultiplier={2}>
          {m.gone ? t('community.gone') : communityMeta(t, m)}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 1 },
  mark: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
