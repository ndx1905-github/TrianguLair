/**
 * The card shown before a TrianguLair action link is opened in an iOS browser tab (links/iosLinks.ts):
 * iOS opens links in Safari, whose storage is not the home-screen app's. Someone who already
 * installed TrianguLair copies the link and pastes it into the installed app ("I have a link");
 * someone who has not continues here, with the usual first launch and install guidance.
 */
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { Button } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { copyLink } from './clipboard';

export function IosLinkWarning({ link, onContinue }: { link: string; onContinue: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.background }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20, alignItems: 'center' }}>
      <View
        style={{ width: '100%', maxWidth: 520, gap: 14, padding: 20, borderRadius: 16, borderWidth: 1, borderColor: c.warning, backgroundColor: c.surface }}
        accessibilityRole="alert"
        testID="ios-link-warning"
      >
        <Text style={{ color: c.text, fontSize: 20, fontWeight: '700' }} accessibilityRole="header" maxFontSizeMultiplier={2}>
          {t('iosLink.title')}
        </Text>
        <Text style={{ color: c.text, fontSize: 16 }} maxFontSizeMultiplier={2}>
          {t('iosLink.body')}
        </Text>
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t('iosLink.why')}
        </Text>
        <Button
          label={copied === 'yes' ? t('iosLink.copied') : t('iosLink.copy')}
          onPress={() => void copyLink(link).then(() => setCopied('yes'), () => setCopied('failed'))}
          testID="ios-link-copy"
        />
        {copied === 'yes' && (
          <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} testID="ios-link-copied">
            {t('iosLink.copiedHelp')}
          </Text>
        )}
        {copied === 'failed' && (
          <Text selectable style={{ color: c.text, fontSize: 13, fontFamily: 'monospace' }} maxFontSizeMultiplier={1.6} testID="ios-link-text">
            {`${t('iosLink.copyFailed')}\n${link}`}
          </Text>
        )}
        <Button kind="secondary" label={t('iosLink.continue')} onPress={onContinue} testID="ios-link-continue" />
      </View>
    </ScrollView>
  );
}
