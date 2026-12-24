/**
 * Storage without a question in the Nextcloud app (Nextcloud build only):
 *
 * - `NextcloudAutoStorage` (mounted once, renders nothing): on the primary device, as soon as the
 *   identity exists and no storage is set, makes the user's TrianguLair folder on this Nextcloud
 *   my storage (folder and read-only public link created by the Nextcloud app, WebDAV with the
 *   browser's session) and certifies its read address.
 * - `NextcloudStorageCard` (Settings › Storage): where the places are kept, the state of the public
 *   link (what the administrator's rules allow), and the move when the folder was changed in
 *   Nextcloud › Settings › TrianguLair. A device without the master key connects the folder here
 *   with the 12 words.
 */
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import type { MasterKeySource } from '../storage/certify';
import { MasterKeyPrompt, Muted, Section } from '../storage/components';
import { useStorage, type StorageApi } from '../storage/StorageProvider';
import { isJoining } from '../hosted/pending';
import { ensureNextcloudShare, type NextcloudConfig } from './config';
import { computerUrl } from './install';
import type { NextcloudUrls } from './env';
import { reloadNextcloud, setNextcloudProblem, useNextcloud } from './state';
import { folderChanged, isSessionConfig, renamedFolderConfig, sessionStorageConfig } from './storage';

/** The session settings of the folder the Nextcloud app names, its public link made if needed. */
async function folderConfig(urls: NextcloudUrls, config: NextcloudConfig) {
  const user = config.user;
  if (!user) throw new Error('notLoggedIn');
  let share = config.share;
  if (!share?.readUrl) share = await ensureNextcloudShare(urls, user.requestToken);
  if (!share.readUrl) throw new Error(share.problem ?? 'failed');
  return sessionStorageConfig(urls.server, user, share.readUrl, share.shareUrl ?? '');
}

async function connect(urls: NextcloudUrls, config: NextcloudConfig, storage: StorageApi, master: MasterKeySource): Promise<void> {
  setNextcloudProblem(null);
  try {
    await storage.switchTo(await folderConfig(urls, config), master);
    void reloadNextcloud();
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    setNextcloudProblem(['linksDisabled', 'passwordEnforced', 'publicDavMissing'].includes(m) ? m : 'failed');
    throw e;
  }
}

export function NextcloudAutoStorage() {
  const nc = useNextcloud();
  const identity = useIdentity();
  const storage = useStorage();
  const tried = useRef(false);
  const ready = identity.state.kind === 'ready' ? identity.state : null;
  const primary = !!ready?.record.primary;
  useEffect(() => {
    const config = nc.config;
    // A guest accepting an invitation (src/hosted) in a browser where someone is logged in to Nextcloud: not their folder.
    if (tried.current || !nc.urls || !config?.user || !storage.loaded || storage.state.current || storage.state.pendingMove || !primary || isJoining()) return;
    tried.current = true;
    connect(nc.urls, config, storage, { kind: 'primary' }).catch((e: unknown) => console.warn('Could not connect the Nextcloud folder', e));
  }, [nc.urls, nc.config, storage, primary]);
  // The folder moved or renamed in Nextcloud Files (the page's session settings): followed at once.
  const renamed = storage.loaded ? renamedFolderConfig(storage.state.current, nc.config?.user ?? null, nc.config?.share ?? null) : null;
  useEffect(() => {
    if (renamed) void storage.updateCurrent(renamed).catch((e: unknown) => console.warn('Could not follow the renamed folder', e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renamed?.url]);
  return null;
}

/**
 * "Open full screen on this computer" (the page inside Nextcloud only): the standalone app in its own
 * tab, which then sets this computer up with its own app password (app/computer.tsx).
 */
export function ComputerButton() {
  const { t } = useI18n();
  const nc = useNextcloud();
  if (!nc.urls || !nc.embedded || !nc.config?.user) return null;
  const url = computerUrl(nc.urls.web);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ alignSelf: 'flex-start' }}>
        <Button kind="secondary" label={t('computer.button')} onPress={() => void globalThis.open?.(url, '_blank')} testID="nc-computer" />
      </View>
      <Muted>{t('computer.buttonHelp')}</Muted>
    </View>
  );
}

export function NextcloudStorageCard() {
  const { t } = useI18n();
  const router = useRouter();
  const nc = useNextcloud();
  const storage = useStorage();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (nc.urls) void reloadNextcloud();
  }, [nc.urls]);
  const user = nc.config?.user;
  if (!nc.urls || !user) return null;
  const urls = nc.urls;
  const config = nc.config!;
  const cur = storage.state.current;
  const share = config.share;
  const moved = folderChanged(cur, user) && !renamedFolderConfig(cur, user, share);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch {
      // shown through the problem banner
    } finally {
      setBusy(false);
    }
  };
  const move = () =>
    run(async () => {
      setNextcloudProblem(null);
      try {
        storage.setDraft(await folderConfig(urls, config));
        router.push('/storage/move');
      } catch (e) {
        setNextcloudProblem(e instanceof Error && ['linksDisabled', 'passwordEnforced', 'publicDavMissing'].includes(e.message) ? e.message : 'failed');
      }
    });

  return (
    <Section title={t('nextcloud.storage.title')}>
      {isSessionConfig(cur) && !moved && <Muted testID="nc-storage-folder">{t('nextcloud.storage.folder', { folder: user.folder })}</Muted>}
      {!cur && <Muted>{t('nextcloud.storage.none', { folder: user.folder })}</Muted>}
      <Muted>{t('nextcloud.storage.change')}</Muted>
      {share?.problem && <Banner tone="warning" testID="nc-share-problem">{t(`nextcloud.share.${share.problem}`)}</Banner>}
      {share?.expiration && <Banner tone="warning">{t('nextcloud.share.expires', { date: share.expiration })}</Banner>}
      {nc.problem && <Banner tone="warning" testID="nc-storage-problem">{t(`nextcloud.share.${nc.problem}`)}</Banner>}
      {moved && (
        <View style={{ gap: 8 }}>
          <Banner testID="nc-folder-moved">{t('nextcloud.storage.moved', { folder: user.folder })}</Banner>
          <View style={{ alignSelf: 'flex-start' }}>
            <Button label={t('nextcloud.storage.move')} onPress={() => void move()} disabled={busy} testID="nc-folder-move" />
          </View>
        </View>
      )}
      <ComputerButton />
      <View style={{ alignSelf: 'flex-start' }}>
        <Button kind="secondary" label={t('hosting.open')} onPress={() => router.push('/hosting')} testID="nc-hosting" />
      </View>
      {!cur && !storage.state.pendingMove && (
        <MasterKeyPrompt onReady={(m) => void run(() => connect(urls, config, storage, m))} busy={busy} actionLabel={t('nextcloud.storage.connect')} testID="nc-storage-connect" />
      )}
    </Section>
  );
}
