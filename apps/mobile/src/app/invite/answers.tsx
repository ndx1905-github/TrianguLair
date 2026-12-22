/**
 * The answers to one invitation (spec "Adding a friend", "One answer per invitation", "Late
 * answers"). A single answer from afar is a friend request: "Sam wants to be your friend — Accept /
 * Refuse" (the same as the map's banner). Once accepted (or scanned face to face), it says "Sam
 * accepted — you are friends", with "See their places" and a name field when the app has no name
 * for them. Only when something is off (several people answered
 * a forwarded link, an expired link, a late answer after one was accepted) does it list the answers
 * with their warnings and the safety code to compare, and ask who to accept. What they see is always
 * everything I share with friends (a per-friend restriction stays in the friend's details).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { Banner, Button } from '../../components/ui';
import { useContacts } from '../../contacts/ContactsProvider';
import { FriendRequestRow } from '../../contacts/FriendRequestBanner';
import { DEFAULT_SCOPE, type AnswerRow } from '../../contacts/model';
import { linkProblemOf, type LinkProblem } from '../../contacts/problems';
import type { AnswerDetail } from '../../contacts/service';
import { Card, NameField, ProblemBanner, SafetyCodeGrid, Strong, TrustBadge, WarningBanner, shortKey } from '../../contacts/ui';
import { useData } from '../../data/DataProvider';
import { ToggleRow } from '../../firstLaunch/ToggleRow';
import { useLayout } from '../../hooks/useLayout';
import { useI18n } from '../../i18n';
import { Muted, Section, StorageScreen } from '../../storage/components';

function AnswerCard({ row, detail, invitationId }: { row: AnswerRow; detail: AnswerDetail; invitationId: string }) {
  const { t, locale } = useI18n();
  const svc = useContacts();
  const { sizeClass } = useLayout();
  const faceToFace = svc?.faceToFaceOwner(invitationId) === row.owner;
  const [open, setOpen] = useState(false);
  const [showCode, setShowCode] = useState(faceToFace ? false : row.confirm);
  const [name, setName] = useState(detail.names[row.owner] ?? '');
  const follow = row.location !== undefined;
  const [verified, setVerified] = useState(faceToFace);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LinkProblem | null>(null);
  const [accepted, setAccepted] = useState<{
    follow: boolean;
    shares: boolean;
  } | null>(null);
  const label = name || detail.names[row.owner] || shortKey(row.owner);
  const testID = `answer-${row.owner.slice(8, 16)}`;

  const accept = async () => {
    if (!svc) return;
    setBusy(true);
    setProblem(null);
    try {
      await svc.acceptAnswer(invitationId, row.owner, {
        name: name || detail.names[row.owner] || '',
        share: DEFAULT_SCOPE,
        follow,
        verified,
      });
      setAccepted({ follow, shares: true });
      setOpen(false);
    } catch (e) {
      setProblem(linkProblemOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card testID={testID}>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <Strong>{row.accepted ? t('answers.acceptedTitle', { name: label }) : t('answers.requestTitle', { name: label })}</Strong>
        <TrustBadge verified={faceToFace || (detail.known[row.owner] && verified)} checkable={row.location !== undefined} testID={`${testID}-badge`} />
      </View>
      <Muted>
        {t('answers.received', {
          date: new Date(row.created).toLocaleString(locale, {
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
        })}
      </Muted>
      {faceToFace && <Muted testID={`${testID}-face`}>{t('answers.faceToFace')}</Muted>}
      {row.warnings.includes('after-expiry') && !row.accepted && <WarningBanner warning="after-expiry" name={label} testID={`${testID}-after-expiry`} />}
      {row.warnings.includes('uncheckable') && <Muted testID={`${testID}-uncheckable`}>{t('answers.uncheckable')}</Muted>}

      {showCode ? (
        <View style={{ gap: 6 }}>
          <Muted>{t('answers.compare', { name: label })}</Muted>
          <SafetyCodeGrid groups={detail.safety[row.owner] ?? []} wide={sizeClass !== 'compact'} testID={`${testID}-code`} />
        </View>
      ) : (
        <Button kind="secondary" label={t('answers.showCode')} onPress={() => setShowCode(true)} testID={`${testID}-show-code`} />
      )}

      {row.accepted && accepted && (
        <View style={{ gap: 4 }} testID="answers-friends">
          <Strong>{t('answers.friendsTitle', { name: label })}</Strong>
          <Muted>{t(`answers.friends.${accepted.follow ? (accepted.shares ? 'both' : 'iSee') : accepted.shares ? 'theySee' : 'none'}`, { name: label })}</Muted>
        </View>
      )}
      {row.accepted ? null : open ? (
        <View style={{ gap: 10 }}>
          <NameField label={t('answers.name')} value={name} onChange={setName} testID={`${testID}-name`} />
          {!faceToFace && <ToggleRow label={t('contacts.compared')} help={t('contacts.comparedHelp')} value={verified} onChange={setVerified} testID={`${testID}-verified`} />}
          {row.confirm && <Banner tone="warning">{t('answers.confirmHelp', { name: label })}</Banner>}
          {problem && <ProblemBanner problem={problem} testID={`${testID}-problem`} />}
          <Button label={row.confirm ? t('answers.acceptAnyway') : t('answers.confirm')} onPress={() => void accept()} disabled={busy} testID={`${testID}-confirm`} />
          {busy && <Muted>{t('answers.publishing')}</Muted>}
        </View>
      ) : (
        <Button label={t('answers.accept')} onPress={() => setOpen(true)} testID={`${testID}-accept`} />
      )}
    </Card>
  );
}

/** "Sam accepted — you are friends": the answer accepted (automatically, or just now). */
function AddedCard({ owner, detail }: { owner: string; detail: AnswerDetail }) {
  const { t } = useI18n();
  const router = useRouter();
  const svc = useContacts();
  const { repo } = useData();
  const contact = svc?.contact(owner);
  const known = contact?.name || repo.getPerson(owner)?.displayName || '';
  const [name, setName] = useState('');
  const label = known || detail.names[owner] || t('contacts.someone');
  const both = contact ? contact.follow && contact.share.kind !== 'none' : false;
  return (
    <Card testID="answers-added">
      <Strong testID="answers-friends">{known ? t('friend.addedTitle', { name: known }) : t('friend.addedTitleSomeone')}</Strong>
      <Muted>{both || !contact ? t('friend.addedLead') : t('friend.addedNoStorage', { name: label })}</Muted>
      {svc?.faceToFaceOwner(detail.invitation.id) === owner && <TrustBadge verified checkable testID="answers-added-badge" />}
      {!known && svc && (
        <>
          <NameField label={t('friend.nameIt')} value={name} onChange={setName} testID="answers-added-name" />
          {name.trim() !== '' && <Button kind="secondary" label={t('contacts.rename')} onPress={() => svc.rename(owner, name)} testID="answers-added-rename" />}
        </>
      )}
      <Button label={t('friend.seePlaces')} onPress={() => router.push(`/contacts/${encodeURIComponent(owner)}` as Href)} testID="answers-see-places" />
    </Card>
  );
}

function AnswersScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const svc = useContacts();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const detail = svc && typeof id === 'string' ? svc.answers(id) : null;
  const [removing, setRemoving] = useState(false);
  if (!detail || typeof id !== 'string') {
    return (
      <StorageScreen title={t('answers.title')} testID="answers-screen">
        <Muted testID="answers-missing">{t('answers.missing')}</Muted>
        <Button kind="secondary" label={t('friend.title')} onPress={() => router.replace('/invite')} />
      </StorageScreen>
    );
  }
  const accepted = detail.invitation.accepted;
  const acceptedName = accepted ? detail.names[accepted] || shortKey(accepted) : '';
  const late = detail.warnings.includes('late-after-accept');
  // One answer from afar, nothing to warn about: the friend request itself, Accept or Refuse.
  const requests = svc ? svc.friendRequests().filter((r) => r.invitationId === id) : [];
  const simple = !accepted && detail.warnings.length === 0 && detail.rows.length === 1 && requests.length === 1;
  const rows = (accepted && !late) || simple ? [] : detail.rows;
  return (
    <StorageScreen title={accepted && !late ? t('friend.addedScreen') : t('answers.title')} testID="answers-screen">
      {accepted && !late && <AddedCard owner={accepted} detail={detail} />}
      {simple && <FriendRequestRow r={requests[0]!} testID="answers-request" />}
      {rows.length > 0 && (
        <Section title={detail.warnings.includes('several') ? t('friend.chooseTitle') : t('friend.confirmTitle')}>
          {detail.warnings.includes('several') && <Muted testID="answers-choose">{t('friend.chooseLead')}</Muted>}
          {detail.warnings.map((w) => (
            <WarningBanner key={w} warning={w} name={w === 'late-after-accept' ? acceptedName : ''} />
          ))}
          {late && accepted && svc && (
            <Button
              kind="danger"
              label={t('answers.revokeFirst', { name: acceptedName })}
              onPress={() => {
                setRemoving(true);
                void svc.removeContact(accepted).finally(() => setRemoving(false));
              }}
              disabled={removing || !svc.contact(accepted)}
              testID="answers-revoke-first"
            />
          )}
          {detail.rejected > 0 && <Muted>{t('answers.rejected', { count: detail.rejected })}</Muted>}
          {rows.map((r) => (
            <AnswerCard key={r.owner} row={r} detail={detail} invitationId={id} />
          ))}
        </Section>
      )}
      {accepted && <Button kind="secondary" label={t('contacts.open')} onPress={() => router.push('/contacts')} testID="answers-contacts" />}
    </StorageScreen>
  );
}

export default function AnswersRoute() {
  return (
    <DataGate>
      <AnswersScreen />
    </DataGate>
  );
}
