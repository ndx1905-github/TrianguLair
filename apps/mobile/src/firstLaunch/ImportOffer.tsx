/**
 * Import, offered when it is useful instead of during the first launch (UX audit, journey A):
 * on the map while I have no place ("Import from Mapstr, Google…" and the example places); Settings ›
 * Advanced › Import and export at any time.
 */
import { View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button } from '../components/ui';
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
