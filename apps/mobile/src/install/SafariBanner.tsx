/**
 * Set up in a Safari tab on an iPhone or iPad (before 0.9.0-beta.71, or « Continuer dans Safari »):
 * that tab's storage is not the Home Screen app's, and Safari may erase a site's data after 7 days
 * without a visit. A reminder on the map, which stays: « Pour ne rien perdre, installez l'app »,
 * and « Transférer vers l'app installée », the usual adding of a device (this tab approves the
 * installed app, which pastes the codes; the digits are checked on both screens).
 */
import { useState } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n';
import { useMaybeIdentityState } from '../identity/IdentityProvider';
import { currentBrowser } from '../links/iosLinks';
import { installAdvice, platformOf } from './platform';

export function SafariInstallBanner({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useI18n();
  const router = useRouter();
  const id = useMaybeIdentityState();
  const [show] = useState(() => Platform.OS === 'web' && installAdvice(platformOf(currentBrowser())) === 'install-first');
  if (!show || id?.kind !== 'ready') return null;
  return (
    <View style={[{ gap: 6 }, style]} testID="safari-install-banner">
      <Banner tone="warning">{t('install.safariBanner')}</Banner>
      <View style={{ alignSelf: 'flex-start' }}>
        <Button label={t('install.transfer')} onPress={() => router.push('/devices/add')} testID="safari-install-transfer" />
      </View>
    </View>
  );
}
