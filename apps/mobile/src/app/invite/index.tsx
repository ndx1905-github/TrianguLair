/**
 * "Add a friend" (spec "Adding a friend"): the one entry for adding someone. It shows, big, my QR
 * code, and right under it "Send the link": the QR code IS the link, the same invitation (made when
 * the screen opens, after the index that lists it is published). One sentence says what happens:
 * we see each other's shared places. Small at the bottom: "They show you their code? Scan" (their
 * invitation when they opened this screen first, or their answer). Nothing to choose: what they see
 * is always everything I share with friends, never my private places; the answer is accepted
 * without asking when it is the only one (contacts/model.ts `autoAcceptDecision`).
 * The invitations sent and still open follow, with their state in plain words and a cancel button.
 */
import { useEffect, useState } from 'react';
import { IosPasteAsk } from '../../links/ClipboardLinkPrompt';
import { ActivityIndicator, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { Banner, Button } from '../../components/ui';
import { useContacts } from '../../contacts/ContactsProvider';
import { shareMessage } from '../../contacts/links';
import { isPending } from '../../contacts/model';
import { linkProblemOf, type LinkProblem } from '../../contacts/problems';
import { Card, LinkActions, ProblemBanner, QrCode, Strong } from '../../contacts/ui';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { useReadyIdentity } from '../../identity/IdentityProvider';
import { linkOriginIsPlaceholder } from '../../links/origin';
import { Muted, Section, StorageScreen } from '../../storage/components';
import { StorageNeeded, useStorageForSharing } from '../../storage/useStorageForSharing';
import { PendingInvitationRow } from '../../contacts/PendingInvitationRow';

function AddFriendScreen() {
  const { t } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const svc = useContacts();
  const me = useReadyIdentity();
  const sharing = useStorageForSharing();
  const [inv, setInv] = useState<{
    id: string;
    link: string;
    expires: number;
  } | null>(null);
  const [problem, setProblem] = useState<LinkProblem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const myName = me.profile.name;

  useEffect(() => {
    if (!svc || !sharing.loaded || !sharing.connected || inv) return;
    let live = true;
    setProblem(null);
    svc.addFriendInvitation(myName).then(
      (r) => live && setInv(r),
      (e) => live && setProblem(linkProblemOf(e)),
    );
    return () => {
      live = false;
    };
  }, [svc, sharing.loaded, sharing.connected, inv, myName, attempt]);

  const pending = svc ? svc.invitations().filter((i) => isPending(i.phase) && !i.unsent) : [];
  const days = inv ? Math.max(1, Math.ceil((inv.expires - Date.now()) / 86_400_000)) : 7;

  return (
    <StorageScreen title={t('friend.title')} testID="invite-screen">
      {sharing.loaded && !sharing.connected ? (
        <StorageNeeded reason="invite" returnTo="/invite" />
      ) : inv ? (
        <Card testID="invite-ready">
          <View style={{ alignItems: 'center', gap: 6 }}>
            <QrCode value={inv.link} size={280} testID="invite-qr" label={t('friend.qrLabel')} />
            <Muted>{t('friend.showHint')}</Muted>
          </View>
          <LinkActions
            link={inv.link}
            message={shareMessage(t('inviting.shareSentence', { name: myName }), inv.link)}
            shareLabel={t('friend.send')}
            onDone={() => svc?.markSent(inv.id)}
            testID="invite"
          />
          <Strong testID="invite-what">{t('friend.lead')}</Strong>
          <Muted>{t('friend.sameInvitation', { days, count: days })}</Muted>
          {linkOriginIsPlaceholder() && (
            <Banner tone="warning" testID="invite-placeholder-links">
              {t('linkOrigin.placeholderWarning')}
            </Banner>
          )}
        </Card>
      ) : problem ? (
        <>
          <ProblemBanner problem={problem} testID="invite-problem" />
          <Button label={t('friend.retry')} onPress={() => setAttempt((n) => n + 1)} testID="invite-retry" />
        </>
      ) : (
        <View style={{ alignItems: 'center', gap: 8, padding: 24 }} testID="invite-creating">
          <ActivityIndicator color={c.accent} />
          <Muted>{t('friend.preparing')}</Muted>
        </View>
      )}

      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <Muted>{t('friend.scanPrompt')}</Muted>
        <Button kind="secondary" label={t('friend.scan')} onPress={() => router.push('/invite/face')} testID="invite-scan" />
      </View>

      {pending.length > 0 && (
        <Section title={t('friend.pendingTitle')}>
          {/* Waiting for an answer: on an iPhone's installed app, the answer link is pasted here. */}
          <IosPasteAsk />
          {pending.map((i) => (
            <PendingInvitationRow key={i.id} i={i} />
          ))}
        </Section>
      )}

      <Section title={t('inviting.more')}>
        <Button kind="secondary" label={t('friend.pasteMenu')} onPress={() => router.push('/open')} testID="invite-open-link" />
        <Button kind="secondary" label={t('contacts.open')} onPress={() => router.push('/contacts' as Href)} testID="invite-contacts" />
      </Section>
    </StorageScreen>
  );
}

export default function InviteRoute() {
  return (
    <DataGate>
      <AddFriendScreen />
    </DataGate>
  );
}
