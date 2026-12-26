/**
 * Import, offered when it is useful instead of during the first launch (UX audit, journey A):
 * on the map while a new account has no place (never for an account that has places elsewhere:
 * emptyOffer.ts) ("Import from Mapstr, Google…" and the example places); Settings ›
 * Advanced › Import and export at any time.
 */
import { ActivityIndicator, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button } from '../components/ui';
import { useMaybeData } from '../data/DataProvider';
import { useIdentity } from '../identity/IdentityProvider';
import { dismissEmptyOffer } from './emptyOffer';
import { useUiColors } from '../hooks/useUiColors';
import { requestExamples } from '../data/useExamples';
import { useI18n } from '../i18n';
import { Muted } from '../storage/components';

/**
 * Under "No places yet": import a file, or try the app with the example places (on this device
 * only). Always dismissable: "Later" puts it away for good (Settings › Import and export stays).
 */
export function EmptyPlacesOffer() {
  const { t } = useI18n();
  const router = useRouter();
  const data = useMaybeData();
  const { state } = useIdentity();
  const owner = state.kind === 'ready' ? state.record.owner : null;
  return (
    <View style={{ gap: 8, alignItems: 'center' }} testID="empty-import-offer">
      <Button label={t('onboarding.import.from')} onPress={() => router.push('/import')} testID="empty-import" />
      <Button kind="secondary" label={t('importStep.examples')} onPress={() => requestExamples(data, t)} testID="empty-examples" />
      <Muted>{t('importStep.examplesHelp')}</Muted>
      <Button kind="secondary" label={t('emptyOffer.later')} onPress={() => dismissEmptyOffer(owner)} testID="empty-later" />
      <Muted testID="empty-later-note">{t('emptyOffer.laterNote')}</Muted>
    </View>
  );
}

/** An account whose places are still on their way (first sync pass): neither import nor examples. */
export function PlacesLoading() {
  const { t } = useI18n();
  const c = useUiColors();
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' }} testID="empty-loading">
      <ActivityIndicator color={c.accent} />
      <Muted>{t('emptyOffer.loading')}</Muted>
    </View>
  );
}
