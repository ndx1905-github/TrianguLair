import { useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { Redirect, useRouter } from 'expo-router';

import { Button } from '../../components/ui';
import { defaultDeviceName } from '../../devices/local';
import type { Joined } from '../../devices/sessions';
import { Frame } from '../../firstLaunch/Frame';
import { useI18n } from '../../i18n';
import { useIdentity } from '../../identity/IdentityProvider';
import { PasskeySignIn } from '../../identity/PasskeySignIn';

/** "Sign in with my passkey" on a new browser (identity/passkey.ts): the read address, then the passkey. */
export default function PasskeyEntry() {
  const { state, adoptJoined } = useIdentity();
  const { t } = useI18n();
  const router = useRouter();
  const [joining, setJoining] = useState(false);
  if (state.kind === 'ready') return <Redirect href="/" />;
  const join = async (j: Joined) => {
    setJoining(true);
    try {
      await adoptJoined(j, { deviceName: defaultDeviceName(), profileName: j.profileName });
      router.replace('/');
    } catch (e) {
      console.error('Could not store the new device', e);
      setJoining(false);
    }
  };
  return (
    <Frame
      title={t('passkey.signIn')}
      testID="welcome-passkey-screen"
      actions={<Button kind="secondary" label={t('common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/welcome'))} testID="passkey-back" />}
    >
      {joining ? <ActivityIndicator /> : <PasskeySignIn onJoined={(j) => void join(j)} />}
    </Frame>
  );
}
