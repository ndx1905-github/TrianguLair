/**
 * The first launch inside the Nextcloud app (UX audit, journey C1: 2 screens): one welcome
 * screen, then the map. The first name comes from the Nextcloud account (display name, still
 * editable); the storage needs nothing (the TrianguLair folder is connected by itself:
 * nextcloud/NextcloudStorage.tsx); "Keys kept in Nextcloud" is a note here, with its switch for a
 * user to whom it is offered, instead of a dialog over the map.
 */
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useIdentity, type Profile } from '../identity/IdentityProvider';
import { useWelcomeKeys } from '../ncKeys/NcKeys';
import { Frame } from './Frame';
import { firstName } from './names';
import { rememberFirstMapLocate } from './firstMapLocate';
import { ProfileFields } from './ProfileFields';
import { ToggleRow } from './ToggleRow';

export function NextcloudWelcome({ displayName }: { displayName: string }) {
  const { t } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const { state, prepare, create } = useIdentity();
  const keys = useWelcomeKeys();
  const [profile, setProfile] = useState<Profile>({ name: firstName(displayName), avatar: null });
  const [keepKeys, setKeepKeys] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (state.kind !== 'none') return;
    void prepare().catch(() => setFailed(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.kind]);

  const start = async () => {
    setSaving(true);
    try {
      // The keys choice first: once the identity exists, the agent acts on it (no dialog after).
      await keys.save(keepKeys);
      await create({ name: profile.name.trim(), avatar: profile.avatar }, 'done');
      rememberFirstMapLocate();
      router.replace('/');
    } catch (e) {
      console.error('Identity not created', e);
      setFailed(true);
      setSaving(false);
    }
  };

  const name = profile.name.trim();
  return (
    <Frame
      title={name ? t('onboarding.nc.title', { name }) : t('onboarding.nc.titleNoName')}
      lead={t('onboarding.nc.lead')}
      testID="welcome-nc"
      actions={
        <>
          <Button label={t('common.continue')} onPress={() => void start()} disabled={saving || failed || !name} testID="welcome-nc-continue" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, justifyContent: 'center' }}>
            <Link label={t('welcome.haveDevice')} onPress={() => router.push('/welcome/device')} testID="welcome-device" color={c.accent} />
            <Link label={t('welcome.invited')} onPress={() => router.push('/welcome/invitation')} testID="welcome-invitation" color={c.accent} />
          </View>
        </>
      }
    >
      <ProfileFields value={profile} onChange={setProfile} />
      <Text style={{ color: c.text, fontSize: 15 }} maxFontSizeMultiplier={2} testID="welcome-nc-storage">
        {t('onboarding.nc.storage')}
      </Text>
      {keys.kind === 'admin-on' && (
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} testID="welcome-nc-keys">
          {t('onboarding.nc.keysAdmin')}
        </Text>
      )}
      {keys.kind === 'user-offer' && (
        <View testID="welcome-nc-keys">
          <ToggleRow label={t('onboarding.nc.keysUser')} help={t('ncKeys.explain.user')} value={keepKeys} onChange={setKeepKeys} testID="welcome-nc-keys-switch" />
        </View>
      )}
      {failed && <Banner tone="warning">{t('profile.failed')}</Banner>}
    </Frame>
  );
}

function Link({ label, onPress, testID, color }: { label: string; onPress: () => void; testID: string; color: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="link" hitSlop={8} testID={testID}>
      <Text style={{ color, fontSize: 15, fontWeight: '600', textAlign: 'center' }} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </Pressable>
  );
}
