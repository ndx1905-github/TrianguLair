/**
 * An invitation opened (spec "Adding a friend"): the friend has nothing to choose. The link is
 * checked against the inviter's index (read only at the address in the link, and it must list the
 * link); the screen says "Sam invites you to see their places", one sentence on what is shared, and
 * ONE button, "Accept". Sharing is mutual and on by default (everything I share with friends, never
 * my private places). Then the last step so that they add me: show my answer as a QR code when we
 * are side by side (they tap "Scan"), or send it by message (they just open it). Their places shared
 * with friends show right away with the invitation key. The paste field shows only when no link
 * came with the screen (fallback); any other kind of link pasted there opens where it belongs.
 */
import { useEffect, useReducer, useRef, useState } from 'react';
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
import { Card, LinkActions, PasteField, ProblemBanner, QrCode, Strong, TrustBadge } from '../../contacts/ui';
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
  const [state, dispatch] = useReducer(receiveReducer, { step: 'idle' });
  const [text, setText] = useState('');
  const [opened, setOpened] = useState<OpenedInvitation | null>(null);
  const [answerProblem, setAnswerProblem] = useState<LinkProblem | null>(null);
  const [faceToFace, setFaceToFace] = useState(false);
  /** My answer was dropped in their storage: nothing to send back. */
  const [delivered, setDelivered] = useState(false);
  const [notice, setNotice] = useState<OpenNotice | null>(null);
  const autoAnswer = useRef(false);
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
      dispatch({
        type: 'checked',
        opened: { owner: o.owner, expires: o.expires, known: o.known },
      });
    } catch (e) {
      dispatch({ type: 'failed', problem: linkProblemOf(e) });
    }
  };

  // A link handed over by a deep link, the first launch or the scanner.
  useEffect(() => {
    if (!svc || state.step !== 'idle') return;
    const p = takePendingLink();
    if (p) {
      setText(p.text);
      setFaceToFace(p.faceToFace);
      autoAnswer.current = !!p.accept;
      void check(p.text, p.faceToFace);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc]);

  const accept = async () => {
    if (!svc || !opened) return;
    dispatch({ type: 'answer' });
    setAnswerProblem(null);
    try {
      const r = await svc.answerInvitation(opened.token, {
        name: opened.name,
        shareBack: svc.canInvite(),
        verified: opened.faceToFace,
        from: me.profile.name,
      });
      setDelivered(r.delivered);
      dispatch({ type: 'answered', returnLink: r.link });
    } catch (e) {
      setAnswerProblem(linkProblemOf(e));
      dispatch({ type: 'failed', problem: linkProblemOf(e) });
    }
  };

  // "Accept" was already tapped on the first launch's screen.
  useEffect(() => {
    if (state.step === 'verified' && autoAnswer.current) {
      autoAnswer.current = false;
      void accept();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.step]);

  const name = opened?.name || '';
  const shownName = name || t('contacts.someone');

  const backQr = state.step === 'answered' ? <QrCode value={state.returnLink} ecc="L" size={280} testID="received-qr" label={t('friend.backQrLabel')} /> : null;
  const backSend =
    state.step === 'answered' ? (
      <LinkActions
        link={state.returnLink}
        message={shareMessage(t('received.shareSentence', { name: me.profile.name }), state.returnLink)}
        shareLabel={t('friend.sendBack', { name: shownName })}
        testID="received-return"
      />
    ) : null;

  return (
    <StorageScreen title={t('friend.receivedTitle')} testID="received-screen">
      {(state.step === 'idle' || state.step === 'problem' || state.step === 'checking') && (
        <Section title={t('received.paste')}>
          {state.step === 'checking' ? (
            <View style={{ alignItems: 'center', gap: 8, padding: 16 }}>
              <ActivityIndicator color={c.accent} />
              <Muted testID="received-checking">{t('received.checking')}</Muted>
            </View>
          ) : (
            <>
              <Muted>{t('received.lead')}</Muted>
              <PasteField
                label={t('received.linkLabel')}
                value={text}
                onChange={setText}
                onSubmit={() => void submit(text)}
                onPasteOpen={(v) => void submit(v)}
                action={t('received.open')}
                disabled={!svc}
                testID="received"
              />
            </>
          )}
          {state.step === 'problem' && <ProblemBanner problem={state.problem} testID="received-problem" />}
          {notice && <OpenNoticeView notice={notice} testID="received-problem" />}
        </Section>
      )}

      {(state.step === 'verified' || state.step === 'answering') && opened && (
        <Card testID="received-verified">
          <Strong testID="received-title">{name ? t('friend.invites', { name }) : t('friend.invitesSomeone')}</Strong>
          {opened.known && <Muted>{t('received.known', { name: shownName })}</Muted>}
          <Muted testID="received-what">{t('friend.lead')}</Muted>
          {opened.faceToFace && <TrustBadge verified checkable testID="received-badge" />}
          {!svc?.canInvite() && <Muted testID="received-no-storage">{t('friend.noStorage')}</Muted>}
          {answerProblem && <ProblemBanner problem={answerProblem} testID="received-answer-problem" />}
          <Button label={t('friend.accept')} onPress={() => void accept()} disabled={state.step === 'answering'} testID="received-answer" />
          {state.step === 'answering' && <ActivityIndicator color={c.accent} />}
        </Card>
      )}

      {state.step === 'answered' && (
        <Card testID="received-answered">
          <Strong>{t('friend.acceptedTitle', { name: shownName })}</Strong>
          {!(delivered && !faceToFace) && <Muted>{t('friend.lastStep', { name: shownName })}</Muted>}
          {delivered && !faceToFace ? (
            <>
              <Muted testID="received-delivered">{t('freq.delivered', { name: shownName })}</Muted>
              <Muted>{t('freq.deliveredFallback', { name: shownName })}</Muted>
              {backSend}
            </>
          ) : faceToFace ? (
            <>
              <Muted>{t('friend.showBack', { name: shownName })}</Muted>
              {backQr}
              <Muted>{t('friend.sendBackHelp', { name: shownName })}</Muted>
              {backSend}
            </>
          ) : (
            <>
              {backSend}
              <Muted>{t('friend.showBack', { name: shownName })}</Muted>
              {backQr}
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
