/**
 * An invitation opened (spec "Adding a friend"): the friend has nothing to choose. The link is
 * checked against the inviter's index (read only at the address in the link, and it must list the
 * link); the screen says "Sam invites you to see their places", one sentence on what is shared, and
 * ONE button, "Accept". Sharing is mutual and on by default (everything I share with friends, never
 * my private places). Then the last step so that they add me: show my answer as a QR code when we
 * are side by side (they tap "Scan"), or send it by message (they just open it). Their places shared
 * with friends show right away with the invitation key. The paste field shows only when no link
 * came with the screen (fallback); any other kind of link pasted there opens where it belongs.
 *
 * An invitation that carries a space on the inviter's server (hosted/friendHost.ts): without a
 * storage, "Accept" also makes my space there and connects it (no question), waits for it, then
 * answers with my places shared back (my app publishes at once: no "No storage", the friendship
 * can be verified), and the recovery kit follows (a guest's keys are never on the server). With a
 * storage, the space is given back. Either way, no import offer afterwards (firstLaunch/emptyOffer.ts).
 *
 * A pre-accepted link (spec "Pre-accepted links"): answered as such once my space is connected (my
 * answer in my space, with the proof of the link secret; the inviter accepts it by itself), then
 * straight to the map: no kit step, nothing to send back. Coming from the first launch's one
 * screen, this screen only says it is preparing. A link whose space was already taken says so (or,
 * when we are already friends, says that).
 */
import { useEffect, useReducer, useRef, useState } from 'react';
import type { InviteHost } from '@triangulair/sync';
import { ActivityIndicator, View } from 'react-native';
import { useRouter } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { Button } from '../../components/ui';
import { useContacts } from '../../contacts/ContactsProvider';
import { shareMessage } from '../../contacts/links';
import { receiveReducer } from '../../contacts/model';
import { takePendingLink } from '../../contacts/pending';
import { LinkProblemError, linkProblemOf, type LinkProblem } from '../../contacts/problems';
import type { OpenedInvitation } from '../../contacts/service';
import { Card, LinkActions, PasteField, ProblemBanner, QrCode, Strong, TrustBadge } from '../../contacts/ui';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { useIdentity, useReadyIdentity } from '../../identity/IdentityProvider';
import { markInvited } from '../../firstLaunch/emptyOffer';
import { hostedPlan, redeemHostedInvite, releaseHostedInvite } from '../../hosted/friendHost';
import { JoinError } from '../../hosted/api';
import { PENDING_KEY, pendingChanged } from '../../hosted/HostedStorage';
import { useStorage } from '../../storage/StorageProvider';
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
  /** Came with « Continuer » of the one-step first screen: only the progress shows. */
  const [auto, setAuto] = useState(false);
  const { open } = useOpenLink();
  const { secrets } = useIdentity();
  const storage = useStorage();
  // The service is made again once my storage is connected: answer with the current one.
  const svcRef = useRef(svc);
  svcRef.current = svc;
  const linkRef = useRef('');
  /** My space on the inviter's server is being made and connected. */
  const [preparing, setPreparing] = useState(false);

  /** An invitation is checked here; any other link opens where it belongs. */
  const submit = async (value: string) => {
    setNotice(null);
    if (classifyLink(value)?.kind === 'invitation') return check(value, faceToFace);
    setNotice(await open(value, { faceToFace }));
  };

  const check = async (link: string, f2f: boolean) => {
    if (!svc) return;
    linkRef.current = link;
    dispatch({ type: 'submit', link });
    try {
      const o = await svc.openInvitation(link, { faceToFace: f2f });
      // Single use: its space was taken and the answer accepted already.
      if (o.preAccepted && o.used) throw new LinkProblemError('used');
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
      setAuto(!!p.accept);
      void check(p.text, p.faceToFace);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc]);

  /** Makes and connects my space on the inviter's server; `ok` once I can publish. */
  const joinHosted = async (h: InviteHost): Promise<'ok' | 'used' | 'failed'> => {
    setPreparing(true);
    try {
      const config = await redeemHostedInvite(h, me.profile.name);
      await secrets?.set(PENDING_KEY, JSON.stringify(config));
      pendingChanged();
      // HostedAutoStorage connects it; my app can publish once my sharing address is known.
      const until = Date.now() + 45_000;
      while (Date.now() < until && !svcRef.current?.canInvite()) await new Promise((r) => setTimeout(r, 300));
      return 'ok';
    } catch (e) {
      // Refused (no credits left, used, expired): their invitation without a space, as before.
      console.warn('Hosted space not made', e);
      return e instanceof JoinError && e.problem === 'usedInvite' ? 'used' : 'failed';
    } finally {
      setPreparing(false);
    }
  };

  const accept = async () => {
    if (!svc || !opened) return;
    dispatch({ type: 'answer' });
    setAnswerProblem(null);
    try {
      let s = svc;
      let token = opened.token;
      let joined = false;
      const plan = hostedPlan({ offer: !!opened.hosted, hasStorage: svc.canInvite() || !!storage.state.current });
      if (plan === 'release') void releaseHostedInvite(opened.hosted!);
      if (plan === 'redeem') {
        const j = await joinHosted(opened.hosted!);
        // Single use: someone already took this link's space. Nothing is answered.
        if (j === 'used' && opened.preAccepted) throw new LinkProblemError('used');
        joined = j === 'ok';
        if (joined && svcRef.current && svcRef.current !== svc) {
          s = svcRef.current;
          token = (await s.openInvitation(linkRef.current, { faceToFace: opened.faceToFace })).token;
        }
      }
      const r = await s.answerInvitation(token, {
        name: opened.name,
        // Also without a storage: they see my places once I connect one (« friend.noStorage »).
        shareBack: true,
        verified: opened.faceToFace,
        from: me.profile.name,
        // My space on their server is connected: a pre-accepted link is answered as such.
        preAccepted: joined && !!opened.preAccepted,
      });
      // They already see their friend's places: never "Import from Google…" afterwards.
      markInvited(me.record.owner);
      setDelivered(r.delivered);
      dispatch({ type: 'answered', returnLink: r.link });
      // One step: friends both ways already, straight to the map (the kit is asked later, gently).
      if (r.preAccepted || (opened.preAccepted && joined && r.delivered)) router.dismissTo('/');
      // My new hosted space: the recovery kit now (nothing to send back when the answer was dropped).
      else if (joined && r.delivered && !opened.faceToFace) router.replace('/welcome/guest-kit');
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

      {(state.step === 'verified' || state.step === 'answering') && opened && auto && opened.preAccepted && !answerProblem && (
        <Card testID="received-joining">
          <View style={{ alignItems: 'center', gap: 8, padding: 16 }}>
            <ActivityIndicator color={c.accent} />
            <Muted>{name ? t('preInvite.joining', { name }) : t('preInvite.joiningSomeone')}</Muted>
          </View>
        </Card>
      )}

      {(state.step === 'verified' || state.step === 'answering') && opened && !(auto && opened.preAccepted && !answerProblem) && (
        <Card testID="received-verified">
          <Strong testID="received-title">{name ? t('friend.invites', { name }) : t('friend.invitesSomeone')}</Strong>
          {opened.known && <Muted>{t('received.known', { name: shownName })}</Muted>}
          <Muted testID="received-what">{opened.preAccepted && !storage.state.current ? t('preInvite.lead') : t('friend.lead')}</Muted>
          {opened.faceToFace && <TrustBadge verified checkable testID="received-badge" />}
          {!svc?.canInvite() && (opened.hosted && !storage.state.current ? <Muted testID="received-hosted">{t('hostedFriend.included')}</Muted> : <Muted testID="received-no-storage">{t('friend.noStorage')}</Muted>)}
          {answerProblem && <ProblemBanner problem={answerProblem} testID="received-answer-problem" />}
          {answerProblem === 'used' ? (
            <Button kind="secondary" label={t('received.toMap')} onPress={() => router.replace('/')} testID="received-map" />
          ) : (
            <Button label={t('friend.accept')} onPress={() => void accept()} disabled={state.step === 'answering'} testID="received-answer" />
          )}
          {state.step === 'answering' && <ActivityIndicator color={c.accent} />}
          {preparing && <Muted testID="received-hosted-preparing">{t('hostedFriend.preparing')}</Muted>}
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
