/**
 * The unlock screen of a browser that has no identity of mine, on the Nextcloud app's origin
 * (Nextcloud build only; docs/nextcloud-app.md "Keys kept in Nextcloud"). Mounted above the
 * identity, so that nothing is opened before the question is answered:
 *
 * 1. Is there an identity in this browser? (looked up without creating anything where the browser
 *    can tell). Yes: the app as usual.
 * 2. Someone is logged in to Nextcloud and a key copy is kept for them (and on: rules.ts)? No: the
 *    app as usual (first launch, pairing, the 12 words).
 * 3. "Is this a public or shared computer?" Yes: a memory-only session (src/session/memoryOnly.ts),
 *    with the warning that a compromised computer can still see what is open. No: as usual, with a
 *    local cache (installing the web app stays optional).
 * 4. The copy is fetched and opened, this browser restores as a new device of mine (ncKeys/deposit.ts),
 *    then the app opens on my places, the storage being the Nextcloud folder with this session.
 *
 * A registered passkey unlock (identity/unlockHooks.ts) is offered the same way when there is no
 * Nextcloud copy. The public page (`/v`), invitations to hosted storage (`/join`), pairing (`/pair`,
 * `/computer`) and the identity-less routes are left alone.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { HttpsReadOnlyAdapter } from '@triangulair/storage';

import { Banner, Button } from '../components/ui';
import { defaultDeviceName } from '../devices/local';
import { RestoreFailed, type Joined, type NewDeviceDeps } from '../devices/sessions';
import { Frame } from '../firstLaunch/Frame';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { storeJoined } from '../identity/IdentityProvider';
import { openSecretStore } from '../identity/secretStore';
import { passkeyUnlock } from '../identity/unlockHooks';
import { fetchNextcloudConfig, type NextcloudConfig } from '../nextcloud/config';
import { currentNextcloudUrls, NEXTCLOUD_BUILD, type NextcloudUrls } from '../nextcloud/env';
import { isMemoryOnly, startMemoryOnly } from '../session/memoryOnly';
import { writeAdapter } from '../storage/adapters';
import { keysClient } from './api';
import { restoreFromPayload, restoreFromServed } from './deposit';
import { keysRole, unlockAction } from './rules';

const deps: NewDeviceDeps = {
  readAdapter: (location) => new HttpsReadOnlyAdapter({ baseUrl: location }),
  writeAdapter: (config) => writeAdapter(config),
};

/** Routes that must never be taken over (they make or receive an identity of their own, or none). */
const SKIP = /^\/(v|join|pair|computer|d)(\/|$)/;

type Source = { kind: 'nextcloud'; config: NextcloudConfig } | { kind: 'passkey'; config: NextcloudConfig | null };
type Phase = { k: 'probe' } | { k: 'pass' } | { k: 'ask'; source: Source } | { k: 'unlocking' } | { k: 'failed'; source: Source; reason: string };

/**
 * Whether this browser holds an identity of TrianguLair. Where the browser lists its databases, a
 * missing secret store answers "no" without creating it; else the store is opened and read.
 */
export async function hasLocalIdentity(): Promise<boolean> {
  if (isMemoryOnly()) return false;
  const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!idb) return false;
  try {
    if (typeof idb.databases === 'function') {
      const dbs = await idb.databases();
      if (!dbs.some((d) => d.name === 'triangulair-secrets')) return false;
    }
    const store = await openSecretStore();
    return !!(await store.get('identity'));
  } catch {
    // Unreadable: let the app's own loading report it.
    return true;
  }
}

async function probe(urls: NextcloudUrls): Promise<Phase> {
  if (await hasLocalIdentity()) return { k: 'pass' };
  let config: NextcloudConfig | null = null;
  try {
    config = await fetchNextcloudConfig(urls);
  } catch {
    config = null;
  }
  const user = config?.user;
  if (config && user) {
    try {
      const status = await keysClient(urls, async () => user.requestToken).status();
      const role = keysRole({ loggedIn: true, admin: status.admin, hostedGuest: false });
      if (unlockAction({ role, status, hasLocalIdentity: false }) === 'unlock') return { k: 'ask', source: { kind: 'nextcloud', config } };
    } catch {
      // No key routes (an older app version) or refused: as usual.
    }
  }
  const pk = passkeyUnlock();
  if (pk) {
    try {
      if (await pk.available()) return { k: 'ask', source: { kind: 'passkey', config } };
    } catch {
      // not available
    }
  }
  return { k: 'pass' };
}

export function NcKeysGate({ children }: { children: ReactNode }) {
  const urls = NEXTCLOUD_BUILD && Platform.OS === 'web' ? currentNextcloudUrls() : null;
  const skip = !urls || SKIP.test(globalThis.location?.pathname?.slice((process.env.EXPO_BASE_URL ?? '').length) ?? '');
  const [phase, setPhase] = useState<Phase>(skip ? { k: 'pass' } : { k: 'probe' });
  const { t } = useI18n();
  const c = useUiColors();

  useEffect(() => {
    if (phase.k !== 'probe' || !urls) return;
    let live = true;
    probe(urls).then(
      (p) => {
        if (!live) return;
        // A reload of a tab that is already a public session: no second question.
        if (p.k === 'ask' && isMemoryOnly()) void unlock(p.source, true);
        else setPhase(p);
      },
      () => live && setPhase({ k: 'pass' }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unlock = async (source: Source, publicComputer: boolean) => {
    if (!urls) return;
    if (publicComputer) startMemoryOnly();
    setPhase({ k: 'unlocking' });
    try {
      let joined: Joined;
      let config = source.config;
      if (source.kind === 'nextcloud') {
        const user = source.config.user!;
        const served = await keysClient(urls, async () => user.requestToken).fetch();
        if (!served) throw new Error('gone');
        joined = await restoreFromServed(served, source.config, deps);
      } else {
        const pk = passkeyUnlock();
        if (!pk) throw new Error('gone');
        config ??= await fetchNextcloudConfig(urls).catch(() => null);
        joined = await restoreFromPayload(await pk.unlock(), config ?? { version: '', server: urls.server, web: urls.web, user: null, share: null, hosting: false }, deps);
      }
      const store = await openSecretStore();
      await storeJoined(store, joined, {
        deviceName: publicComputer ? t('ncKeys.device.public', { date: new Date().toLocaleDateString() }) : t('ncKeys.device.private', { name: defaultDeviceName() }),
        profileName: joined.profileName || config?.user?.displayName || '',
      });
      setPhase({ k: 'pass' });
    } catch (e) {
      console.warn('Could not open the identity kept in Nextcloud', e);
      setPhase({ k: 'failed', source, reason: e instanceof RestoreFailed ? e.code : e instanceof Error && e.message === 'gone' ? 'gone' : 'failed' });
    }
  };

  if (phase.k === 'pass') return <>{children}</>;
  if (phase.k === 'probe' || phase.k === 'unlocking') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.background }} testID="nc-keys-wait">
        <ActivityIndicator color={c.accent} accessibilityLabel={phase.k === 'unlocking' ? t('ncKeys.unlocking') : undefined} />
      </View>
    );
  }
  if (phase.k === 'failed') {
    return (
      <Frame title={t('ncKeys.failed.title')} testID="nc-keys-failed">
        <Banner tone="warning">{t(`ncKeys.failed.${phase.reason === 'stale' || phase.reason === 'not-found' || phase.reason === 'gone' ? phase.reason : 'other'}`)}</Banner>
        <Button label={t('ncKeys.failed.retry')} onPress={() => setPhase({ k: 'ask', source: phase.source })} testID="nc-keys-retry" />
        <Button kind="secondary" label={t('ncKeys.failed.skip')} onPress={() => setPhase({ k: 'pass' })} testID="nc-keys-skip" />
      </Frame>
    );
  }
  const who = phase.source.config?.user?.displayName;
  return (
    <Frame title={t('ncKeys.ask.title')} lead={phase.source.kind === 'nextcloud' ? t('ncKeys.ask.lead', { name: who ?? '' }) : t('ncKeys.ask.leadPasskey')} testID="nc-keys-ask">
      <Frame.Note>{t('ncKeys.ask.publicHelp')}</Frame.Note>
      <Banner tone="warning" testID="nc-keys-public-warning">{t('ncKeys.public.warning')}</Banner>
      <Button label={t('ncKeys.ask.public')} onPress={() => void unlock(phase.source, true)} testID="nc-keys-public" />
      <Button kind="secondary" label={t('ncKeys.ask.private')} onPress={() => void unlock(phase.source, false)} testID="nc-keys-private" />
      <Frame.Note>{t('ncKeys.ask.privateHelp')}</Frame.Note>
      <Button kind="secondary" label={t('ncKeys.ask.other')} onPress={() => setPhase({ k: 'pass' })} testID="nc-keys-other" />
    </Frame>
  );
}
