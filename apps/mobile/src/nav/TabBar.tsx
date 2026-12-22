/**
 * The bottom tab bar (Map, Places, Friends & lists, What's new, Settings), on the five tab routes
 * only (nav/tabs.ts). Same code on the web (PWA: it sits above the iPhone home indicator with the
 * bottom safe area) and in the native apps. What's new shows its unseen count; Settings, a dot
 * while the recovery kit is due (identity/protect.ts).
 */
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMaybeData } from '../data/DataProvider';
import { getSetting } from '../data/deviceSettings';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { protectState } from '../identity/protect';
import { useMaybeSync } from '../sync/SyncProvider';
import { TABS, badgeText, tabForPath, tabMove, type TabKey } from './tabs';

/** Height of the bar without the bottom safe area (icon + label, 44 pt touch targets and more). */
export const TAB_BAR_HEIGHT = 56;

/** The tab of the current route when the bar is shown, else null (onboarding, other screens). */
export function useShownTab(): TabKey | null {
  const pathname = usePathname();
  const identity = useIdentity().state;
  const tab = tabForPath(pathname);
  if (identity.kind !== 'ready' || identity.onboarding !== 'done') return null;
  return tab;
}

export function TabBar({ current }: { current: TabKey }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const sync = useMaybeSync();
  const data = useMaybeData();
  const identity = useIdentity().state;
  const unseen = sync?.snapshot?.unseen ?? 0;

  const myPlaces = useMemo(() => (data ? data.repo.queryPlaces({ source: 'mine', limit: 5000 }).length : 0), [data, data?.version]);
  const reminder =
    identity.kind === 'ready' &&
    protectState({
      kitSaved: !identity.kitPending,
      myPlaces,
      createdAt: identity.record.createdAt,
      now: Date.now(),
      snoozedAt: Number(getSetting('protect-snoozed')) || null,
    }) !== 'none';

  const go = (target: TabKey) => {
    const move = tabMove(current, target);
    if (move.kind === 'none') return;
    if (move.kind === 'toMap') {
      if (router.canDismiss()) router.dismissAll();
      else router.replace('/');
    } else if (move.kind === 'push') router.push(move.href);
    else router.replace(move.href);
  };

  return (
    <View
      style={[styles.bar, { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right, backgroundColor: c.surface, borderColor: c.border }]}
      accessibilityRole="tablist"
      accessibilityLabel={t('tab.a11y')}
      testID="tab-bar"
    >
      {TABS.map((tab) => {
        const selected = tab.key === current;
        const label = t(tab.label);
        const badge = tab.key === 'whatsnew' ? badgeText(unseen) : null;
        const dot = tab.key === 'settings' && reminder;
        const a11y = badge ? t('tab.badgeA11y', { label, count: unseen }) : dot ? t('tab.settingsReminderA11y') : label;
        const color = selected ? c.accent : c.textMuted;
        return (
          <Pressable
            key={tab.key}
            onPress={() => go(tab.key)}
            style={styles.tab}
            accessibilityRole="tab"
            aria-selected={selected}
            accessibilityLabel={a11y}
            testID={`tab-${tab.key}`}
          >
            <View>
              <Text style={[styles.icon, { color }]} maxFontSizeMultiplier={1.3}>
                {tab.icon}
              </Text>
              {badge && (
                <View style={[styles.badge, { backgroundColor: c.accent, borderColor: c.surface }]} testID="whatsnew-badge">
                  <Text style={styles.badgeText} maxFontSizeMultiplier={1.2}>
                    {badge}
                  </Text>
                </View>
              )}
              {dot && <View style={[styles.dot, { backgroundColor: c.warning, borderColor: c.surface }]} testID="settings-badge" />}
            </View>
            <Text style={[styles.label, { color, fontWeight: selected ? '700' : '500' }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, minHeight: TAB_BAR_HEIGHT, alignItems: 'center', justifyContent: 'center', paddingTop: 6, paddingBottom: 4, paddingHorizontal: 2, gap: 2 },
  icon: { fontSize: 20, lineHeight: 24, textAlign: 'center' },
  label: { fontSize: 11, textAlign: 'center' },
  badge: { position: 'absolute', top: -4, left: 14, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  dot: { position: 'absolute', top: -2, right: -6, width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
});
