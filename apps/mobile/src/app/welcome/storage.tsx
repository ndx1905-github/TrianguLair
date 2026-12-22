import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button } from '../../components/ui';
import { Frame } from '../../firstLaunch/Frame';
import { stepOf } from '../../firstLaunch/steps';
import { useOnboardingGuard } from '../../firstLaunch/useOnboardingGuard';
import { rememberFirstMapLocate } from '../../firstLaunch/firstMapLocate';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { useIdentity } from '../../identity/IdentityProvider';
import { NextcloudQuick } from '../../storage/NextcloudQuick';

/**
 * "Where to keep your places?" (UX audit, journey A, step 3): part of the account creation.
 * Nextcloud is the main path: one address, "Connect", allow access in Nextcloud; the folder, its
 * read-only public link, the test and the certificate follow by themselves. "Later" keeps the
 * places on this device (Settings › Storage at any time). Other storages (WebDAV, S3, SFTP,
 * HTTPS…) are one discreet link away, in the full wizard.
 */
export default function StorageStep() {
  const guard = useOnboardingGuard('storage');
  const { t } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const { setOnboarding } = useIdentity();
  const [connected, setConnected] = useState(false);
  if (guard) return guard;

  const done = (then?: '/storage/setup') => {
    rememberFirstMapLocate();
    setOnboarding('done');
    router.replace('/');
    if (then) setTimeout(() => router.push({ pathname: then, params: { return: '/' } }), 0);
  };

  return (
    <Frame
      title={t('onboarding.storage.title')}
      lead={connected ? undefined : t('onboarding.storage.lead')}
      step={stepOf('storage')}
      testID="welcome-storage"
      actions={
        connected ? (
          <Button label={t('common.continue')} onPress={() => done()} testID="storage-step-continue" />
        ) : (
          <Button kind="secondary" label={t('onboarding.storage.later')} onPress={() => done()} testID="storage-step-later" />
        )
      }
    >
      <NextcloudQuick onDone={() => setConnected(true)} />
      {!connected && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Pressable onPress={() => done('/storage/setup')} accessibilityRole="link" hitSlop={8} testID="storage-step-other">
            <Text style={{ color: c.accent, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
              {t('onboarding.storage.other')}
            </Text>
          </Pressable>
        </View>
      )}
    </Frame>
  );
}
