/**
 * Settings › Map: the base map of this device (baseMapChoice.ts) and what is drawn over it.
 * A custom address is checked by loading its style before it is used.
 */
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { ToggleRow } from '../../firstLaunch/ToggleRow';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { Banner, Button, SectionTitle, Segmented } from '../ui';
import {
  BASE_MAP_PRESETS,
  checkStyle,
  isHttpsUrl,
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
  const [url, setUrl] = useState(choice.customUrl);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const muted = { color: c.textMuted, fontSize: 14 } as const;
  const input = [styles.input, { color: c.text, borderColor: problem && problem !== 'ok' ? c.danger : c.border, backgroundColor: c.surface }];

  const pick = (p: BaseMapPreset) => {
    setTab(p);
    setProblem(null);
    if (p === 'custom' && !isHttpsUrl(choice.customUrl)) return;
    updateBaseMapChoice({ preset: p });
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

  const problemText = () =>
    problem && problem !== 'ok' ? (
      <Banner tone="warning" testID="basemap-problem">
        {t(`settings.map.problem.custom.${problem}`)}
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
          {problemText()}
          <Button label={busy ? t('settings.map.checking') : t('settings.map.customUse')} onPress={() => void applyUrl()} disabled={busy || !url.trim()} testID="settings-custom-use" />
        </View>
      )}

      <Text style={muted} maxFontSizeMultiplier={2} testID="settings-basemap-current">
        {t('settings.map.current', { name: t(`settings.map.preset.${choice.preset}`) })}
      </Text>
      <ToggleRow label={t('settings.map.pois')} help={t('settings.map.poisHelp')} value={choice.pois} onChange={(pois) => updateBaseMapChoice({ pois })} testID="settings-map-pois" />
      <ToggleRow label={t('settings.map.toilets')} help={t('settings.map.toiletsHelp')} value={choice.toilets} onChange={(toilets) => updateBaseMapChoice({ toilets })} testID="settings-map-toilets" />
      <ToggleRow label={t('settings.map.water')} help={t('settings.map.waterHelp')} value={choice.water} onChange={(water) => updateBaseMapChoice({ water })} testID="settings-map-water" />
      <ToggleRow label={t('settings.map.transit')} help={t('settings.map.transitHelp')} value={choice.transit} onChange={(transit) => updateBaseMapChoice({ transit })} testID="settings-map-transit" />
      <ToggleRow label={t('settings.map.latin')} help={t('settings.map.latinHelp')} value={choice.latin} onChange={(latin) => updateBaseMapChoice({ latin })} testID="settings-map-latin" />
    </View>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
});
