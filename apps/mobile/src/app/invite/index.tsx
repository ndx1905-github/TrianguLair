/**
 * "Invite a friend" (T-208, spec "Invitation link and return link", "Later, at the right moment"),
 * as three plain steps: (1) share this link (share sheet, copy, QR code), (2) wait for their answer:
 * they send a link back, pasted here (any link: another kind goes where it belongs), (3) accept it
 * on the answers screen. Needs a storage (its index vouches for the link), and publishes the index
 * that lists the link before showing it. The pending invitations follow, with their status, expiry
 * and a cancel button.
 */
import { useEffect, useReducer, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { Banner, Button } from '../../components/ui';
import { useContacts } from '../../contacts/ContactsProvider';
import { shareMessage } from '../../contacts/links';
import { takePendingLink } from '../../contacts/pending';
import { daysLeft, inviteReducer, isPending, needsAttention, type InvitationPhase } from '../../contacts/model';
import { linkProblemOf, type LinkProblem } from '../../contacts/problems';
import type { InvitationView } from '../../contacts/service';
import { Card, LinkActions, NameField, PasteField, ProblemBanner, QrCode, Steps, Strong } from '../../contacts/ui';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { useReadyIdentity } from '../../identity/IdentityProvider';
import { classifyLink } from '../../links/classify';
import type { OpenNotice } from '../../links/notice';
import { OpenNoticeView } from '../../links/OpenNoticeView';
import { linkOriginIsPlaceholder } from '../../links/origin';
import { useOpenLink } from '../../links/useOpenLink';
import { Muted, Section, StorageScreen } from '../../storage/components';
import { StorageNeeded, useStorageForSharing } from '../../storage/useStorageForSharing';

function phaseText(t: (k: string, p?: Record<string, string | number>) => string, i: InvitationView, now: number): string {
  const p: InvitationPhase = i.phase;
  if (p === 'waiting') {
    const days = daysLeft(i.expires, now);
    return t('inviting.phase.waiting', { days, count: days });
  }
  return t(`inviting.phase.${p}`, { count: i.responders });
}

function PendingRow({ i, onCancel, busy }: { i: InvitationView; onCancel: () => void; busy: boolean }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const c = useUiColors();
  const now = Date.now();
  return (
    <Card testID={`invitation-${i.id}`}>
      <Strong>{i.name || t('inviting.unnamed', { date: new Date(i.created).toLocaleDateString(locale, { month: 'long', day: 'numeric' }) })}</Strong>
      <Text style={{ color: needsAttention(i.phase) ? c.warning : c.textMuted, fontSize: 14, fontWeight: needsAttention(i.phase) ? '700' : '400' }} maxFontSizeMultiplier={2} testID={`invitation-${i.id}-phase`}>
        {phaseText(t, i, now)}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {i.responders > 0 && <Button label={t('inviting.seeAnswers')} onPress={() => router.push(`/invite/answers?id=${encodeURIComponent(i.id)}` as Href)} testID={`invitation-${i.id}-answers`} />}
        {i.phase === 'cancelled' || i.phase === 'expired' ? null : <Button kind="secondary" label={t('inviting.cancel')} onPress={onCancel} disabled={busy} testID={`invitation-${i.id}-cancel`} />}
      </View>
    </Card>
  );
}

function InviteScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const svc = useContacts();
  const me = useReadyIdentity();
  const sharing = useStorageForSharing();
  const { open } = useOpenLink();
  const [name, setName] = useState('');
  const [state, dispatch] = useReducer(inviteReducer, { step: 'idle' });
  const [answer, setAnswer] = useState('');
  const [answerBusy, setAnswerBusy] = useState(false);
  const [answerProblem, setAnswerProblem] = useState<LinkProblem | null>(null);
  const [answerNotice, setAnswerNotice] = useState<OpenNotice | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  // A return link that could not be opened from a deep link: shown in the field.
  useEffect(() => {
    const p = takePendingLink();
    if (p && classifyLink(p.text)?.kind === 'return') setAnswer(p.text);
  }, []);

  const create = async () => {
    if (!svc || !sharing.ensure('invite', '/invite')) return;
    dispatch({ type: 'create' });
    try {
      const r = await svc.createInvitation({ name });
      dispatch({ type: 'created', ...r });
    } catch (e) {
      dispatch({ type: 'failed', problem: linkProblemOf(e) });
    }
  };

  /** Their answer, or any other link: it opens where it belongs (an invitation, a list…). */
  const openAnswer = async (text: string) => {
    if (!svc) return;
    setAnswerBusy(true);
    setAnswerProblem(null);
    setAnswerNotice(null);
    try {
      if (classifyLink(text)?.kind !== 'return') {
        const notice = await open(text);
        if (notice) setAnswerNotice(notice);
        else setAnswer('');
        return;
      }
      const r = await svc.receiveAnswer(text);
      setAnswer('');
      router.push(`/invite/answers?id=${encodeURIComponent(r.invitationId)}` as Href);
    } catch (e) {
      setAnswerProblem(linkProblemOf(e));
    } finally {
      setAnswerBusy(false);
    }
  };

  const cancel = async (id: string) => {
    if (!svc) return;
    setCancelling(id);
    try {
      await svc.cancelInvitation(id);
    } catch {
      // Withdrawn locally; published at the next sync.
    } finally {
      setCancelling(null);
    }
  };

  const pending = svc ? svc.invitations().filter((i) => isPending(i.phase)) : [];
  const myName = me.profile.name;
  const current = state.step === 'ready' ? pending.find((i) => i.id === state.id) : undefined;
  const step = state.step !== 'ready' ? 1 : current && current.responders > 0 ? 3 : 2;
  const forName = (state.step === 'ready' && current?.name) || name.trim() || t('contacts.someone');

  const answerField = (
    <>
      <PasteField
        label={t('inviting.answerLabel')}
        value={answer}
        onChange={setAnswer}
        onSubmit={() => void openAnswer(answer)}
        onPasteOpen={(v) => void openAnswer(v)}
        action={t('inviting.answerOpen')}
        busy={answerBusy}
        disabled={!svc}
        testID="answer"
      />
      {answerProblem && <ProblemBanner problem={answerProblem} testID="answer-problem" />}
      {answerNotice && <OpenNoticeView notice={answerNotice} testID="answer-problem" />}
    </>
  );

  return (
    <StorageScreen title={t('inviting.title')} testID="invite-screen">
      <Steps labels={[t('inviting.step.share'), t('inviting.step.wait'), t('inviting.step.accept')]} current={step} testID="invite-steps" />
      <Section title={t('inviting.new')}>
        {sharing.loaded && !sharing.connected ? (
          <StorageNeeded reason="invite" returnTo="/invite" />
        ) : state.step === 'ready' ? (
          <>
            <Card testID="invite-ready">
              <Strong>{t('inviting.readyTitle', { name: forName })}</Strong>
              <Muted>{t('inviting.readyLead')}</Muted>
              <LinkActions link={state.link} message={shareMessage(t('inviting.shareSentence', { name: myName }), state.link)} testID="invite" />
              <QrCode value={state.link} testID="invite-qr" label={t('inviting.qrLabel')} />
              <Muted>{t('inviting.readyHelp', { days: daysLeft(state.expires, Date.now()) })}</Muted>
            </Card>
            <Card testID="invite-waiting">
              <Strong>{step === 3 ? t('inviting.answeredTitle', { name: forName }) : t('inviting.waitingTitle', { name: forName })}</Strong>
              {step === 3 && current ? (
                <Button label={t('inviting.seeAnswers')} onPress={() => router.push(`/invite/answers?id=${encodeURIComponent(current.id)}` as Href)} testID="invite-waiting-answers" />
              ) : (
                <Muted>{t('inviting.waitingHelp', { name: forName })}</Muted>
              )}
              {answerField}
            </Card>
            <Button kind="secondary" label={t('inviting.another')} onPress={() => { setName(''); dispatch({ type: 'reset' }); }} testID="invite-another" />
          </>
        ) : (
          <>
            <Muted>{t('inviting.how')}</Muted>
            <Muted>{t('inviting.lead')}</Muted>
            {linkOriginIsPlaceholder() && <Banner tone="warning" testID="invite-placeholder-links">{t('linkOrigin.placeholderWarning')}</Banner>}
            <NameField label={t('inviting.forWhom')} help={t('inviting.forWhomHelp')} value={name} onChange={setName} testID="invite-name" />
            {state.step === 'problem' && <ProblemBanner problem={state.problem} testID="invite-problem" />}
            {state.step === 'creating' && <Banner testID="invite-creating">{t('inviting.creating')}</Banner>}
            <Button label={t('inviting.create')} onPress={() => void create()} disabled={!svc || state.step === 'creating'} testID="invite-create" />
          </>
        )}
      </Section>

      {state.step !== 'ready' && (
        <Section title={t('inviting.answerTitle')}>
          <Muted>{t('inviting.answerHelp')}</Muted>
          {answerField}
        </Section>
      )}

      <Section title={t('inviting.pending')}>
        {pending.length === 0 ? (
          <Muted testID="invite-none">{t('inviting.noneOpen')}</Muted>
        ) : (
          pending.map((i) => <PendingRow key={i.id} i={i} busy={cancelling === i.id} onCancel={() => void cancel(i.id)} />)
        )}
      </Section>

      <Section title={t('inviting.more')}>
        <Button kind="secondary" label={t('face.open')} onPress={() => router.push('/invite/face')} testID="invite-face" />
        <Button kind="secondary" label={t('open.title')} onPress={() => router.push('/open')} testID="invite-open-link" />
        <Button kind="secondary" label={t('contacts.open')} onPress={() => router.push('/contacts')} testID="invite-contacts" />
      </Section>
    </StorageScreen>
  );
}

export default function InviteRoute() {
  return (
    <DataGate>
      <InviteScreen />
    </DataGate>
  );
}
