/**
 * `<web>/pair#…`: a phone added from the Nextcloud app ("Add my phone", src/nextcloud/pairing.ts).
 * Nextcloud build only; any other build sends it to the start.
 *
 * 1. The phone gets its own app password with Login Flow v2 on the same Nextcloud (one tap, then
 *    "Grant access" on the Nextcloud page): no server address or user name to type. It shows up in
 *    Nextcloud › Settings › Security › Devices & sessions, where it can be revoked.
 * 2. It opens the invitation of the existing "link + code" transfer, drops its request next to it
 *    with that app password and shows the number of its new key; the computer approves once the
 *    last 4 digits are typed there.
 * 3. It picks the approval up and becomes a device of mine, writing to the folder with its app password.
 *
 * On an iPhone in Safari, the transfer must end in the app added to the Home Screen (its storage is
 * not Safari's): the page offers that first, with a manifest whose start address carries the transfer.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { ready } from '@triangulair/crypto';
import { HttpsReadOnlyAdapter, type StorageAdapter } from '@triangulair/storage';

import { Banner, Button } from '../components/ui';
import { confirmDigits, parseDeviceLink, slotFiles } from '../devices/channel';
import { defaultDeviceName } from '../devices/local';
import { LinkReceiver, type Joined } from '../devices/sessions';
import { ErrorText, Fingerprint, useMachine, usePoll } from '../devices/ui';
import { Frame } from '../firstLaunch/Frame';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { fetchNextcloudConfig } from '../nextcloud/config';
import { NEXTCLOUD_BUILD } from '../nextcloud/env';
import { pairManifestUrl, parsePairReference, type PairTarget } from '../nextcloud/pairing';
import { useNextcloud } from '../nextcloud/state';
import { phoneStorageConfig } from '../nextcloud/storage';
import { writeAdapter } from '../storage/adapters';
import { Field } from '../storage/components';
import type { WebDavConfig } from '../storage/config';
import { NextcloudError, startLoginFlow, waitForLogin } from '../storage/nextcloud';

type Phase =
  | { k: 'intro' }
  | { k: 'login'; loginUrl: string | null }
  | { k: 'opening' }
  | { k: 'waiting' }
  | { k: 'joining' }
  | { k: 'error'; error: string };

/** The transfer from the address: `#<ref>` (scanned) or `?ref=` (an iPhone Home Screen app's start). Read once. */
function readRef(): string | null {
  const loc = (globalThis as { location?: Location }).location;
  if (!loc) return null;
  const hash = loc.hash.replace(/^#/, '');
  return hash || new URLSearchParams(loc.search).get('ref');
}

/** iPhone or iPad Safari, not the app added to the Home Screen. */
function iosBrowserTab(): boolean {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return false;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = (navigator as { standalone?: boolean }).standalone === true || globalThis.matchMedia?.('(display-mode: standalone)').matches;
  return ios && !standalone;
}

export default function PairRoute() {
  const { state } = useIdentity();
  if (!NEXTCLOUD_BUILD) return <Redirect href="/" />;
  if (state.kind === 'ready') return <Redirect href="/" />;
  return <PairScreen />;
}

function PairScreen() {
  const { t } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const nc = useNextcloud();
  const { adoptJoined } = useIdentity();
  const [ref] = useState(readRef);
  const target: PairTarget | null = useMemo(() => (nc.urls ? parsePairReference(ref, nc.urls.web) : null), [ref, nc.urls]);
  const [name, setName] = useState(defaultDeviceName());
  const [phase, setPhase] = useState<Phase>({ k: 'intro' });
  const [iosNote, setIosNote] = useState(iosBrowserTab);
  const [receiver, setReceiver] = useState<LinkReceiver | null>(null);
  const s = useMachine(receiver);
  const ctx = useRef<{ config: WebDavConfig; adapter: StorageAdapter } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  // The transfer is not kept in the browser's history (once the router has settled on this page).
  useEffect(() => {
    const id = setTimeout(() => {
      const loc = (globalThis as { location?: Location }).location;
      try {
        if (loc?.hash) globalThis.history?.replaceState(globalThis.history.state, '', loc.pathname + loc.search);
      } catch {
        // fine
      }
    }, 500);
    return () => clearTimeout(id);
  }, []);

  // iPhone: the Home Screen app added from this page opens on this transfer.
  useEffect(() => {
    if (!iosNote || !target || !nc.urls || typeof document === 'undefined') return;
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (link) link.href = pairManifestUrl(nc.urls.web, target.ref);
  }, [iosNote, target, nc.urls]);

  const start = async () => {
    if (!nc.urls || !target) return;
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setPhase({ k: 'login', loginUrl: null });
    try {
      await ready();
      // 1. The phone's own app password (Login Flow v2, same server).
      const flow = await startLoginFlow(nc.urls.server);
      setPhase({ k: 'login', loginUrl: flow.loginUrl });
      await Linking.openURL(flow.loginUrl).catch(() => undefined);
      const login = await waitForLogin(flow, { signal: ctl.signal });
      const creds = { loginName: login.loginName, appPassword: login.appPassword };
      const config = await fetchNextcloudConfig(nc.urls, { auth: creds });
      if (!config.user) throw new Error('auth');
      const storage = phoneStorageConfig(nc.urls.server, config.user, config.share?.readUrl ?? '', creds, config.share?.shareUrl ?? '');
      const adapter = writeAdapter(storage);
      ctx.current = { config: storage, adapter };
      // 2. The invitation, then the request next to it.
      setPhase({ k: 'opening' });
      const r = new LinkReceiver({ readAdapter: (location) => new HttpsReadOnlyAdapter({ baseUrl: location }), writeAdapter: () => adapter }, name.trim() || defaultDeviceName());
      await r.open(target.deviceLink, target.code);
      const st = r.state;
      if (st.phase !== 'waiting') {
        setPhase({ k: 'error', error: st.phase === 'enter' && st.error ? st.error : 'failed' });
        return;
      }
      await r.dropRequest(adapter);
      setReceiver(r);
      setPhase({ k: 'waiting' });
    } catch (e) {
      if (e instanceof NextcloudError && e.problem === 'cancelled') return setPhase({ k: 'intro' });
      setPhase({ k: 'error', error: e instanceof NextcloudError ? `nc.${e.problem}` : 'failed' });
    }
  };

  const poll = useCallback(() => receiver?.poll(), [receiver]);
  usePoll(s?.phase === 'waiting', poll, 3000);

  // 3. Approved: this phone writes with its own app password; the transfer's files go.
  const join = useCallback(
    async (j: Joined) => {
      const cx = ctx.current;
      setPhase({ k: 'joining' });
      try {
        let joined = j;
        if (cx && target) {
          // Picked up: the computer sees the approval gone and lists this phone.
          const f = slotFiles(parseDeviceLink(target.deviceLink).slot);
          for (const p of [f.approval, f.blob, f.request]) await cx.adapter.delete(p).catch(() => undefined);
          // My storage is this folder: write with this phone's own app password.
          if (cx.config.readUrl && cx.config.readUrl === j.sharing.cert.location) joined = { ...j, storage: cx.config };
        }
        await adoptJoined(joined, { deviceName: name.trim() || defaultDeviceName(), profileName: j.profileName });
        router.replace('/');
      } catch (e) {
        console.error('Could not store the new device', e);
        setPhase({ k: 'error', error: 'failed' });
      }
    },
    [adoptJoined, name, router, target],
  );
  useEffect(() => {
    if (s?.phase === 'approved') void join(s.joined);
  }, [s, join]);

  if (!nc.urls || nc.status === 'loading') return <ActivityIndicator color={c.accent} style={{ flex: 1 }} />;

  if (!target) {
    return (
      <Frame title={t('nextcloud.pair.title')} testID="pair-screen">
        <Banner tone="warning" testID="pair-no-code">{t('nextcloud.pair.noCode')}</Banner>
        <Button kind="secondary" label={t('common.back')} onPress={() => router.replace('/')} testID="pair-home" />
      </Frame>
    );
  }

  return (
    <Frame title={t('nextcloud.pair.title')} lead={t('nextcloud.pair.lead')} testID="pair-screen">
      {iosNote && phase.k === 'intro' && (
        <View style={{ gap: 8 }} testID="pair-ios">
          <Banner>{t('nextcloud.pair.ios')}</Banner>
          <Button kind="secondary" label={t('nextcloud.pair.iosContinue')} onPress={() => setIosNote(false)} testID="pair-ios-continue" />
        </View>
      )}
      {phase.k === 'intro' && !iosNote && (
        <>
          <Field label={t('device.name')} value={name} onChange={setName} help={t('device.nameHelp')} testID="pair-name" />
          <Frame.Note>{t('nextcloud.pair.grantHelp')}</Frame.Note>
          <Button label={t('nextcloud.pair.grant')} onPress={() => void start()} testID="pair-grant" />
          <Frame.Note>{t('nextcloud.pair.revoke')}</Frame.Note>
        </>
      )}
      {phase.k === 'login' && (
        <View style={{ gap: 12 }} testID="pair-login">
          <Banner>{t('nextcloud.pair.waitingLogin')}</Banner>
          {phase.loginUrl && <Button kind="secondary" label={t('storage.nc.openAgain')} onPress={() => void Linking.openURL(phase.loginUrl!).catch(() => undefined)} testID="pair-login-open" />}
          <Button kind="secondary" label={t('storage.nc.cancel')} onPress={() => abort.current?.abort()} testID="pair-login-cancel" />
        </View>
      )}
      {(phase.k === 'opening' || phase.k === 'joining') && <ActivityIndicator color={c.accent} accessibilityLabel={t('device.working')} />}
      {phase.k === 'waiting' && s?.phase === 'waiting' && (
        <View style={{ gap: 12 }} testID="pair-waiting">
          <Frame.Note>{t('nextcloud.pair.check')}</Frame.Note>
          <Fingerprint value={confirmDigits(s.fingerprint)} testID="pair-fingerprint" />
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <ActivityIndicator color={c.accent} />
            <Frame.Note>{t('nextcloud.pair.waiting')}</Frame.Note>
          </View>
        </View>
      )}
      {phase.k === 'error' && (
        <View style={{ gap: 12 }}>
          <ErrorText testID="pair-error">{t(phase.error.startsWith('nc.') ? `storage.nc.problem.${phase.error.slice(3)}` : `device.error.${phase.error}`)}</ErrorText>
          <Button kind="secondary" label={t('add.again')} onPress={() => setPhase({ k: 'intro' })} testID="pair-again" />
        </View>
      )}
    </Frame>
  );
}
