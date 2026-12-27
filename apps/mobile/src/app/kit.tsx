/**
 * Recovery kit (spec "Recovery kit"): the 12 words while they are still on this device, saved in
 * one tap (identity/KitSave.tsx), then back where the user came from. Once saved, the optional
 * light check (2 words to tap, or « Vérifier plus tard »); after it the phrase is erased from the
 * device.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';

import { Button } from '../components/ui';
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
