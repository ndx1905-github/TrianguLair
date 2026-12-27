/**
 * An invitation to a storage hosted by someone's Nextcloud (`<web>/join#<token>`, src/hosted): "You
 * are invited to use TrianguLair on this server", a first name, "Accept". The identity is made on
 * this device, then the invitation is accepted (single use) and the space becomes my storage
 * without a question (HostedAutoStorage). Not a friendship: adding who invited me stays my choice.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';
import { Redirect, useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { Frame } from '../firstLaunch/Frame';
import { markInvited } from '../firstLaunch/emptyOffer';
import { ProfileFields } from '../firstLaunch/ProfileFields';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useIdentity, type Profile } from '../identity/IdentityProvider';
import { acceptInvite, fetchInviteInfo, joinTokenOf, JoinError, type InviteInfo, type JoinProblem } from '../hosted/api';
import { PENDING_KEY, pendingChanged, setJoining } from '../hosted/HostedStorage';
import { useNextcloud } from '../nextcloud/state';
import { E2eNote } from '../viewer/AccountRequest';
import { rememberedPseudo } from '../viewer/guest';

type Phase = { k: 'loading' } | { k: 'offer'; info: InviteInfo } | { k: 'saving' } | { k: 'problem'; problem: JoinProblem; created: boolean };

/** The token, read once and taken out of the address bar and the history. */
function takeToken(): string | null {
  const loc = (globalThis as { location?: Location }).location;
  const token = joinTokenOf(loc?.hash, loc?.search);
  try {
    if (loc && (loc.hash || loc.search)) globalThis.history?.replaceState(globalThis.history.state, '', loc.pathname);
  } catch {
    // fine
  }
  return token;
}

export default function Join() {
  const { t } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const nc = useNextcloud();
  const { state, prepare, create, secrets } = useIdentity();
  const [token] = useState(takeToken);
  const [phase, setPhase] = useState<Phase>({ k: 'loading' });
  // The pseudonym of the account request (or of suggestions sent from this browser), filled in.
  const [profile, setProfile] = useState<Profile>(() => ({ name: rememberedPseudo(), avatar: null }));

  useEffect(() => {
    if (!nc.urls || !token || state.kind !== 'none') return;
    let live = true;
    void prepare().catch(() => undefined);
    fetchInviteInfo(nc.urls.api, token).then(
      (info) => live && setPhase({ k: 'offer', info }),
      (e: unknown) => live && setPhase({ k: 'problem', problem: e instanceof JoinError ? e.problem : 'failed', created: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nc.urls, token, state.kind]);

  if (state.kind === 'ready' && phase.k !== 'saving' && phase.k !== 'problem') {
    // Already set up on this device: an invitation does not replace an identity.
    return (
      <Frame title={t('hosted.join.title')} testID="join-screen">
        <Banner tone="warning" testID="join-already">{t('hosted.join.already')}</Banner>
        <Button kind="secondary" label={t('common.continue')} onPress={() => router.replace('/')} testID="join-home" />
      </Frame>
    );
  }
  if (!token) {
    return (
      <Frame title={t('hosted.join.title')} testID="join-screen">
        <Banner tone="warning" testID="join-no-token">{t('hosted.join.problem.invalidInvite')}</Banner>
        <Button kind="secondary" label={t('common.continue')} onPress={() => router.replace('/welcome')} testID="join-welcome" />
      </Frame>
    );
  }
  if (state.kind !== 'none' && state.kind !== 'ready') return <ActivityIndicator color={c.accent} style={{ flex: 1 }} />;
  if (state.kind === 'none' && state.keysMissing) return <Redirect href="/welcome" />;

  const accept = async () => {
    if (!nc.urls || phase.k !== 'offer' || !profile.name.trim()) return;
    const urls = nc.urls;
    setPhase({ k: 'saving' });
    setJoining(true);
    let created = false;
    try {
      // 1. My identity, on this device (as "Get started"). Invited: never the import offer.
      markInvited();
      await create({ name: profile.name.trim(), avatar: profile.avatar }, 'done');
      created = true;
      // 2. The space (the invitation is used up here), kept until it is my storage.
      const config = await acceptInvite(urls.api, urls.server, token, undefined, profile.name);
      await secrets?.set(PENDING_KEY, JSON.stringify(config));
      pendingChanged();
      // No Nextcloud account: the server never keeps a guest's keys. The kit, now (rule 3).
      router.replace('/welcome/guest-kit');
    } catch (e) {
      setJoining(false);
      console.warn('Invitation not accepted', e);
      setPhase({ k: 'problem', problem: e instanceof JoinError ? e.problem : 'failed', created });
    }
  };

  return (
    <Frame title={t('hosted.join.title')} lead={phase.k === 'offer' && phase.info.owner ? t('hosted.join.leadBy', { name: phase.info.owner }) : t('hosted.join.lead')} testID="join-screen">
      {phase.k === 'loading' && <ActivityIndicator color={c.accent} />}
      {phase.k === 'offer' && (
        <>
          <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
            {t('hosted.join.what')}
          </Text>
          <ProfileFields value={profile} onChange={setProfile} autoFocus />
          <Banner testID="join-photos">{t('hosted.photos')}</Banner>
          <E2eNote testID="join-e2e" />
          <Button label={t('hosted.join.accept')} onPress={() => void accept()} disabled={!profile.name.trim()} testID="join-accept" />
        </>
      )}
      {phase.k === 'saving' && <ActivityIndicator color={c.accent} accessibilityLabel={t('hosted.join.saving')} />}
      {phase.k === 'problem' && (
        <>
          <Banner tone="warning" testID="join-problem">{t(`hosted.join.problem.${phase.problem}`)}</Banner>
          <Button
            kind="secondary"
            label={t('common.continue')}
            onPress={() => router.replace(phase.created ? '/' : '/welcome')}
            testID="join-continue"
          />
        </>
      )}
    </Frame>
  );
}
