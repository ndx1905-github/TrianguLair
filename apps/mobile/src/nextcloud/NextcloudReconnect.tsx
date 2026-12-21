/**
 * "Use my Nextcloud account" (src/nextcloud/reconnect.ts): first on the storage form when the web
 * app runs from the Nextcloud app (page inside Nextcloud or its public route) and this device's
 * storage credentials are missing or refused. One click, "Grant access" on the Nextcloud page that
 * opens in the same browser; the folder and read address stay my account's.
 */
import { useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';

import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { writeAdapter } from '../storage/adapters';
import { authDetail } from '../storage/connectionTest';
import { Muted, Section } from '../storage/components';
import { NextcloudError, startLoginFlow, waitForLogin } from '../storage/nextcloud';
import { useStorage } from '../storage/StorageProvider';
import { AuthError } from '@triangulair/storage';
import { fetchNextcloudConfig } from './config';
import { reconnectConfig, reconnectTarget, setNextcloudFolder, type ReconnectTarget } from './reconnect';
import { reloadNextcloud, useNextcloud } from './state';
import { isSessionConfig } from './storage';

type Phase =
  | { k: 'idle' }
  | { k: 'login'; url: string | null }
  | { k: 'done'; target: ReconnectTarget; ncFolder: string; folderSet: boolean }
  | { k: 'error'; key: string; detail?: string };

/** Shown only for the web app of the Nextcloud app, when the settings are not the page's own session. */
export function NextcloudReconnect({ onDone }: { onDone?: () => void }) {
  const { t } = useI18n();
  const nc = useNextcloud();
  const identity = useIdentity();
  const storage = useStorage();
  const [phase, setPhase] = useState<Phase>({ k: 'idle' });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  // Without settings: only when the Nextcloud app's folder is the one my read address names.
  const [location, setLocation] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    identity
      .currentSharingKey()
      .then((k) => live && setLocation(k.cert.location ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [identity]);
  const cur = storage.state.current;
  if (!nc.urls || !storage.loaded || isSessionConfig(cur) || (cur && cur.kind !== 'webdav')) return null;
  if (!cur && (!location || nc.config?.share?.readUrl !== location)) return null;
  const urls = nc.urls;

  const run = async () => {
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
      const target = reconnectTarget(storage.state.current, urls.server, config.user, config.share, location);
      const next = reconnectConfig(target, urls.server, config.user, creds);
      try {
        await writeAdapter(next).head('index.json');
      } catch (e) {
        return setPhase({ k: 'error', key: 'nextcloud.reconnect.refused', detail: e instanceof AuthError ? authDetail(next, e, 'index.json') : e instanceof Error ? e.message : '' });
      }
      if (storage.state.current) await storage.updateCurrent(next);
      else await storage.adopt(next);
      setPhase({ k: 'done', target, ncFolder: config.user.folder, folderSet: false });
    } catch (e) {
      if (e instanceof NextcloudError && e.problem === 'cancelled') return setPhase({ k: 'idle' });
      setPhase({
        k: 'error',
        key: e instanceof NextcloudError ? `storage.nc.problem.${e.problem}` : e instanceof Error && e.message === 'otherFolder' ? 'nextcloud.reconnect.otherFolder' : 'nextcloud.reconnect.failed',
      });
    }
  };

  const useFolder = async (p: Extract<Phase, { k: 'done' }>) => {
    const token = nc.config?.user?.requestToken;
    if (!token) return;
    try {
      await setNextcloudFolder(urls, token, p.target.folder);
      await reloadNextcloud();
      setPhase({ ...p, folderSet: true });
    } catch {
      setPhase({ k: 'error', key: 'nextcloud.reconnect.failed' });
    }
  };

  return (
    <Section title={t('nextcloud.reconnect.title')}>
      {phase.k === 'idle' && (
        <View style={{ gap: 8 }}>
          <Muted>{t('nextcloud.reconnect.help')}</Muted>
          <View style={{ alignSelf: 'flex-start' }}>
            <Button label={t('nextcloud.reconnect.button')} onPress={() => void run()} testID="nc-reconnect" />
          </View>
          <Muted>{t('nextcloud.reconnect.manual')}</Muted>
        </View>
      )}
      {phase.k === 'login' && (
        <View style={{ gap: 8 }} testID="nc-reconnect-login">
          <Banner>{t('nextcloud.pair.waitingLogin')}</Banner>
          {phase.url && <Button kind="secondary" label={t('storage.nc.openAgain')} onPress={() => void Linking.openURL(phase.url!).catch(() => undefined)} />}
          <Button kind="secondary" label={t('storage.nc.cancel')} onPress={() => abort.current?.abort()} testID="nc-reconnect-cancel" />
        </View>
      )}
      {phase.k === 'done' && (
        <View style={{ gap: 8 }}>
          <Banner testID="nc-reconnect-done">{t('nextcloud.reconnect.done', { folder: phase.target.folder })}</Banner>
          {phase.target.ncFolderDiffers && !phase.folderSet && nc.config?.user?.requestToken ? (
            <>
              <Muted testID="nc-reconnect-folder-differs">{t('nextcloud.reconnect.folderDiffers', { folder: phase.target.folder, ncFolder: phase.ncFolder })}</Muted>
              <View style={{ alignSelf: 'flex-start' }}>
                <Button kind="secondary" label={t('nextcloud.reconnect.useFolder', { folder: phase.target.folder })} onPress={() => void useFolder(phase)} testID="nc-reconnect-use-folder" />
              </View>
            </>
          ) : null}
          {phase.folderSet && <Muted testID="nc-reconnect-folder-set">{t('nextcloud.reconnect.folderUpdated', { folder: phase.target.folder })}</Muted>}
          {onDone && <Button label={t('storage.setup.done')} onPress={onDone} testID="nc-reconnect-finish" />}
        </View>
      )}
      {phase.k === 'error' && (
        <View style={{ gap: 8 }}>
          <Banner tone="warning" testID="nc-reconnect-error">
            {t(phase.key, { detail: phase.detail ?? '' })}
          </Banner>
          <Button kind="secondary" label={t('add.again')} onPress={() => setPhase({ k: 'idle' })} />
        </View>
      )}
    </Section>
  );
}
