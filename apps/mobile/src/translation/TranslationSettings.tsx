/**
 * Settings › Translation: what translates my comments, and where.
 *
 * - On this device: the browser's built-in translator (Chrome, Edge on desktop), when it has one.
 * - My own Ollama server (optional): its address and model, kept on this device only. Used only
 *   when I tap "Suggest a translation" on one of my comments, and "Test" here.
 * - Never a translation service: nothing else receives my comments.
 */
import { useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, SectionTitle } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { translatorApi } from './onDevice';
import { OwnerServerShare } from './OwnerServerShare';
import { isModelName, normalizeOllamaUrl, ollamaConfig, ollamaTest, setOllamaConfig } from './ollama';

export function TranslationSettings() {
  const c = useUiColors();
  const { t } = useI18n();
  const saved = ollamaConfig();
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
  const mixed = Platform.OS === 'web' && typeof window !== 'undefined' && window.location.protocol === 'https:' && !!normalized?.startsWith('http:');

  const save = () => {
    if (!valid) return;
    setOllamaConfig({ url: normalized!, model: model.trim() });
    setUrl(normalized!);
    setStatus(t('translation.settings.saved'));
    bump((n) => n + 1);
  };
  const remove = () => {
    setOllamaConfig(null);
    setUrl('');
    setModel('');
    setStatus(null);
    bump((n) => n + 1);
  };
  const test = async () => {
    if (!valid) return;
    setTesting(true);
    setStatus(null);
    const r = await ollamaTest({ url: normalized!, model: model.trim() });
    setTesting(false);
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
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('translation.settings.privacy')}
      </Text>
      <OwnerServerShare />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
});
