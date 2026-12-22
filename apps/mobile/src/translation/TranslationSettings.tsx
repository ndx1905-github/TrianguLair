/**
 * Settings › Translation: what translates my comments, and where.
 *
 * - On this device: the browser's built-in translator (Chrome, Edge on desktop), when it has one.
 * - "Translate comments automatically" (on by default): friends' and public comments in another
 *   language, translated for me by this browser or my own Ollama server (CommentText).
 * - My own Ollama server (optional): its address and model, kept on this device only. "Test" says
 *   whether it answers, has the model, and is a slower "thinking" model.
 * - "Translate my comments automatically" (this device only, needs my Ollama server): target
 *   languages and the number of comments left (background.ts, agent.tsx).
 * - Never a translation service: nothing else receives the comments.
 */
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, SectionTitle } from '../components/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { translationSettingsChanged, useBackgroundState, useTranslationSettingsVersion } from './agent';
import { PICKER_LANGS, languageLabel } from './languages';
import { translatorApi } from './onDevice';
import { OwnerServerShare } from './OwnerServerShare';
import { isModelName, normalizeOllamaUrl, ollamaConfig, ollamaTest, safariBlocksLocalHttp, setOllamaConfig } from './ollama';
import { autoTranslateComments, backgroundSettings, backgroundTargets, setAutoTranslateComments, setBackgroundSettings } from './settings';

export function TranslationSettings() {
  const c = useUiColors();
  const { t, locale } = useI18n();
  useTranslationSettingsVersion();
  const saved = ollamaConfig();
  const [thinking, setThinking] = useState(false);
  const [url, setUrl] = useState(saved?.url ?? '');
  const [model, setModel] = useState(saved?.model ?? '');
  const [status, setStatus] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [, bump] = useState(0);
  const muted = { color: c.textMuted, fontSize: 14 } as const;
  const normalized = normalizeOllamaUrl(url);
  const valid = !!normalized && isModelName(model);
  const changed = (saved?.url ?? '') !== (normalized ?? url.trim()) || (saved?.model ?? '') !== model.trim();
  const origin = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : null;
  const safari = Platform.OS === 'web' && !!normalized && safariBlocksLocalHttp(normalized);
  const mixed = !safari && Platform.OS === 'web' && typeof window !== 'undefined' && window.location.protocol === 'https:' && !!normalized?.startsWith('http:') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(normalized);

  const save = () => {
    if (!valid) return;
    setOllamaConfig({ url: normalized!, model: model.trim() });
    setUrl(normalized!);
    setStatus(t('translation.settings.saved'));
    bump((n) => n + 1);
    translationSettingsChanged();
  };
  const remove = () => {
    setOllamaConfig(null);
    setUrl('');
    setModel('');
    setStatus(null);
    bump((n) => n + 1);
    translationSettingsChanged();
  };
  const test = async () => {
    if (!valid) return;
    setTesting(true);
    setStatus(null);
    setThinking(false);
    const r = await ollamaTest({ url: normalized!, model: model.trim() });
    setTesting(false);
    setThinking(r.ok && r.thinking);
    setStatus(r.ok ? t('translation.settings.testOk', { model: model.trim() }) : t(`translation.ollama.${r.problem}`));
  };

  return (
    <View style={{ gap: 10 }} testID="settings-translation">
      <SectionTitle>{t('translation.settings.title')}</SectionTitle>
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('translation.settings.intro')}
      </Text>
      <Text style={muted} maxFontSizeMultiplier={2} testID="settings-translation-ondevice">
        {translatorApi() ? t('translation.settings.onDeviceYes') : t('translation.settings.onDeviceNo')}
      </Text>
      <ToggleRow
        label={t('translation.settings.autoRead')}
        help={t('translation.settings.autoReadHelp')}
        value={autoTranslateComments()}
        onChange={(v) => {
          setAutoTranslateComments(v);
          translationSettingsChanged();
        }}
        testID="settings-translation-auto"
      />
      <Text style={[muted, { color: c.text, fontWeight: '600' }]} maxFontSizeMultiplier={2}>
        {t('translation.settings.ollama')}
      </Text>
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('translation.settings.ollamaHelp')}
      </Text>
      <TextInput
        value={url}
        onChangeText={(s) => {
          setUrl(s);
          setStatus(null);
        }}
        placeholder="http://mac-mini.local:11434"
        placeholderTextColor={c.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        keyboardType="url"
        style={[styles.input, { color: c.text, borderColor: url && !normalized ? c.danger : c.border, backgroundColor: c.surface }]}
        accessibilityLabel={t('translation.settings.address')}
        testID="settings-ollama-url"
      />
      <TextInput
        value={model}
        onChangeText={(s) => {
          setModel(s);
          setStatus(null);
        }}
        placeholder={t('translation.settings.modelPlaceholder')}
        placeholderTextColor={c.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
        accessibilityLabel={t('translation.settings.model')}
        testID="settings-ollama-model"
      />
      <View style={styles.row}>
        {changed && valid ? <Button label={t('common.save')} onPress={save} testID="settings-ollama-save" /> : null}
        <Button kind="secondary" label={testing ? t('translation.settings.testing') : t('translation.settings.test')} onPress={() => void test()} disabled={!valid || testing} testID="settings-ollama-test" />
        {saved ? <Button kind="secondary" label={t('translation.settings.remove')} onPress={remove} testID="settings-ollama-remove" /> : null}
      </View>
      {status ? (
        <Text style={[muted, { color: c.text }]} maxFontSizeMultiplier={2} testID="settings-ollama-status" accessibilityLiveRegion="polite">
          {status}
        </Text>
      ) : null}
      {thinking ? (
        <Text style={muted} maxFontSizeMultiplier={2} testID="settings-ollama-thinking">
          {t('translation.settings.thinking')}
        </Text>
      ) : null}
      {safari ? (
        <Text style={[muted, { color: c.danger }]} maxFontSizeMultiplier={2} testID="settings-ollama-safari">
          {t('translation.ollama.safari')}
        </Text>
      ) : null}
      {mixed ? (
        <Text style={[muted, { color: c.danger }]} maxFontSizeMultiplier={2} testID="settings-ollama-mixed">
          {t('translation.settings.mixedContent')}
        </Text>
      ) : null}
      {origin ? (
        <Text style={muted} maxFontSizeMultiplier={2} testID="settings-ollama-origins">
          {t('translation.settings.origins', { origin })}
        </Text>
      ) : null}
      {saved ? <BackgroundSection locale={locale} /> : null}
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('translation.settings.privacy')}
      </Text>
      <OwnerServerShare />
    </View>
  );
}

/** "Translate my comments automatically" on this device: target languages, comments left. */
function BackgroundSection({ locale }: { locale: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  const s = backgroundSettings();
  const targets = backgroundTargets(locale, s);
  const state = useBackgroundState();
  const muted = { color: c.textMuted, fontSize: 14 } as const;
  const write = (next: { on?: boolean; targets?: string[] }) => {
    setBackgroundSettings({ on: next.on ?? s.on, targets: next.targets ?? s.targets });
    translationSettingsChanged();
  };
  const remaining = state.kind === 'off' ? null : state.remaining;
  return (
    <View style={{ gap: 8 }} testID="settings-translation-background">
      <ToggleRow label={t('translation.settings.bg')} help={t('translation.settings.bgHelp')} value={s.on} onChange={(on) => write({ on })} testID="settings-translation-bg" />
      {s.on ? (
        <>
          <Text style={muted} maxFontSizeMultiplier={2}>
            {t('translation.settings.bgTargets')}
          </Text>
          <View style={styles.row}>
            {PICKER_LANGS.map((l) => {
              const on = targets.includes(l);
              return (
                <Pressable
                  key={l}
                  onPress={() => write({ targets: on ? targets.filter((x) => x !== l) : [...targets, l].slice(0, 6) })}
                  accessibilityRole="checkbox"
                  aria-checked={on}
                  style={[styles.chip, { borderColor: on ? c.accent : c.border, backgroundColor: on ? c.accent : c.surface }]}
                  testID={`settings-bg-target-${l}`}
                >
                  <Text style={{ color: on ? '#FFFFFF' : c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
                    {languageLabel(l, locale)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[muted, { color: c.text }]} maxFontSizeMultiplier={2} accessibilityLiveRegion="polite" testID="settings-bg-status">
            {state.kind === 'paused'
              ? t(state.reason === 'offline' ? 'translation.settings.bgOffline' : 'translation.settings.bgError', { count: state.remaining })
              : remaining === null
                ? ''
                : t('translation.settings.bgRemaining', { count: remaining })}
          </Text>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, minHeight: 32, borderRadius: 999, borderWidth: 1.5, justifyContent: 'center' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
});
