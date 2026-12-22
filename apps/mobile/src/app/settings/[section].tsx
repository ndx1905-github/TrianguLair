/**
 * One settings section's page (/settings/account, /settings/storage…: settings/sections.ts). An
 * unknown section goes back to the settings home.
 */
import { ScrollView, StyleSheet, View } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DataGate } from '../../components/DataGate';
import { ScreenHeader } from '../../components/ScreenHeader';
import { useLayout } from '../../hooks/useLayout';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { SettingsSectionPage } from '../../settings/SettingsSections';
import { isSettingsSection, type SettingsSectionId } from '../../settings/sections';

function SectionScreen({ id }: { id: SettingsSectionId }) {
  const c = useUiColors();
  const insets = useSafeAreaInsets();
  const { gutter } = useLayout();
  const router = useRouter();
  const { t } = useI18n();
  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <ScreenHeader title={t(`settings.section.${id}`)} onBack={() => (router.canGoBack() ? router.back() : router.replace('/settings'))} />
      <ScrollView
        contentContainerStyle={{ paddingLeft: gutter + insets.left, paddingRight: gutter + insets.right, paddingTop: 8, paddingBottom: insets.bottom + 32, alignItems: 'center' }}
        keyboardShouldPersistTaps="handled"
        testID={`settings-page-${id}`}
      >
        <View style={styles.column}>
          <SettingsSectionPage id={id} />
        </View>
      </ScrollView>
    </View>
  );
}

export default function SettingsSectionRoute() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  if (!isSettingsSection(section)) return <Redirect href="/settings" />;
  return (
    <DataGate>
      <SectionScreen id={section} />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: 640, gap: 16 },
});
