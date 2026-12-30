/**
 * "Add a friend" (spec "Adding a friend"): the one entry for adding someone. It shows, big, my QR
 * code, and right under it "Send the link": the QR code IS the link, the same invitation (made when
 * the screen opens, after the index that lists it is published). One sentence says what happens:
 * we see each other's shared places. Small at the bottom: "They show you their code? Scan" (their
 * invitation when they opened this screen first, or their answer). Nothing to choose: what they see
 * is always everything I share with friends, never my private places; the answer is accepted
 * without asking when it is the only one (contacts/model.ts `autoAcceptDecision`).
 * The invitations sent and still open follow, with their state in plain words and a cancel button.
 *
 * When my storage can host (a Nextcloud with the TrianguLair app that lets me, or a hosted space
 * with credits left: hosted/friendHost.ts), one switch under the link, on by default and
 * remembered: "Host my guest on my Nextcloud". The same invitation then carries my friend's space;
 * turning it off takes the space back. A guest without credits left reads "Your guest will choose
 * their own storage" instead (they can still invite).
 *
 * Such an invitation is pre-accepted (spec "Pre-accepted links"): whoever redeems it becomes my
 * friend with nothing to confirm on either side. The screen says it is single-use, and takes my
 * friend's first name (optional: prefilled on their only screen).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { Field, Muted, Section, StorageScreen } from '../../storage/components';
import { StorageNeeded, useStorageForSharing } from '../../storage/useStorageForSharing';
import { PendingInvitationRow } from '../../contacts/PendingInvitationRow';
import { ToggleRow } from '../../firstLaunch/ToggleRow';
import { fetchHostState, friendHostTarget, hostsInvitee, hostSwitchRemembered, hostSwitchView, mintHostedInvite, rememberHostSwitch, type HostState } from '../../hosted/friendHost';
import { useNextcloud } from '../../nextcloud/state';
import { useStorage } from '../../storage/StorageProvider';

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

  // Can my invitation carry my friend's space? Asked once, before the invitation is made.
  const current = useStorage().state.current;
  const nc = useNextcloud();
  const loggedIn = !!nc.config?.user;
  const target = useMemo(() => friendHostTarget(current, { urls: nc.urls, loggedIn }), [current, nc.urls, loggedIn]);
  const [host, setHost] = useState<{ state: HostState | null } | null>(target ? null : { state: null });
  useEffect(() => {
    if (!target) {
      setHost({ state: null });
      return;
    }
    let live = true;
    void fetchHostState(target).then((state) => live && setHost({ state }));
    return () => {
      live = false;
    };
  }, [target]);
  // Credits left change with each invitation: asked again after one is made or changed.
  const refreshHost = () => {
    if (target?.kind === 'guest') void fetchHostState(target).then((state) => state && setHost({ state }));
  };
  const [shownView, setShownView] = useState<ReturnType<typeof hostSwitchView>>('hidden');
  const fresh = hostSwitchView(target, host?.state ?? null);
  // Once the switch is shown it stays (my own invitation uses my last credit: the switch stays on).
  const view = shownView === 'switch' && fresh === 'noCredits' ? 'switch' : fresh;
  useEffect(() => {
    if (fresh !== 'hidden' && shownView === 'hidden') setShownView(fresh);
  }, [fresh, shownView]);
  const [hostOn, setHostOn] = useState(hostSwitchRemembered);
  const [hosted, setHosted] = useState(false);
  /** My friend's first name for their screen (a pre-accepted link), saved when typing stops. */
  const [guest, setGuest] = useState('');
  useEffect(() => {
    if (!svc || !inv || !hosted) return;
    const id = setTimeout(() => void svc.setGuestName(inv.id, guest).catch(() => undefined), 600);
    return () => clearTimeout(id);
  }, [svc, inv, hosted, guest]);
  const mint = target ? () => mintHostedInvite(target) : null;
  const wantHost = hostsInvitee(view, hostOn);
  const busyHost = useRef(false);

  useEffect(() => {
    if (!svc || !sharing.loaded || !sharing.connected || inv || !host) return;
    let live = true;
    setProblem(null);
    svc.addFriendInvitation(myName, wantHost ? mint : null).then(
      (r) => {
        if (!live) return;
        setInv(r);
        setHosted(!!svc.invitations().find((i) => i.id === r.id)?.hosted);
        refreshHost();
      },
      (e) => live && setProblem(linkProblemOf(e)),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc, sharing.loaded, sharing.connected, inv, myName, attempt, host]);

  const toggleHost = async (on: boolean) => {
    setHostOn(on);
    rememberHostSwitch(on);
    if (!svc || !inv || busyHost.current) return;
    busyHost.current = true;
    try {
      setHosted(await svc.setInvitationHost(inv.id, on ? mint : null));
      refreshHost();
    } finally {
      busyHost.current = false;
    }
  };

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
          {view === 'switch' && (
            <ToggleRow
              label={t(target?.kind === 'guest' ? 'hostedFriend.switchGuest' : 'hostedFriend.switch')}
              help={!hostOn ? t('hostedFriend.helpOff') : hosted && host?.state?.credits != null ? t('hostedFriend.helpCredits', { count: host.state.credits }) : t('hostedFriend.help')}
              value={hostOn}
              onChange={(v) => void toggleHost(v)}
              testID="invite-host"
            />
          )}
          {view === 'switch' && hostOn && hosted && (
            <>
              <Muted testID="invite-single-use">{t('hostedFriend.singleUse')}</Muted>
              <Field label={t('hostedFriend.guestName')} help={t('hostedFriend.guestNameHelp')} value={guest} onChange={setGuest} testID="invite-guest-name" />
            </>
          )}
          {view === 'noCredits' && <Muted testID="invite-host-none">{t('hostedFriend.noCredits')}</Muted>}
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
