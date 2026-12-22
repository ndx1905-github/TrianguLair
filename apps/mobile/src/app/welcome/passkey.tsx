import { useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { Redirect, useRouter } from 'expo-router';

import { Banner, Button } from '../../components/ui';
import { defaultDeviceName } from '../../devices/local';
import type { Joined } from '../../devices/sessions';
import { Frame } from '../../firstLaunch/Frame';
import { useI18n } from '../../i18n';
import { useIdentity } from '../../identity/IdentityProvider';
import { PASSKEY_DEFAULT_DEPS, PasskeySignIn } from '../../identity/PasskeySignIn';
import { withNextcloudSession } from '../../ncKeys/deposit';
import { useNextcloud } from '../../nextcloud/state';
import { isMemoryOnly, reloadIntoMemoryOnly } from '../../session/memoryOnly';

/**
 * "Sign in with my passkey" on a new browser (identity/passkey.ts). First "Is this a public or shared
 * computer?" (rule 4, src/session/memoryOnly.ts): yes turns this tab into a memory-only session and
 * reloads the screen, so that nothing opened before (the secret store) is used; no goes on as usual.
 * On the Nextcloud app with someone logged in, the read address is the folder's public link and the
 * storage is that folder with the session (nothing to type, no credentials kept).
 */
export default function PasskeyEntry() {
  const { state, adoptJoined } = useIdentity();
  const { t } = useI18n();
  const router = useRouter();
  const nc = useNextcloud();
  const [joining, setJoining] = useState(false);
  const [answered, setAnswered] = useState(isMemoryOnly());
  if (state.kind === 'ready') return <Redirect href="/" />;
  const config = nc.config?.user ? nc.config : null;
  const location = config?.share?.readUrl ?? undefined;
  const join = async (j: Joined) => {
    setJoining(true);
    try {
      const joined = withNextcloudSession(j, config);
      await adoptJoined(joined, {
        deviceName: isMemoryOnly() ? t('ncKeys.device.public', { date: new Date().toLocaleDateString() }) : defaultDeviceName(),
        profileName: joined.profileName || config?.user?.displayName || '',
      });
      router.replace('/');
    } catch (e) {
      console.error('Could not store the new device', e);
      setJoining(false);
    }
  };
  const back = <Button kind="secondary" label={t('common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/welcome'))} testID="passkey-back" />;
  if (!answered) {
    return (
      <Frame title={t('ncKeys.ask.title')} lead={t('ncKeys.ask.leadPasskey')} testID="passkey-ask-public" actions={back}>
        <Frame.Note>{t('ncKeys.ask.publicHelp')}</Frame.Note>
        <Banner tone="warning">{t('ncKeys.public.warning')}</Banner>
        <Button
          label={t('ncKeys.ask.public')}
          // Reload: the stores of this page were opened before the answer.
          onPress={reloadIntoMemoryOnly}
          testID="passkey-public"
        />
        <Button kind="secondary" label={t('ncKeys.ask.private')} onPress={() => setAnswered(true)} testID="passkey-private" />
        <Frame.Note>{t('ncKeys.ask.privateHelp')}</Frame.Note>
      </Frame>
    );
  }
  return (
    <Frame title={t('passkey.signIn')} testID="welcome-passkey-screen" actions={back}>
      {joining ? <ActivityIndicator /> : <PasskeySignIn onJoined={(j) => void join(j)} location={location} deps={PASSKEY_DEFAULT_DEPS} />}
    </Frame>
  );
}
