/**
 * Friends and access (T-209, spec "Asymmetric relationships", "Adding a friend"): every contact
 * with their state in plain words ("Friend — you see their places, they see yours") and their
 * verified badge, the invitations sent and still open ("Invitation sent — waiting"), the notices
 * ("Sam accepted — see their places", "Marie changed her key"), one "Add a friend" button, and as
 * fallbacks "Paste a link received" (any kind, see app/open.tsx) and following a list by link.
 * Reached from Settings › Sharing & friends (Friends & lists shows the same people inline). With nobody yet, it explains how to invite
 * and puts "Invite a friend" first; the example friend (src/data/demo.ts), when there, has a card
 * of its own saying it is an example.
 */
import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { Banner, Button } from '../../components/ui';
import { useContacts } from '../../contacts/ContactsProvider';
import { isPending } from '../../contacts/model';
import { PendingInvitationRow } from '../../contacts/PendingInvitationRow';
import { ContactRow } from '../../contacts/ContactRow';
import { Card, Strong, shortKey } from '../../contacts/ui';
import { useData } from '../../data/DataProvider';
import { DEMO_FRIEND } from '../../data/demo';
import { CommunityRow, useCommunities } from '../../community/CommunityList';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { Muted, Section, StorageScreen } from '../../storage/components';
import { OfferAllButton } from '../../hosted/HostOffers';

function ContactsScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const svc = useContacts();
  useEffect(() => svc?.refresh(), [svc]);
  const contacts = svc?.contacts() ?? [];
  const notices = svc?.notices() ?? [];
  const pending = svc ? svc.invitations().filter((i) => isPending(i.phase) && !i.unsent) : [];
  const nameOf = (owner: string) => svc?.contact(owner)?.name || shortKey(owner);
  const { repo, version } = useData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const example = useMemo(() => repo.getPerson(DEMO_FRIEND.id), [repo, version]);
  const maps = useCommunities();
  return (
    <StorageScreen title={t('contacts.title')} testID="contacts-screen">
      {notices.map((n) => (
        <View key={`${n.owner}-${n.kind}`} style={{ gap: 6 }} testID={`notice-${n.kind}`}>
          <Banner tone={n.kind === 'identity-moved' ? 'warning' : 'info'}>{t(`contacts.notice.${n.kind}`, { name: nameOf(n.owner) })}</Banner>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(n.kind === 'accepted' || n.kind === 'joined') && (
              <Button
                label={t('friend.seePlaces')}
                onPress={() => {
                  svc?.dismissNotice(n.owner);
                  router.push(`/contacts/${encodeURIComponent(n.owner)}` as Href);
                }}
                testID="notice-accepted-see"
              />
            )}
            <Button kind="secondary" label={t('contacts.notice.ok')} onPress={() => svc?.dismissNotice(n.owner)} testID={`notice-${n.kind}-ok`} />
          </View>
        </View>
      ))}
      <Button label={t('friend.title')} onPress={() => router.push('/invite')} testID="contacts-invite" />
      <OfferAllButton />
      <Section title={t('contacts.people')}>
        {contacts.length === 0 && pending.length === 0 ? (
          <Muted testID="contacts-empty">{t('friend.empty')}</Muted>
        ) : (
          contacts.map((c) => <ContactRow key={c.owner} c={c} />)
        )}
        {pending.map((i) => (
          <PendingInvitationRow key={i.id} i={i} />
        ))}
        {example && (
          <Card testID="contact-example">
            <Strong>{example.displayName}</Strong>
            <Muted>{t('contacts.example', { name: example.displayName })}</Muted>
          </Card>
        )}
        <Muted>{t('contacts.friendsMeaning')}</Muted>
      </Section>
      <Section title={t('community.title')}>
        {maps.length === 0 ? <Muted>{t('community.lead')}</Muted> : maps.map((m) => <CommunityRow key={m.id} m={m} />)}
        <Button kind="secondary" label={t('community.new')} onPress={() => router.push('/community')} testID="contacts-community" />
        <Button kind="secondary" label={t('community.openLink')} onPress={() => router.push('/community/open')} testID="contacts-community-open" />
      </Section>
      <Section title={t('friend.other')}>
        <Button kind="secondary" label={t('friend.pasteMenu')} onPress={() => router.push('/open')} testID="contacts-open-link" />
        <Button kind="secondary" label={t('follow.title')} onPress={() => router.push('/lists/follow')} testID="contacts-follow-list" />
      </Section>
    </StorageScreen>
  );
}

export default function ContactsRoute() {
  return (
    <DataGate>
      <ContactsScreen />
    </DataGate>
  );
}
