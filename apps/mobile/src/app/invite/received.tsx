/**
 * "I received an invitation" (spec "Invitation link and return link", steps 2–3), as three plain
 * steps: (1) the link is checked against the inviter's index (read only at the address in the link,
 * and it must list the link); the screen says who invited me and what accepting does; (2) one
 * button accepts (I name the person; the safety code is shown and explained); (3) "send this answer
 * back" (share / copy / QR), then a clear "done". Their places shared with friends show right away
 * with the invitation key; they choose what I see once they open my answer. Any other kind of link
 * pasted here opens where it belongs (links/useOpenLink.ts).
 */
import { useEffect, useReducer, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useRouter } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { Button } from '../../components/ui';
import { useContacts } from '../../contacts/ContactsProvider';
import { shareMessage } from '../../contacts/links';
import { receiveReducer } from '../../contacts/model';
import { takePendingLink } from '../../contacts/pending';
import { linkProblemOf, type LinkProblem } from '../../contacts/problems';
import type { OpenedInvitation } from '../../contacts/service';
import { Card, LinkActions, NameField, PasteField, ProblemBanner, QrCode, SafetyCodeGrid, Steps, Strong, TrustBadge } from '../../contacts/ui';
import { ToggleRow } from '../../firstLaunch/ToggleRow';
import { useLayout } from '../../hooks/useLayout';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { useReadyIdentity } from '../../identity/IdentityProvider';
import { classifyLink } from '../../links/classify';
import type { OpenNotice } from '../../links/notice';
import { OpenNoticeView } from '../../links/OpenNoticeView';
import { useOpenLink } from '../../links/useOpenLink';
import { Muted, Section, StorageScreen } from '../../storage/components';

function ReceivedScreen() {
  const { t } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const svc = useContacts();
  const me = useReadyIdentity();
  const { sizeClass } = useLayout();
  const [state, dispatch] = useReducer(receiveReducer, { step: 'idle' });
  const [text, setText] = useState('');
  const [opened, setOpened] = useState<OpenedInvitation | null>(null);
  const [name, setName] = useState('');
  const [shareBack, setShareBack] = useState(true);
  const [answerProblem, setAnswerProblem] = useState<LinkProblem | null>(null);
  const [faceToFace, setFaceToFace] = useState(false);
  const [notice, setNotice] = useState<OpenNotice | null>(null);
  const [sent, setSent] = useState(false);
  const { open } = useOpenLink();

  /** An invitation is checked here; any other link opens where it belongs. */
  const submit = async (value: string) => {
    setNotice(null);
    if (classifyLink(value)?.kind === 'invitation') return check(value, faceToFace);
    setNotice(await open(value, { faceToFace }));
  };

  const check = async (link: string, f2f: boolean) => {
    if (!svc) return;
    dispatch({ type: 'submit', link });
    try {
      const o = await svc.openInvitation(link, { faceToFace: f2f });
      setOpened(o);
      setName(o.name);
      dispatch({ type: 'checked', opened: { owner: o.owner, expires: o.expires, known: o.known } });
    } catch (e) {
      dispatch({ type: 'failed', problem: linkProblemOf(e) });
    }
  };

  // A link handed over by a deep link, the first launch or the face-to-face scanner.
  useEffect(() => {
    if (!svc || state.step !== 'idle') return;
    const p = takePendingLink();
    if (p) {
      setText(p.text);
      setFaceToFace(p.faceToFace);
      void check(p.text, p.faceToFace);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc]);

  const answer = async () => {
    if (!svc || !opened) return;
    dispatch({ type: 'answer' });
    setAnswerProblem(null);
    try {
      const r = await svc.answerInvitation(opened.token, { name, shareBack: shareBack && svc.canInvite() });
      dispatch({ type: 'answered', returnLink: r.link });
    } catch (e) {
      setAnswerProblem(linkProblemOf(e));
      dispatch({ type: 'failed', problem: linkProblemOf(e) });
    }
  };

  const shownName = name || t('contacts.someone');

  const step = state.step === 'answered' ? (sent ? 4 : 3) : state.step === 'verified' || state.step === 'answering' ? 2 : 1;
  const inviter = opened?.known && opened.name ? opened.name : null;

  return (
    <StorageScreen title={t('received.title')} testID="received-screen">
      <Steps labels={[t('received.step.open'), t('received.step.accept'), t('received.step.send')]} current={step} testID="received-steps" />
      {(state.step === 'idle' || state.step === 'problem' || state.step === 'checking') && (
        <Section title={t('received.paste')}>
          <Muted>{t('received.lead')}</Muted>
          <PasteField
            label={t('received.linkLabel')}
            value={text}
            onChange={setText}
            onSubmit={() => void submit(text)}
            onPasteOpen={(v) => void submit(v)}
            action={t('received.open')}
            busy={state.step === 'checking'}
            disabled={!svc}
            testID="received"
          />
          {state.step === 'checking' && <Muted testID="received-checking">{t('received.checking')}</Muted>}
          {state.step === 'problem' && <ProblemBanner problem={state.problem} testID="received-problem" />}
          {notice && <OpenNoticeView notice={notice} testID="received-problem" />}
        </Section>
      )}

      {(state.step === 'verified' || state.step === 'answering') && opened && (
        <Card testID="received-verified">
          <Strong>{inviter ? t('received.invitedBy', { name: inviter }) : t('received.verifiedTitle')}</Strong>
          <Muted>{opened.known ? t('received.known', { name: opened.name || t('contacts.someone') }) : t('received.verifiedLead')}</Muted>
          <View style={{ gap: 4 }} testID="received-what">
            <Strong>{t('received.whatTitle')}</Strong>
            {(['see', 'answer', 'choose'] as const).map((k) => (
              <Muted key={k}>{`• ${t(`received.what.${k}`, { name: shownName })}`}</Muted>
            ))}
          </View>
          <NameField label={t('received.whoSent')} help={t('received.whoSentHelp')} value={name} onChange={setName} testID="received-name" />
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <Strong>{t('contacts.safetyTitle')}</Strong>
              <TrustBadge verified={opened.faceToFace} checkable testID="received-badge" />
            </View>
            <Muted>{opened.faceToFace ? t('received.faceToFace') : t('received.compareLater', { name: shownName })}</Muted>
            <SafetyCodeGrid groups={opened.safety} wide={sizeClass !== 'compact'} testID="received-code" />
          </View>
          {svc?.canInvite() ? (
            <ToggleRow label={t('received.shareBack', { name: shownName })} help={t('received.shareBackHelp')} value={shareBack} onChange={setShareBack} testID="received-share-back" />
          ) : (
            <Muted testID="received-no-storage">{t('received.noStorage')}</Muted>
          )}
          {answerProblem && <ProblemBanner problem={answerProblem} testID="received-answer-problem" />}
          <Button label={t('received.answer')} onPress={() => void answer()} disabled={state.step === 'answering'} testID="received-answer" />
          {state.step === 'answering' && <ActivityIndicator color={c.accent} />}
        </Card>
      )}

      {state.step === 'answered' && (
        <Card testID="received-answered">
          <Strong>{t('received.sendBack', { name: shownName })}</Strong>
          <Muted>{state.opened && faceToFace ? t('received.sendBackFace', { name: shownName }) : t('received.sendBackHelp', { name: shownName })}</Muted>
          <LinkActions link={state.returnLink} message={shareMessage(t('received.shareSentence', { name: me.profile.name }), state.returnLink)} testID="received-return" />
          <QrCode value={state.returnLink} ecc="L" size={280} testID="received-qr" label={t('received.qrLabel')} />
          {sent ? (
            <View style={{ gap: 6 }} testID="received-done">
              <Strong>{t('received.doneTitle')}</Strong>
              <Muted>{t('received.doneHelp', { name: shownName })}</Muted>
            </View>
          ) : (
            <>
              <Muted>{t('received.meanwhile', { name: shownName })}</Muted>
              <Button label={t('received.sent')} onPress={() => setSent(true)} testID="received-sent" />
            </>
          )}
          <Button kind="secondary" label={t('received.toMap')} onPress={() => router.replace('/')} testID="received-map" />
          <Button kind="secondary" label={t('contacts.open')} onPress={() => router.push('/contacts')} testID="received-contacts" />
        </Card>
      )}
    </StorageScreen>
  );
}

export default function ReceivedRoute() {
  return (
    <DataGate>
      <ReceivedScreen />
    </DataGate>
  );
}
