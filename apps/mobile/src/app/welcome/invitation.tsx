import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, TextInput } from 'react-native';
import { Redirect, useRouter } from 'expo-router';

import { Banner, Button } from '../../components/ui';
import { linkProblemOf, type LinkProblem } from '../../contacts/problems';
import { PasteField, ProblemBanner } from '../../contacts/ui';
import { checkInvitationText, type CheckedLink } from '../../contacts/verify';
import { linkName, withName } from '../../contacts/links';
import { setAcceptOnOpen } from '../../contacts/pending';
import { useUiColors } from '../../hooks/useUiColors';
import { classifyLink } from '../../links/classify';
import type { OpenNotice } from '../../links/notice';
import { OpenNoticeView } from '../../links/OpenNoticeView';
import { useOpenLink } from '../../links/useOpenLink';
import { Frame } from '../../firstLaunch/Frame';
import { markInvited } from '../../firstLaunch/emptyOffer';
import { useI18n } from '../../i18n';
import { useIdentity } from '../../identity/IdentityProvider';
import { hostedInviteState } from '../../hosted/friendHost';
import { markOneStepJoin } from '../../hosted/pending';
import { createHandoff, pointInstallAt } from '../../install/handoff';
import { InstallCard, InstallScreen, useInstallGuide } from '../../install/InstallScreen';
import { installAdvice, platformOf } from '../../install/platform';
import { currentBrowser } from '../../links/iosLinks';
import { NEXTCLOUD_BUILD } from '../../nextcloud/env';
import { useNextcloud } from '../../nextcloud/state';

/**
 * "I received a link" (spec "Three entry points", "Adding a friend", "Opening any link"): paste the
 * link (it does not always survive the installation) or come from it. An invitation is checked
 * against the inviter's index right away (no key of mine is needed for that); then ONE screen:
 * "Sam invites you to see their places", my first name and "Accept", which creates my identity and
 * answers as soon as it exists (PendingInvitation, without asking again). On the web that is the
 * whole first launch; on a phone the app lock step still follows (it may be on by default). Any other link is
 * recognized too: a link from my other device opens "I already have TrianguLair", a public page
 * opens, and a list or an answer says to set the app up first.
 *
 * A pre-accepted link (one-step hosted invitations, spec "Pre-accepted links"): the only screen is
 * « {name} vous invite », my first name (prefilled when the inviter typed one) and « Continuer »;
 * then the map with their places, my space made and connected, our friendship both ways, with
 * nothing to confirm on either side. The recovery kit waits (gentle reminders, hosted/pending.ts).
 * A link whose space someone already took says so before anything is made on this device.
 *
 * In a browser tab whose storage the installed app will not see (iPhone, iPad; install/platform.ts)
 * the invitation does nothing here: « Installez d'abord TrianguLair sur votre écran d'accueil »,
 * the invitation carried into the installed app (install/handoff.ts), where everything connects;
 * « Je ne peux pas installer » at the bottom goes on here, with a warning. Where the installed app
 * shares the tab's storage (Android's Chrome, Edge, Samsung Internet), installing is only offered.
 */
export default function InvitationEntry() {
  const { state, secrets, create, prepare } = useIdentity();
  const { t } = useI18n();
  const c = useUiColors();
  const [myName, setMyName] = useState('');
  const [creating, setCreating] = useState(false);
  const [inviter, setInviter] = useState('');
  const router = useRouter();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LinkProblem | null>(null);
  const [ok, setOk] = useState<CheckedLink | null>(null);
  const [notice, setNotice] = useState<OpenNotice | null>(null);
  /** Came with the link (a deep link): checking it shows a spinner, not the paste field. */
  const [fromLink, setFromLink] = useState(false);
  const { open } = useOpenLink();
  /** A pre-accepted link (one step): nothing to accept, only my first name. */
  const pre = !!ok?.host?.pre;
  const [advice] = useState(() => (typeof navigator !== 'undefined' && typeof window !== 'undefined' ? installAdvice(platformOf(currentBrowser())) : 'none'));
  const steps = useInstallGuide();
  /** « Je ne peux pas installer »: on here anyway. */
  const [here, setHere] = useState(false);
  const installFirst = advice === 'install-first' && !!steps && !here;
  const nc = useNextcloud();
  const handed = useRef(false);
  // The installed app starts on this invitation (its start address points at a handoff).
  useEffect(() => {
    if (!installFirst || !ok || handed.current || !NEXTCLOUD_BUILD || !nc.urls) return;
    handed.current = true;
    const urls = nc.urls;
    void createHandoff(urls.api, withName(ok.link, inviter))
      .then((h) => h && pointInstallAt(urls.web, h))
      .catch(() => undefined);
  }, [installFirst, ok, nc.urls, inviter]);

  const check = async (value: string) => {
    setBusy(true);
    setProblem(null);
    setOk(null);
    setNotice(null);
    try {
      const kind = classifyLink(value)?.kind;
      if (kind !== 'invitation') {
        setNotice(await open(value));
        return;
      }
      const r = await checkInvitationText(value);
      const hint = linkName(value);
      // Single use: a link whose space was taken is refused here, before any identity is made.
      if (r.host?.pre && (r.host.used || (await hostedInviteState(r.host.host)) === 'used')) {
        setInviter(hint);
        setProblem('used');
        return;
      }
      await secrets?.set('pending-invitation', withName(r.link, hint));
      setInviter(hint);
      if (r.host?.pre && r.host.name) setMyName((n) => n || r.host!.name!);
      setOk(r);
      void prepare().catch(() => {});
    } catch (e) {
      setProblem(linkProblemOf(e));
    } finally {
      setBusy(false);
    }
  };

  // Came from the link itself (deep link): it is already waiting.
  useEffect(() => {
    if (!secrets) return;
    void secrets.get('pending-invitation').then((l) => {
      if (l) {
        setText(l);
        setFromLink(true);
        void check(l);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secrets]);

  const acceptAndCreate = async () => {
    setCreating(true);
    try {
      // Straight to the map, where the invitation is accepted (the storage can wait: Settings, or
      // comes with the invitation: app/invite/received.tsx). They see their friend's places: no
      // import offer, ever (firstLaunch/emptyOffer.ts).
      markInvited();
      // One step: the recovery kit is asked later, gently (hosted/pending.ts guestKitLevel).
      if (pre) markOneStepJoin(Date.now());
      await create({ name: myName.trim(), avatar: null }, 'done');
      setAcceptOnOpen(true);
      router.replace('/');
    } catch (e) {
      console.error('Identity not created', e);
      setCreating(false);
    }
  };

  if (state.kind === 'ready' && !creating) return <Redirect href="/" />;
  if (fromLink && busy && !ok && !problem && !notice) {
    return (
      <Frame title={t('invite.title')} testID="welcome-invitation-checking">
        <ActivityIndicator color={c.accent} />
      </Frame>
    );
  }
  if (installFirst && ok && steps) {
    return <InstallScreen steps={steps} invitation={withName(ok.link, inviter)} onHere={() => setHere(true)} hereLabel={t('install.cantInstall')} hereWarning={t('install.cantWarning')} />;
  }
  const card = advice === 'suggest' && steps ? <InstallCard steps={steps} /> : null;
  if (pre && ok) {
    return (
      <Frame
        title={inviter ? t('preInvite.title', { name: inviter }) : t('preInvite.titleSomeone')}
        lead={t('preInvite.lead')}
        testID="welcome-invitation-screen"
        actions={<Button label={t('common.continue')} onPress={() => void acceptAndCreate()} disabled={creating} testID="invite-continue" />}
      >
        <Banner testID="welcome-invite-ok">{inviter ? t('friend.invites', { name: inviter }) : t('friend.invitesSomeone')}</Banner>
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2} nativeID="welcome-invite-name-label">
          {t('preInvite.name')}
        </Text>
        <TextInput
          value={myName}
          onChangeText={setMyName}
          accessibilityLabel={t('preInvite.name')}
          accessibilityLabelledBy="welcome-invite-name-label"
          autoComplete="given-name"
          maxLength={80}
          onSubmitEditing={() => void acceptAndCreate()}
          style={{ borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 16, color: c.text, borderColor: c.border, backgroundColor: c.surface }}
          testID="welcome-invite-name"
        />
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {inviter ? t('preInvite.nameHelp', { name: inviter }) : t('preInvite.nameHelpSomeone')}
        </Text>
        {creating && <ActivityIndicator color={c.accent} />}
        {card}
      </Frame>
    );
  }
  return (
    <Frame
      title={t('invite.title')}
      lead={t('invite.lead')}
      testID="welcome-invitation-screen"
      actions={
        <>
          {ok ? <Button label={t('friend.accept')} onPress={() => void acceptAndCreate()} disabled={creating} testID="invite-continue" /> : null}
          <Button kind="secondary" label={t('device.startInstead')} onPress={() => router.replace('/welcome/profile')} testID="invite-start" />
        </>
      }
    >
      <PasteField
        label={t('invite.link')}
        value={text}
        onChange={setText}
        onSubmit={() => void check(text)}
        onPasteOpen={(v) => void check(v)}
        action={t('invite.open')}
        busy={busy}
        testID="welcome-invite"
      />
      {problem === 'used' ? (
        <>
          <Banner tone="warning" testID="welcome-invite-problem">
            {inviter ? t('preInvite.used', { name: inviter }) : t('preInvite.usedSomeone')}
          </Banner>
          <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} testID="welcome-invite-used-you">
            {t('preInvite.usedYou')}
          </Text>
        </>
      ) : (
        problem && <ProblemBanner problem={problem} testID="welcome-invite-problem" />
      )}
      {notice && <OpenNoticeView notice={notice} testID="welcome-invite-problem" />}
      {ok && (
        <>
          <Banner testID="welcome-invite-ok">{inviter ? t('friend.invites', { name: inviter }) : t('friend.invitesSomeone')}</Banner>
          <Text style={{ color: c.text, fontSize: 15 }} maxFontSizeMultiplier={2}>
            {t('friend.lead')}
          </Text>
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2} nativeID="welcome-invite-name-label">
            {t('profile.name')}
          </Text>
          <TextInput
            value={myName}
            onChangeText={setMyName}
            accessibilityLabel={t('profile.name')}
            accessibilityLabelledBy="welcome-invite-name-label"
            autoComplete="given-name"
            maxLength={80}
            style={{ borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 16, color: c.text, borderColor: c.border, backgroundColor: c.surface }}
            testID="welcome-invite-name"
          />
          <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
            {t('friend.welcomeNameHelp')}
          </Text>
        </>
      )}
      {ok && card}
      <Frame.Note>{t('welcomeInvite.note')}</Frame.Note>
    </Frame>
  );
}
