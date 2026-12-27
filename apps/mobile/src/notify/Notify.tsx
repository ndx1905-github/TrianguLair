/**
 * « Let me know when there is something to moderate » (docs/nextcloud-app.md, "Notifications"):
 *
 * - `AppBadgeAgent`: the map bell's count on the app's icon (installed web app, when supported).
 * - `NotifySettings` (Settings › Account › What's new): with the Nextcloud app and an account, one
 *   switch for a Web Push on this browser (permission asked on the tap; on iPhone and iPad, once
 *   added to the Home Screen); Nextcloud itself always notifies (its bell, its apps). Without a
 *   Nextcloud server, one line: nobody can notify, the count shows in the app and on its icon.
 * - `NotifyOffer` (What's new, To handle): the same switch offered once, while something waits.
 * - `useClearOnOpen` (What's new): opening it is seeing it; Nextcloud's notification goes.
 * - `AppBadgeAgent` also clears « Du nouveau chez un ami » (friends' pings, notify/friendNotify.ts)
 *   when the app opens.
 */
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

import { Button } from '../components/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { isHosted } from '../hosted/pending';
import { useI18n } from '../i18n';
import { NEXTCLOUD_BUILD } from '../nextcloud/env';
import { sessionToken } from '../nextcloud/session';
import { useNextcloud } from '../nextcloud/state';
import { Muted } from '../storage/components';
import { useStorage } from '../storage/StorageProvider';
import { useWhatsNewCount } from '../sync/useWhatsNewCount';
import { notifyClient, type NotifyClient } from './api';
import { applyAppBadge, currentPushSupport, disablePush, enablePush, pushSubscribed } from './push';
import { offerPush, type NotifyServer } from './rules';

const ASKED_KEY = 'triangulair:notify-asked';
const asked = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(ASKED_KEY) === '1';
  } catch {
    return false;
  }
};
const markAsked = (): void => {
  try {
    globalThis.localStorage?.setItem(ASKED_KEY, '1');
  } catch {
    // Not kept: offered again next time.
  }
};

function useNotifyContext(): { server: NotifyServer; client: NotifyClient | null } {
  const nc = useNextcloud();
  const current = useStorage().state.current;
  const user = nc.config?.user ?? null;
  const client = useMemo(
    () => (NEXTCLOUD_BUILD && nc.urls && user && !isHosted(current) ? notifyClient(nc.urls, async () => (await sessionToken()) || user.requestToken) : null),
    [nc.urls, user, current],
  );
  const server: NotifyServer = client || (current?.kind === 'webdav' && current.nextcloud) ? 'nextcloud' : 'none';
  return { server, client };
}

export function AppBadgeAgent() {
  const count = useWhatsNewCount();
  const { client } = useNotifyContext();
  useEffect(() => applyAppBadge(count), [count]);
  // The app is open: Nextcloud's « Du nouveau chez un ami » goes (What's new shows the news).
  useEffect(() => {
    void client?.clearPing().catch(() => undefined);
  }, [client]);
  return null;
}

export function useClearOnOpen(): void {
  const { client } = useNotifyContext();
  useEffect(() => {
    void client?.clear().catch(() => undefined);
  }, [client]);
}

function usePushSwitch(client: NotifyClient | null) {
  const [on, setOn] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<'denied' | 'failed' | null>(null);
  useEffect(() => {
    if (client) void pushSubscribed().then(setOn);
  }, [client]);
  const toggle = async (want: boolean) => {
    if (!client) return;
    markAsked();
    setProblem(null);
    if (!want) {
      await disablePush(client);
      setOn(false);
      return;
    }
    const r = await enablePush(client);
    setOn(r === 'on');
    if (r !== 'on') setProblem(r);
  };
  return { on, problem, toggle };
}

export function NotifySettings() {
  const { t } = useI18n();
  const { server, client } = useNotifyContext();
  const push = usePushSwitch(client);
  if (server === 'none') return <Muted testID="notify-no-server">{t('notify.noServer')}</Muted>;
  if (!client) return <Muted testID="notify-nextcloud">{t('notify.nextcloud')}</Muted>;
  const support = currentPushSupport();
  return (
    <View style={{ gap: 6 }}>
      {support === 'ok' && (
        <ToggleRow label={t('notify.switch')} help={t('notify.nextcloud')} value={!!push.on} onChange={(v) => void push.toggle(v)} disabled={push.on === null} testID="notify-switch" />
      )}
      {support === 'homeScreen' && <Muted testID="notify-home-screen">{t('notify.homeScreen')}</Muted>}
      {support !== 'ok' && <Muted>{t('notify.nextcloud')}</Muted>}
      {push.problem && <Muted testID="notify-problem">{t(push.problem === 'denied' ? 'notify.denied' : 'notify.failed')}</Muted>}
    </View>
  );
}

export function NotifyOffer({ todo }: { todo: number }) {
  const { t } = useI18n();
  const { server, client } = useNotifyContext();
  const push = usePushSwitch(client);
  const [gone, setGone] = useState(false);
  if (gone || push.on === null || !offerPush({ server, support: currentPushSupport(), asked: asked(), subscribed: push.on, todo })) return null;
  return (
    <View style={{ gap: 6 }} testID="notify-offer">
      <Muted>{t('notify.offer')}</Muted>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button label={t('notify.offerYes')} onPress={() => void push.toggle(true).then(() => setGone(true))} testID="notify-offer-yes" />
        <Button kind="secondary" label={t('notify.offerNo')} onPress={() => (markAsked(), setGone(true))} testID="notify-offer-no" />
      </View>
    </View>
  );
}
