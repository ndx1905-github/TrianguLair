/**
 * Recovery kit (spec "Recovery kit"): the 12 words while they are still on this device, saved in
 * one tap (identity/KitSave.tsx), then back where the user came from. Once saved, the optional
 * light check (2 words to tap, or « Vérifier plus tard »); after it the phrase is erased from the
 * device.
 *
 * A hosted guest (no account on that server, e.g. after a one-step join) reads in one line why it
 * matters (« si ce navigateur est effacé »), and, where the browser can hold keys with a passkey
 * (PRF), is offered one too (Settings › Account › Passkeys).
 */
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { useGuestKitLevel } from '../hosted/useGuestKitLevel';
import { useUiColors } from '../hooks/useUiColors';
import { passkeySupport } from '../identity/passkey';
import { Frame } from '../firstLaunch/Frame';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { KitCheck, KitSave, usePendingPhrase } from '../identity/KitSave';

type Phase = 'show' | 'check' | 'done';

export default function KitScreen() {
  const { state, saveKit, confirmKit } = useIdentity();
  const { t, locale } = useI18n();
  const router = useRouter();
  const [phrase, setPhrase] = usePendingPhrase();
  // Saved already, not checked: the check first (the words stay one tap away).
  const [phase, setPhase] = useState<Phase | null>(null);
  const c = useUiColors();
  const guest = useGuestKitLevel() !== 'none';
  const [passkey, setPasskey] = useState(false);
  useEffect(() => {
    if (!guest) return;
    let live = true;
    void passkeySupport()
      .then((s) => live && setPasskey(s.ok && s.verified))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [guest]);

  if (state.kind === 'none') return <Redirect href="/welcome" />;
  if (state.kind !== 'ready' || phrase === undefined) return <Frame title={t('kit.title')} />;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const current: Phase = phase ?? (state.kitUnverified ? 'check' : 'show');

  if (current === 'done' || !phrase) {
    const saved = state.record.kitSavedAt;
    return (
      <Frame
        title={current === 'done' ? t('kit.done.title') : t('kit.title')}
        lead={current === 'done' ? t('kit.done.lead') : saved ? t('kit.saved', { date: new Date(saved).toLocaleDateString(locale) }) : t('kit.gone')}
        testID="kit-done"
        actions={<Button label={current === 'done' ? t('kit.done.back') : t('common.back')} onPress={back} testID="kit-back" />}
      />
    );
  }

  if (current === 'check') {
    return (
      <KitCheck
        phrase={phrase}
        onVerified={async () => {
          await confirmKit();
          setPhrase(null);
          setPhase('done');
        }}
        onLater={back}
        onShow={() => setPhase('show')}
      />
    );
  }

  return (
    <KitSave
      phrase={phrase}
      saved={state.kitUnverified}
      {...(guest && {
        top: (
          <Banner tone="warning" testID="kit-guest-why">
            {t('guestKit.why')}
          </Banner>
        ),
      })}
      {...(guest &&
        passkey && {
          bottom: (
            <View style={{ gap: 6 }} testID="kit-guest-passkey">
              <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
                {t('guestKit.passkey')}
              </Text>
              <View style={{ alignSelf: 'flex-start' }}>
                <Button kind="secondary" label={t('guestKit.passkeyButton')} onPress={() => router.push('/settings/account')} testID="kit-guest-passkey-open" />
              </View>
            </View>
          ),
        })}
      header={
        <View style={{ alignSelf: 'flex-start' }}>
          <Button kind="secondary" label={`‹ ${t('common.back')}`} onPress={back} testID="back" />
        </View>
      }
      onContinue={async () => {
        if (state.kitUnverified) return setPhase('check');
        await saveKit();
        back();
      }}
    />
  );
}
