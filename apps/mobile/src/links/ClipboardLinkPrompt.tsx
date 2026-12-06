/**
 * "Open the link from the clipboard" when the app opens (spec "Opening any link"): on the map,
 * when the app starts or comes back to the front, a TrianguLair link in the clipboard is offered,
 * only where the clipboard can be read without any prompt (the web app with the permission already
 * granted, links/clipboard.ts). Phones and other browsers are never read without a tap: there the
 * paste fields offer "Paste from the clipboard". Links the app copied itself, already opened or set
 * aside are not offered (again).
 */
import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/ui';
import { setPendingLink } from '../contacts/pending';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { classifyLink } from './classify';
import { rememberLink, silentClipboardLink } from './clipboard';
import { useOpenLink } from './useOpenLink';

export function ClipboardLinkPrompt() {
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const identity = useIdentity();
  const { open } = useOpenLink();
  const [text, setText] = useState<string | null>(null);
  const ready = identity.state.kind === 'ready' && identity.state.onboarding === 'done';
  const onMap = pathname === '/';

  const check = useCallback(() => {
    if (!ready || !onMap) return;
    void silentClipboardLink().then(setText, () => setText(null));
  }, [ready, onMap]);

  useEffect(() => {
    check();
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [check]);

  const found = text ? classifyLink(text) : null;
  if (!text || !found || !onMap || !ready) return null;
  const close = () => {
    rememberLink(text);
    setText(null);
  };
  const go = async () => {
    close();
    const notice = await open(text);
    if (notice) {
      setPendingLink(text, false, notice);
      router.push('/open');
    }
  };
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 12 }]}>
      <View style={[styles.bar, { backgroundColor: c.surface, borderColor: c.border }]} accessibilityRole="alert" testID="clipboard-link">
        <Text style={{ color: c.text, fontSize: 14, flexShrink: 1 }} maxFontSizeMultiplier={2}>
          {t('open.clipboard.found', { kind: t(`open.kind.${found.kind}`) })}
        </Text>
        <View style={styles.actions}>
          <Button kind="secondary" label={t('open.clipboard.ignore')} onPress={close} testID="clipboard-link-ignore" />
          <Button label={t('open.clipboard.open')} onPress={() => void go()} testID="clipboard-link-open" />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, right: 12, alignItems: 'center' },
  bar: {
    width: '100%',
    maxWidth: 560,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
});
