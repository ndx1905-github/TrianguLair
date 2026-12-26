import { useEffect, useState } from 'react';
import { Text, TextInput } from 'react-native';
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

/**
 * "I received a link" (spec "Three entry points", "Adding a friend", "Opening any link"): paste the
 * link (it does not always survive the installation) or come from it. An invitation is checked
 * against the inviter's index right away (no key of mine is needed for that); then ONE screen:
 * "Sam invites you to see their places", my first name and "Accept", which creates my identity and
 * answers as soon as it exists (PendingInvitation, without asking again). On the web that is the
 * whole first launch; on a phone the app lock step still follows (it may be on by default). Any other link is
 * recognized too: a link from my other device opens "I already have TrianguLair", a public page
 * opens, and a list or an answer says to set the app up first.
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
  const { open } = useOpenLink();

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
      await secrets?.set('pending-invitation', withName(r.link, hint));
      setInviter(hint);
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
      await create({ name: myName.trim(), avatar: null }, 'done');
      setAcceptOnOpen(true);
      router.replace('/');
    } catch (e) {
      console.error('Identity not created', e);
      setCreating(false);
    }
  };

  if (state.kind === 'ready' && !creating) return <Redirect href="/" />;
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
      {problem && <ProblemBanner problem={problem} testID="welcome-invite-problem" />}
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
      <Frame.Note>{t('welcomeInvite.note')}</Frame.Note>
    </Frame>
  );
}
