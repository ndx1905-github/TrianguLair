/**
 * Import, offered when it is useful instead of during the first launch (UX audit, journey A):
 * under the empty list ("Import from Mapstr, Google…" and the example places), and in Settings.
 */
import { View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button, SectionTitle } from '../components/ui';
import { useMaybeData } from '../data/DataProvider';
import { requestExamples } from '../data/useExamples';
import { useI18n } from '../i18n';
import { Muted } from '../storage/components';

/** Under "No places yet": import a file, or try the app with the example places (on this device only). */
export function EmptyPlacesOffer() {
  const { t } = useI18n();
  const router = useRouter();
  const data = useMaybeData();
  return (
    <View style={{ gap: 8, alignItems: 'center' }} testID="empty-import-offer">
      <Button label={t('onboarding.import.from')} onPress={() => router.push('/import')} testID="empty-import" />
      <Button kind="secondary" label={t('importStep.examples')} onPress={() => requestExamples(data, t)} testID="empty-examples" />
      <Muted>{t('importStep.examplesHelp')}</Muted>
    </View>
  );
}

/** Settings: the same import, at any time. */
export function ImportSettingsSection() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <View style={{ gap: 10 }} testID="settings-import-section">
      <SectionTitle>{t('onboarding.import.title')}</SectionTitle>
      <Muted>{t('importStep.lead')}</Muted>
      <Button kind="secondary" label={t('onboarding.import.from')} onPress={() => router.push('/import')} testID="settings-import" />
    </View>
  );
}
