/**
 * A hosted guest whose recovery kit is not saved: a reminder on the map that cannot be dismissed
 * (app/welcome/guest-kit.tsx). The guest's keys are only on this device; the server keeps none.
 * After a one-step join (a pre-accepted link), only once it is due (hosted/pending.ts
 * `guestKitLevel`: a place of mine, or a few days); until then Settings and What's new ask gently.
 */
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n';
import { useGuestKitLevel } from './useGuestKitLevel';

export function GuestKitBanner({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useI18n();
  const router = useRouter();
  if (useGuestKitLevel() !== 'strong') return null;
  return (
    <View style={[{ gap: 6 }, style]} testID="guest-kit-banner">
      <Banner tone="warning">{t('guestKit.banner')}</Banner>
      <View style={{ alignSelf: 'flex-start' }}>
        <Button label={t('guestKit.save')} onPress={() => router.push('/kit')} testID="guest-kit-banner-save" />
      </View>
    </View>
  );
}
