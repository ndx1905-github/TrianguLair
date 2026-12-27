/**
 * A hosted guest's recovery kit, right after accepting the invitation (src/hosted, "Keys kept in
 * Nextcloud" rule 3): a guest has no Nextcloud account, so the server never keeps their keys, and
 * losing this device (or this browser's data) loses everything. The kit step is here, on this
 * screen (identity/KitSave.tsx: « Enregistrer » or « Je l'ai notée », then « Continuer » opens the
 * map); "Later" is possible only after confirming, and the reminder then stays on the map until the
 * kit is saved (GuestKitBanner).
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../../components/ui';
import { Frame } from '../../firstLaunch/Frame';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { useIdentity } from '../../identity/IdentityProvider';
import { KitSave, usePendingPhrase } from '../../identity/KitSave';
import { useStorage } from '../../storage/StorageProvider';

export default function GuestKit() {
  const { t } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const { state, saveKit } = useIdentity();
  const [phrase] = usePendingPhrase();
  const storage = useStorage();
  const [confirmLater, setConfirmLater] = useState(false);
  // The kit names my storage's address: wait (a little) for the hosted space to be connected.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setWaited(true), 10_000);
    return () => clearTimeout(id);
  }, []);
  if (state.kind !== 'ready' || phrase === undefined) return <ActivityIndicator color={c.accent} style={{ flex: 1 }} />;
  const next = () => router.replace('/');
  if (!state.kitPending || !phrase) {
    return (
      <Frame title={t('guestKit.savedTitle')} testID="guest-kit-saved">
        <Banner>{t('guestKit.saved')}</Banner>
        <Button label={t('common.continue')} onPress={next} testID="guest-kit-continue" />
      </Frame>
    );
  }
  const connected = !!storage.state.current || waited;
  const later = confirmLater ? (
    <View style={{ gap: 8 }} testID="guest-kit-confirm">
      <Banner tone="warning">{t('guestKit.laterConfirm')}</Banner>
      <Button kind="danger" label={t('guestKit.laterYes')} onPress={next} testID="guest-kit-later-yes" />
      <Button kind="secondary" label={t('guestKit.laterNo')} onPress={() => setConfirmLater(false)} testID="guest-kit-later-no" />
    </View>
  ) : (
    <Button kind="secondary" label={t('guestKit.later')} onPress={() => setConfirmLater(true)} testID="guest-kit-later" />
  );
  if (!connected) {
    return (
      <Frame title={t('guestKit.title')} lead={t('guestKit.lead')} testID="guest-kit">
        <View style={{ alignItems: 'center', gap: 6 }}>
          <ActivityIndicator color={c.accent} />
          <Frame.Note>{t('guestKit.connecting')}</Frame.Note>
        </View>
        {later}
      </Frame>
    );
  }
  return (
    <KitSave
      phrase={phrase}
      title={t('guestKit.title')}
      lead={t('guestKit.lead')}
      top={
        <View testID="guest-kit">
          <Banner tone="warning" testID="guest-kit-warning">
            {t('guestKit.warning')}
          </Banner>
        </View>
      }
      bottom={later}
      onContinue={async () => {
        await saveKit();
        next();
      }}
    />
  );
}
