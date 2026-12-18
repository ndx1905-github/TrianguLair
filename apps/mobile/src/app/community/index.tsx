/**
 * Community maps (spec "Community maps"): the maps I follow, contribute to or created, and
 * "New community map" (a name and my pseudonym; needs a storage, where my feed is published). The
 * new map is published at once, then its screen shows the invitation link and its QR code.
 */
import { useState } from 'react';
import { useRouter, type Href } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { Banner, Button } from '../../components/ui';
import { Card, Strong } from '../../contacts/ui';
import { CommunityRow, useCommunities } from '../../community/CommunityList';
import { useI18n } from '../../i18n';
import { useProfileName } from '../../community/profile';
import { Field, Muted, Section, StorageScreen } from '../../storage/components';
import { StorageNeededIfMissing, useStorageForSharing } from '../../storage/useStorageForSharing';
import { useSync } from '../../sync/SyncProvider';

function CommunityScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const sync = useSync();
  const ctl = sync.controller();
  const maps = useCommunities();
  const storage = useStorageForSharing();
  const profile = useProfileName();
  const [name, setName] = useState('');
  const [pseudo, setPseudo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const shownPseudo = pseudo ?? profile;

  const create = async () => {
    if (!ctl || !name.trim()) return;
    if (!storage.ensure('community', '/community')) return;
    setBusy(true);
    setFailed(false);
    try {
      const id = await ctl.createCommunity(name.trim(), shownPseudo.trim());
      router.push(`/community/${encodeURIComponent(id)}` as Href);
      setName('');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <StorageScreen title={t('community.title')} testID="community-screen">
      <Muted>{t('community.lead')}</Muted>
      <Section title={t('community.title')}>
        {maps.length === 0 ? <Muted testID="community-none">{t('community.none')}</Muted> : maps.map((m) => <CommunityRow key={m.id} m={m} />)}
        <Button kind="secondary" label={t('community.openLink')} onPress={() => router.push('/community/open')} testID="community-open-link" />
      </Section>
      <Section title={t('community.new')}>
        <Card testID="community-new">
          <Strong>{t('community.new')}</Strong>
          <Muted>{t('community.newLead')}</Muted>
          <StorageNeededIfMissing reason="community" returnTo="/community" />
          <Field label={t('community.name')} value={name} onChange={setName} placeholder={t('community.namePlaceholder')} testID="community-new-name" />
          <Field label={t('community.myPseudo')} value={shownPseudo} onChange={setPseudo} help={t('community.pseudoHelp')} testID="community-new-pseudo" />
          <Button label={busy ? t('community.creating') : t('community.create')} onPress={() => void create()} disabled={busy || !ctl || !name.trim() || !shownPseudo.trim()} testID="community-create" />
          {failed && <Banner tone="warning" testID="community-create-failed">{t('community.createFailed')}</Banner>}
        </Card>
      </Section>
    </StorageScreen>
  );
}

export default function CommunityRoute() {
  return (
    <DataGate>
      <CommunityScreen />
    </DataGate>
  );
}
