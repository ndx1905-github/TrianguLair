/**
 * The installed web app's first screen on an iPhone or iPad (install/platform.ts): the invitation
 * opened in Safari did not come along by itself (another host than a Nextcloud, or iOS kept
 * another start address), so « Coller mon invitation » (one tap: iOS shows its Paste button; the
 * clipboard is read only then), copied on the install screen. And « Vous avez commencé dans
 * Safari ? »: someone who already set TrianguLair up in a Safari tab adds this app as a device of
 * theirs (the usual pairing: codes pasted both ways, the digits checked).
 */
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { setPendingLink } from '../contacts/pending';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { classifyLink } from '../links/classify';
import { readClipboard } from '../links/clipboard';
import { useOpenLink } from '../links/useOpenLink';

export function PasteInvitation() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const { open } = useOpenLink();
  const [none, setNone] = useState(false);
  const paste = async () => {
    setNone(false);
    const text = await readClipboard();
    if (!text || !classifyLink(text)) {
      setNone(true);
      return;
    }
    const notice = await open(text);
    if (notice) {
      setPendingLink(text, false, notice);
      router.push('/open');
    }
  };
  return (
    <View style={{ gap: 10 }} testID="paste-invitation">
      <Button label={t('install.paste')} onPress={() => void paste()} testID="paste-invitation-go" />
      <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
        {t('install.pasteHelp')}
      </Text>
      {none && (
        <Banner tone="warning" testID="paste-invitation-none">
          {t('install.pasteNone')}
        </Banner>
      )}
      <View style={{ alignSelf: 'flex-start' }}>
        <Button kind="secondary" label={t('install.startedInSafari')} onPress={() => router.push('/welcome/device')} testID="paste-invitation-safari" />
      </View>
    </View>
  );
}
