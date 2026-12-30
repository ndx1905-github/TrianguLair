/**
 * « Installez d'abord TrianguLair sur votre écran d'accueil » (install/platform.ts): before
 * anything is made, in a browser tab whose storage the installed app will not see (iPhone, iPad,
 * Firefox for Android). Three numbered steps of this browser, the invitation carried into the
 * installed app (install/handoff.ts; « Copier mon invitation » as a fallback), and at the bottom a
 * small way to go on here anyway, with a one-line warning.
 *
 * `InstallCard`: the same offer where installing is not needed (Android's Chrome, Edge, Samsung
 * Internet share the tab's storage): « Installer » (the browser's prompt) or the menu steps; the
 * flow goes on.
 */
import { useState, type ReactNode } from 'react';
import { Platform as RNPlatform, Text, View } from 'react-native';

import { Banner, Button } from '../components/ui';
import { Frame } from '../firstLaunch/Frame';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { copyLink } from '../links/clipboard';
import { currentBrowser } from '../links/iosLinks';
import { INSTALL_STEP_COUNT, installSteps, platformOf, type InstallSteps } from './platform';
import { useInstallPrompt } from './prompt';

/** This page's install guide, or null (not a browser where installing applies). */
export function useInstallGuide(): InstallSteps | null {
  const [steps] = useState(() => (RNPlatform.OS === 'web' ? installSteps(platformOf(currentBrowser())) : null));
  return steps;
}

function Steps({ steps, testID }: { steps: InstallSteps; testID: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  const n = INSTALL_STEP_COUNT[steps];
  return (
    <View style={{ gap: 10 }} testID={testID} accessibilityRole="list">
      {Array.from({ length: n }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }} testID={`${testID}-${i + 1}`}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: c.background, fontWeight: '700', fontSize: 16 }} maxFontSizeMultiplier={1.5}>
              {i + 1}
            </Text>
          </View>
          <Text style={{ color: c.text, fontSize: 16, flexShrink: 1 }} maxFontSizeMultiplier={2}>
            {t(`install.steps.${steps}.${i + 1}`)}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function InstallScreen({ steps, invitation, onHere, hereLabel, hereWarning, children }: { steps: InstallSteps; invitation?: string | null; onHere?: () => void; hereLabel?: string; hereWarning?: string; children?: ReactNode }) {
  const c = useUiColors();
  const { t } = useI18n();
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const [confirmHere, setConfirmHere] = useState(false);
  return (
    <Frame title={t('install.title')} lead={invitation ? t('install.leadInvite') : t('install.lead')} testID="install-first">
      <Steps steps={steps} testID="install-steps" />
      <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
        {invitation ? t('install.thenInvite') : t('install.then')}
      </Text>
      {children}
      {invitation && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
            {t('install.copyHelp')}
          </Text>
          <View style={{ alignSelf: 'flex-start' }}>
            <Button
              kind="secondary"
              label={copied === 'yes' ? t('install.copied') : t('install.copy')}
              onPress={() => void copyLink(invitation).then(() => setCopied('yes'), () => setCopied('failed'))}
              testID="install-copy"
            />
          </View>
          {copied === 'failed' && (
            <Text selectable style={{ color: c.text, fontSize: 13 }} maxFontSizeMultiplier={1.6} testID="install-copy-text">
              {invitation}
            </Text>
          )}
        </View>
      )}
      {onHere &&
        (confirmHere ? (
          <View style={{ gap: 6 }} testID="install-here-confirm">
            <Banner tone="warning">{hereWarning ?? t('install.hereWarning')}</Banner>
            <Button kind="secondary" label={t('install.hereYes')} onPress={onHere} testID="install-here-yes" />
          </View>
        ) : (
          <View style={{ alignSelf: 'flex-start' }}>
            <Button kind="secondary" label={hereLabel ?? t('install.here')} onPress={() => setConfirmHere(true)} testID="install-here" />
          </View>
        ))}
    </Frame>
  );
}

/** Installing offered, not needed (the tab's storage is the installed app's). */
export function InstallCard({ steps }: { steps: InstallSteps }) {
  const c = useUiColors();
  const { t } = useI18n();
  const prompt = useInstallPrompt();
  const [open, setOpen] = useState(false);
  if (prompt.state === 'installed') {
    return (
      <Banner testID="install-card-done">{t('install.installed')}</Banner>
    );
  }
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface }} testID="install-card">
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
        {t('install.cardTitle')}
      </Text>
      <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
        {t('install.cardLead')}
      </Text>
      <View style={{ alignSelf: 'flex-start' }}>
        {prompt.state === 'ready' ? (
          <Button kind="secondary" label={t('install.install')} onPress={() => void prompt.install()} testID="install-card-prompt" />
        ) : (
          !open && <Button kind="secondary" label={t('install.how')} onPress={() => setOpen(true)} testID="install-card-how" />
        )}
      </View>
      {open && prompt.state !== 'ready' && <Steps steps={steps} testID="install-card-steps" />}
    </View>
  );
}
