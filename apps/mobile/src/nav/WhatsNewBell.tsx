/**
 * The map's What's new bell, next to the search field: shown only while something waits for me
 * (entries to handle, seen or not, and unseen news: sync/useWhatsNewCount.ts), with their count
 * (nav/tabs.ts `bellBadge`); a tap opens What's new. Friend requests also stay as banners on the
 * map until answered (contacts/FriendRequestBanner.tsx).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useWhatsNewCount } from '../sync/useWhatsNewCount';
import { NavIcon } from './icons';
import { bellBadge } from './tabs';

export function WhatsNewBell() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const unseen = useWhatsNewCount();
  const badge = bellBadge(unseen);
  if (!badge) return null;
  return (
    <Pressable
      onPress={() => router.push('/whatsnew')}
      style={({ pressed }) => [styles.bell, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
      accessibilityRole="button"
      accessibilityLabel={t('bell.a11y', { count: unseen })}
      testID="whatsnew-bell"
    >
      <NavIcon name="bell" color={c.accent} size={22} />
      <View style={[styles.badge, { backgroundColor: c.accent, borderColor: c.surface }]}>
        <Text style={styles.badgeText} maxFontSizeMultiplier={1.2} testID="whatsnew-badge">
          {badge}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bell: { width: 44, height: 44, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -4, right: -6, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
});
