/**
 * A hosted guest whose recovery kit is not saved: a reminder on the map that cannot be dismissed
 * (app/welcome/guest-kit.tsx). The guest's keys are only on this device; the server keeps none.
 */
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { useStorage } from '../storage/StorageProvider';
import { guestKitReminder, isHosted } from './pending';

export function GuestKitBanner({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useI18n();
  const router = useRouter();
  const { state } = useIdentity();
  const storage = useStorage();
  if (state.kind !== 'ready' || !guestKitReminder({ hosted: isHosted(storage.state.current), kitPending: state.kitPending })) return null;
  return (
    <View style={[{ gap: 6 }, style]} testID="guest-kit-banner">
      <Banner tone="warning">{t('guestKit.banner')}</Banner>
      <View style={{ alignSelf: 'flex-start' }}>
        <Button label={t('guestKit.save')} onPress={() => router.push('/kit')} testID="guest-kit-banner-save" />
      </View>
    </View>
  );
}
