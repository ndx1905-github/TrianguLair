/**
 * The guest's side of hosted storage (src/hosted/api.ts):
 *
 * - `joining`: set by the join screen while it creates the identity and accepts the invitation, so
 *   that the Nextcloud app's own automatic storage (NextcloudAutoStorage, for a logged-in Nextcloud
 *   user of the same browser) stays out of the way.
 * - `HostedAutoStorage` (mounted once, renders nothing): makes the accepted space my storage as
 *   soon as the storage settings are loaded, then forgets the pending settings. They wait in the
 *   secret store (`hosted-pending`), so a closed page finishes it at the next start.
 * - `HostedPhotosNotice` (where photos are added): once, that photos stay on this device.
 * - `HostedStorageNotice` (Settings › Storage): who hosts me, that photos stay on this device, and
 *   how to move to another storage.
 */
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { getSetting, setSetting } from '../data/deviceSettings';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { Muted, Section } from '../storage/components';
import { useStorage } from '../storage/StorageProvider';
import { isHosted, parsePending, PENDING_KEY, setJoining } from './pending';
import { SpaceDeletedBanner } from './SpaceDeleted';

export { isHosted, isJoining, PENDING_KEY, setJoining } from './pending';

/** Listeners of a newly stored pending space (the join screen writes it after the identity exists). */
const waiters = new Set<() => void>();
export function pendingChanged(): void {
  for (const w of waiters) w();
}

export function HostedAutoStorage() {
  const identity = useIdentity();
  const storage = useStorage();
  const busy = useRef(false);
  const secrets = identity.secrets;
  const primary = identity.state.kind === 'ready' && !!identity.state.record.primary;
  useEffect(() => {
    if (!secrets || !primary || !storage.loaded) return;
    const run = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const pending = parsePending(await secrets.get(PENDING_KEY));
        if (!pending) return;
        if (!storage.state.current && !storage.state.pendingMove) await storage.switchTo(pending, { kind: 'primary' });
        await secrets.remove(PENDING_KEY);
        setJoining(false);
      } catch (e) {
        console.warn('Could not use the hosted storage yet', e);
      } finally {
        busy.current = false;
      }
    };
    void run();
    waiters.add(run);
    return () => {
      waiters.delete(run);
    };
  }, [secrets, primary, storage]);
  return null;
}

export function HostedStorageNotice() {
  const { t } = useI18n();
  const router = useRouter();
  const cur = useStorage().state.current;
  if (!isHosted(cur)) return null;
  return (
    <Section title={t('hosted.storage.title')}>
      <SpaceDeletedBanner />
      <Muted testID="hosted-storage-host">{cur.host ? t('hosted.storage.by', { name: cur.host }) : t('hosted.storage.lead')}</Muted>
      <Banner testID="hosted-storage-photos">{t('hosted.photos')}</Banner>
      <Muted>{t('hosted.storage.e2e')}</Muted>
      <View style={{ alignSelf: 'flex-start' }}>
        <Button kind="secondary" label={t('hosted.storage.change')} onPress={() => router.push('/storage/setup')} testID="hosted-storage-change" />
      </View>
    </Section>
  );
}

const PHOTOS_NOTED = 'hosted-photos-noted';

export function HostedPhotosNotice() {
  const { t } = useI18n();
  const cur = useStorage().state.current;
  const [noted, setNoted] = useState(() => getSetting(PHOTOS_NOTED) === '1');
  if (!isHosted(cur) || noted) return null;
  return (
    <View style={{ gap: 6 }} testID="hosted-photos-notice">
      <Banner>{t('hosted.photos')}</Banner>
      <View style={{ alignSelf: 'flex-start' }}>
        <Button
          kind="secondary"
          label={t('hosted.photos.ok')}
          onPress={() => {
            setSetting(PHOTOS_NOTED, '1');
            setNoted(true);
          }}
          testID="hosted-photos-ok"
        />
      </View>
    </View>
  );
}
