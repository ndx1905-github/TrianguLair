/**
 * "Open full screen on this computer" (src/nextcloud/install.ts): the standalone app, opened from
 * the page inside Nextcloud, gets its own app password (Login Flow v2, one click on the Nextcloud
 * page that opens) and then works without the Nextcloud page or session; then the browser is asked
 * to install it as an app.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { Frame } from '../firstLaunch/Frame';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { fetchNextcloudConfig } from '../nextcloud/config';
import { computerStorageConfig, currentInstallWay, promptInstall, standaloneReady, subscribeInstall } from '../nextcloud/install';
import { useNextcloud } from '../nextcloud/state';
import { useStorage } from '../storage/StorageProvider';
import { NextcloudError, startLoginFlow, waitForLogin } from '../storage/nextcloud';

type Phase = { k: 'idle' } | { k: 'login'; url: string | null } | { k: 'error'; error: string };

export default function Computer() {
  const { t } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const nc = useNextcloud();
  const identity = useIdentity();
  const storage = useStorage();
  const [phase, setPhase] = useState<Phase>({ k: 'idle' });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const way = useSyncExternalStore(subscribeInstall, currentInstallWay, currentInstallWay);

  if (!nc.urls || (identity.state.kind === 'ready' && !storage.loaded) || (identity.state.kind !== 'ready' && identity.state.kind !== 'none' && identity.state.kind !== 'error')) return <ActivityIndicator color={c.accent} style={{ flex: 1 }} />;
  const urls = nc.urls;
  if (identity.state.kind !== 'ready') {
    return (
      <Frame title={t('computer.title')} testID="computer-screen">
        <Banner testID="computer-no-identity">{t('computer.noIdentity')}</Banner>
        <Button label={t('common.continue')} onPress={() => router.replace('/welcome')} testID="computer-welcome" />
      </Frame>
    );
  }
  const cur = storage.state.current;
  const ready = standaloneReady(cur, urls.server);

  const authorize = async () => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setPhase({ k: 'login', url: null });
    try {
      const flow = await startLoginFlow(urls.server);
      setPhase({ k: 'login', url: flow.loginUrl });
      await Linking.openURL(flow.loginUrl).catch(() => undefined);
      const login = await waitForLogin(flow, { signal: ctl.signal });
      const creds = { loginName: login.loginName, appPassword: login.appPassword };
      const config = await fetchNextcloudConfig(urls, { auth: creds });
      if (!config.user) throw new Error('auth');
      await storage.updateCurrent(computerStorageConfig(storage.state.current, urls.server, config.user, creds));
      setPhase({ k: 'idle' });
    } catch (e) {
      if (e instanceof NextcloudError && e.problem === 'cancelled') return setPhase({ k: 'idle' });
      setPhase({ k: 'error', error: e instanceof NextcloudError ? `storage.nc.problem.${e.problem}` : e instanceof Error && e.message === 'otherFolder' ? 'computer.otherFolder' : 'computer.failed' });
    }
  };

  return (
    <Frame title={t('computer.title')} lead={t('computer.lead')} testID="computer-screen">
      {!cur && <Banner tone="warning" testID="computer-no-storage">{t('computer.noStorage')}</Banner>}
      {cur && !ready && phase.k === 'idle' && (
        <>
          <Frame.Note>{t('computer.grantHelp')}</Frame.Note>
          <Button label={t('computer.grant')} onPress={() => void authorize()} testID="computer-grant" />
        </>
      )}
      {phase.k === 'login' && (
        <View style={{ gap: 12 }} testID="computer-login">
          <Banner>{t('nextcloud.pair.waitingLogin')}</Banner>
          {phase.url && <Button kind="secondary" label={t('storage.nc.openAgain')} onPress={() => void Linking.openURL(phase.url!).catch(() => undefined)} />}
          <Button kind="secondary" label={t('storage.nc.cancel')} onPress={() => abort.current?.abort()} testID="computer-cancel" />
        </View>
      )}
      {phase.k === 'error' && (
        <View style={{ gap: 12 }}>
          <Banner tone="warning" testID="computer-error">{t(phase.error)}</Banner>
          <Button kind="secondary" label={t('add.again')} onPress={() => setPhase({ k: 'idle' })} />
        </View>
      )}
      {ready && (
        <View style={{ gap: 12 }} testID="computer-ready">
          <Banner>{t('computer.ready')}</Banner>
          <Frame.Note>{t('computer.revoke')}</Frame.Note>
          {way === 'installed' && (
            <View testID="computer-installed">
              <Frame.Note>{t('computer.install.installed')}</Frame.Note>
            </View>
          )}
          {way === 'prompt' && <Button label={t('computer.install.button')} onPress={() => void promptInstall()} testID="computer-install" />}
          {way !== 'installed' && way !== 'prompt' && (
            <View testID={`computer-install-${way}`}>
              <Frame.Note>{t(`computer.install.${way}`)}</Frame.Note>
            </View>
          )}
          <Button kind="secondary" label={t('computer.open')} onPress={() => router.replace('/')} testID="computer-open" />
        </View>
      )}
    </Frame>
  );
}
