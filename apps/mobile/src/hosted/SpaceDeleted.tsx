/**
 * A hosted guest whose folder the host deleted by hand (the server answers 410 `spaceDeleted`,
 * lib/Service/HostingService.php): « Votre espace a été supprimé par l'hébergeur », and the way
 * out, choosing another storage (Settings › Storage; what is on this device is then published there).
 * Asked when the app starts and every 10 minutes while it is open.
 */
import { useEffect, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n';
import { useStorage } from '../storage/StorageProvider';
import { spaceDeleted } from './spaceCheck';
import { isHosted } from './pending';

const EVERY_MS = 10 * 60_000;

export function SpaceDeletedBanner({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useI18n();
  const router = useRouter();
  const cur = useStorage().state.current;
  const [deleted, setDeleted] = useState(false);
  useEffect(() => {
    if (!isHosted(cur)) return setDeleted(false);
    let live = true;
    const check = () => void spaceDeleted(cur).then((d) => live && setDeleted(d));
    check();
    const id = setInterval(check, EVERY_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [cur]);
  if (!deleted) return null;
  return (
    <View style={[{ gap: 6 }, style]} testID="hosted-space-deleted">
      <Banner tone="warning">{t('hosted.spaceDeleted')}</Banner>
      <View style={{ alignSelf: 'flex-start' }}>
        <Button label={t('hosted.spaceDeletedMove')} onPress={() => router.push('/storage/setup')} testID="hosted-space-deleted-move" />
      </View>
    </View>
  );
}
