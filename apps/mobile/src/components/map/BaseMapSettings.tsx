/**
 * Settings › Map: the base map of this device (baseMapChoice.ts) and what is drawn over it.
 * A Jawg token or a custom address is checked by loading its style before it is used; the token is
 * kept on this device only and never shown in full again.
 */
import { useState } from 'react';
import { Linking, StyleSheet, Text, TextInput, View } from 'react-native';

import { JAWG_SIGNUP_URL } from '../../config';
import { ToggleRow } from '../../firstLaunch/ToggleRow';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { Banner, Button, SectionTitle, Segmented } from '../ui';
import {
  BASE_MAP_PRESETS,
  checkStyle,
  isHttpsUrl,
  isJawgToken,
  jawgStyleUrl,
  updateBaseMapChoice,
  useBaseMapChoice,
  type BaseMapPreset,
  type StyleCheck,
} from './baseMapChoice';

type Problem = StyleCheck | 'format' | null;

export function BaseMapSettings() {
  const c = useUiColors();
  const { t } = useI18n();
  const choice = useBaseMapChoice();
  const [tab, setTab] = useState<BaseMapPreset>(choice.preset);
  const [token, setToken] = useState('');
  const [url, setUrl] = useState(choice.customUrl);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const muted = { color: c.textMuted, fontSize: 14 } as const;
  const input = [styles.input, { color: c.text, borderColor: problem && problem !== 'ok' ? c.danger : c.border, backgroundColor: c.surface }];

  const pick = (p: BaseMapPreset) => {
    setTab(p);
    setProblem(null);
    if (p === 'jawg' && !isJawgToken(choice.jawgToken)) return;
    if (p === 'custom' && !isHttpsUrl(choice.customUrl)) return;
    updateBaseMapChoice({ preset: p });
  };

  const applyToken = async () => {
    const tk = token.trim();
    if (!isJawgToken(tk)) return setProblem('format');
    setBusy(true);
    const r = await checkStyle(jawgStyleUrl(false, tk));
    setBusy(false);
    setProblem(r === 'ok' ? null : r);
    if (r !== 'ok') return;
    updateBaseMapChoice({ preset: 'jawg', jawgToken: tk });
    setToken('');
  };

  const applyUrl = async () => {
    const u = url.trim();
    if (!isHttpsUrl(u)) return setProblem('format');
    setBusy(true);
    const r = await checkStyle(u);
    setBusy(false);
    setProblem(r === 'ok' ? null : r);
    if (r === 'ok') updateBaseMapChoice({ preset: 'custom', customUrl: u });
  };

  const problemText = (kind: 'jawg' | 'custom') =>
    problem && problem !== 'ok' ? (
      <Banner tone="warning" testID="basemap-problem">
        {t(`settings.map.problem.${kind}.${problem}`)}
      </Banner>
    ) : null;

  return (
    <View style={{ gap: 10 }} testID="settings-map">
      <SectionTitle>{t('settings.map')}</SectionTitle>
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('settings.map.base')}
      </Text>
      <Segmented
        options={BASE_MAP_PRESETS.map((p) => ({ value: p, label: t(`settings.map.preset.${p}`) }))}
        value={tab}
        onChange={pick}
        testID="settings-basemap"
      />
      <Text style={muted} maxFontSizeMultiplier={2} testID="settings-basemap-help">
        {t(`settings.map.help.${tab}`)}
      </Text>

      {tab === 'jawg' && (
        <View style={{ gap: 8 }}>
          <Button kind="secondary" label={t('settings.map.jawgSignup')} onPress={() => void Linking.openURL(JAWG_SIGNUP_URL)} testID="settings-jawg-signup" />
          {isJawgToken(choice.jawgToken) && (
            <View style={styles.row}>
              <Text style={[muted, { flex: 1 }]} maxFontSizeMultiplier={2} testID="settings-jawg-saved">
                {t('settings.map.jawgSaved', { end: choice.jawgToken.slice(-4) })}
              </Text>
              <Button
                kind="secondary"
                label={t('settings.map.jawgForget')}
                onPress={() => updateBaseMapChoice({ jawgToken: '', ...(choice.preset === 'jawg' ? { preset: 'triangulair' as const } : {}) })}
                testID="settings-jawg-forget"
              />
            </View>
          )}
          <TextInput
            value={token}
            onChangeText={(v) => {
              setToken(v);
              setProblem(null);
            }}
            placeholder={t('settings.map.jawgToken')}
            accessibilityLabel={t('settings.map.jawgToken')}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="off"
            secureTextEntry
            style={input}
            placeholderTextColor={c.textMuted}
            maxFontSizeMultiplier={2}
            testID="settings-jawg-token"
          />
          {problemText('jawg')}
          <Button label={busy ? t('settings.map.checking') : t('settings.map.jawgUse')} onPress={() => void applyToken()} disabled={busy || !token.trim()} testID="settings-jawg-use" />
        </View>
      )}

      {tab === 'custom' && (
        <View style={{ gap: 8 }}>
          <TextInput
            value={url}
            onChangeText={(v) => {
              setUrl(v);
              setProblem(null);
            }}
            placeholder="https://tiles.example.org/styles/my-style.json"
            accessibilityLabel={t('settings.map.customUrl')}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="off"
            keyboardType="url"
            style={input}
            placeholderTextColor={c.textMuted}
            maxFontSizeMultiplier={2}
            testID="settings-custom-url"
          />
          {problemText('custom')}
          <Button label={busy ? t('settings.map.checking') : t('settings.map.customUse')} onPress={() => void applyUrl()} disabled={busy || !url.trim()} testID="settings-custom-use" />
        </View>
      )}

      <Text style={muted} maxFontSizeMultiplier={2} testID="settings-basemap-current">
        {t('settings.map.current', { name: t(`settings.map.preset.${choice.preset}`) })}
      </Text>
      <ToggleRow label={t('settings.map.pois')} help={t('settings.map.poisHelp')} value={choice.pois} onChange={(pois) => updateBaseMapChoice({ pois })} testID="settings-map-pois" />
      <ToggleRow label={t('settings.map.toilets')} help={t('settings.map.toiletsHelp')} value={choice.toilets} onChange={(toilets) => updateBaseMapChoice({ toilets })} testID="settings-map-toilets" />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
});
