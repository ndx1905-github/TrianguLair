/**
 * The settings home (UX audit, F): seven sections on one screen (settings/sections.ts), each opening
 * its page (/settings/<id>, app/settings/[section].tsx), and a line at the top while the recovery
 * kit is not saved. A tab of the dock (nav/tabs.ts).
 */
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DataGate } from '../../components/DataGate';
import { ScreenHeader } from '../../components/ScreenHeader';
import { useLayout } from '../../hooks/useLayout';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { useReadyIdentity } from '../../identity/IdentityProvider';
import { useGuestKitLevel } from '../../hosted/useGuestKitLevel';
import { SECTION_ICONS, SETTINGS_SECTIONS } from '../../settings/sections';

function SettingsHome() {
  const c = useUiColors();
  const insets = useSafeAreaInsets();
  const { gutter } = useLayout();
  const router = useRouter();
  const { t } = useI18n();
  const identity = useReadyIdentity();
  // A hosted guest (no account on that server): the one line on why the kit matters.
  const guestKit = useGuestKitLevel() !== 'none';

  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <ScreenHeader title={t('settings.title')} />
      <ScrollView
        contentContainerStyle={{ paddingLeft: gutter + insets.left, paddingRight: gutter + insets.right, paddingTop: 12, paddingBottom: insets.bottom + 24, alignItems: 'center' }}
        testID="settings"
      >
        <View style={styles.column}>
          {(identity.kitPending || identity.kitUnverified) && (
            <Pressable
              onPress={() => router.push('/kit')}
              style={[styles.row, { backgroundColor: c.warningBg, borderColor: c.warning }]}
              accessibilityRole="button"
              testID={identity.kitPending ? 'settings-kit-reminder' : 'settings-kit-verify'}
            >
              <Text style={[styles.icon, { color: c.warning }]} maxFontSizeMultiplier={1.5}>
                ⚠
              </Text>
              <View style={styles.body}>
                <Text style={[styles.title, { color: c.text }]} maxFontSizeMultiplier={2}>
                  {identity.kitPending ? (guestKit ? t('guestKit.todo') : t('settings.kitReminder')) : t('kit.verify')}
                </Text>
                <Text style={[styles.help, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                  {identity.kitPending ? (guestKit ? t('guestKit.why') : t('settings.kitReminderHelp')) : t('kit.verifyHelp')}
                </Text>
              </View>
              <Text style={[styles.chevron, { color: c.textMuted }]}>›</Text>
            </Pressable>
          )}
          {SETTINGS_SECTIONS.map((id) => (
            <Pressable
              key={id}
              onPress={() => router.push(`/settings/${id}` as Href)}
              style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.surfaceAlt : c.surface, borderColor: c.border }]}
              accessibilityRole="button"
              accessibilityHint={t(`settings.section.${id}Help`)}
              testID={`settings-section-${id}`}
            >
              <Text style={[styles.icon, { color: c.accent }]} maxFontSizeMultiplier={1.5}>
                {SECTION_ICONS[id]}
              </Text>
              <View style={styles.body}>
                <Text style={[styles.title, { color: c.text }]} maxFontSizeMultiplier={2}>
                  {t(`settings.section.${id}`)}
                </Text>
                <Text style={[styles.help, { color: c.textMuted }]} numberOfLines={2} maxFontSizeMultiplier={2}>
                  {t(`settings.section.${id}Help`)}
                </Text>
              </View>
              <Text style={[styles.chevron, { color: c.textMuted }]}>›</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

export default function SettingsRoute() {
  return (
    <DataGate>
      <SettingsHome />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: 640, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  icon: { fontSize: 22, width: 28, textAlign: 'center' },
  body: { flex: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '700' },
  help: { fontSize: 13 },
  chevron: { fontSize: 22 },
});
