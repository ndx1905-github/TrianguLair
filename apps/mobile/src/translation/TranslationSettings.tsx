/**
 * Settings › Translation: what translates my comments, and where.
 *
 * - On this device: the browser's built-in translator (Chrome, Edge on desktop), when it has one.
 * - "Translate comments automatically" (on by default): friends' and public comments in another
 *   language, translated for me by this browser or my own Ollama server (CommentText).
 * - My Nextcloud's Ollama ("my server", myServer.ts): ready (with its model) or not set (it is set in
 *   Nextcloud › Settings › TrianguLair), with a test; shown when my storage is my Nextcloud or the
 *   app is served by it.
 * - An Ollama server my browser calls directly (optional, under "Advanced" while my server is
 *   ready): its address and model, kept on this device only. "Test" says whether it answers, has
 *   the model, and is a slower "thinking" model.
 * - "Translate my comments automatically" (this device only, needs my Ollama server): target
 *   languages and the number of comments left (background.ts, agent.tsx).
 * - Never a translation service: nothing else receives the comments.
 */
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, SectionTitle } from '../components/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { myServer, translationSettingsChanged, useBackgroundState, useMyServerTarget, useTranslationSettingsVersion } from './agent';
import { fetchMyServerState, MY_SERVER_TEST_TIMEOUT_MS, myServerErrorText, myServerTranslate, translationSettingsLayout, type MyServerView } from './myServer';
import { useNextcloud } from '../nextcloud/state';
import { saveBrowserOllama } from '../nextcloud/translateShare';
import { OwnerServerError, type OwnerServerProblem } from './ownerServer';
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
  const target = useMyServerTarget();
  const nc = useNextcloud();
  const [my, setMy] = useState<MyServerView>(null);
  const [myStatus, setMyStatus] = useState<string | null>(null);
  const [myTesting, setMyTesting] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const problemOfError = (e: unknown): OwnerServerProblem => (e instanceof OwnerServerError ? e.problem : 'unreachable');
  useEffect(() => {
    setMyStatus(null);
    if (!target) return setMy(null);
    let live = true;
    setMy({ kind: 'checking' });
    fetchMyServerState(target).then(
      (st) => live && setMy({ kind: 'state', s: st }),
      (e) => live && setMy({ kind: 'error', problem: problemOfError(e) }),
    );
    return () => {
      live = false;
    };
  }, [target]);
  const layout = translationSettingsLayout(my);
  const myReady = layout.status === 'ready';
  // The web app served by my Nextcloud: its Content Security Policy must let this page call the
  // Ollama server set here (Nextcloud's `ollama_url`), set for me rather than by hand.
  const tellNextcloud = (u: string) => {
    if (nc.urls && nc.config?.user) void saveBrowserOllama(nc.urls, u).catch(() => undefined);
  };
  const testMine = async () => {
    if (!target) return;
    setMyTesting(true);
    setMyStatus(null);
    myServer.reset();
    try {
      const out = await myServerTranslate(target, 'Hello', locale.startsWith('en') ? 'fr' : locale, 'en', { test: true, timeoutMs: MY_SERVER_TEST_TIMEOUT_MS });
      setMyStatus(t('translation.myServer.testOk', { text: out.slice(0, 200) }));
      setMy({ kind: 'state', s: await fetchMyServerState(target) });
    } catch (e) {
      const m = myServerErrorText(e);
      setMyStatus(t(m.key, m.params));
    } finally {
      setMyTesting(false);
    }
  };
  const mixed = !safari && Platform.OS === 'web' && typeof window !== 'undefined' && window.location.protocol === 'https:' && !!normalized?.startsWith('http:') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(normalized);

  const save = () => {
    if (!valid) return;
    setOllamaConfig({ url: normalized!, model: model.trim() });
    tellNextcloud(normalized!);
    setUrl(normalized!);
    setStatus(t('translation.settings.saved'));
    bump((n) => n + 1);
    translationSettingsChanged();
  };
  const remove = () => {
    setOllamaConfig(null);
    tellNextcloud('');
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
      {my ? (
        <View style={{ gap: 8 }} testID="settings-my-server">
          <Text style={[muted, { color: c.text, fontWeight: '600' }]} maxFontSizeMultiplier={2} testID="settings-my-server-state" accessibilityLiveRegion="polite">
            {my.kind === 'checking'
              ? t('translation.myServer.checking')
              : my.kind === 'error'
                ? t(`translation.myServer.${my.problem}`)
                : !my.s.allowed
                  ? t('translation.myServer.disabled')
                  : my.s.ready
                    ? t('translation.myServer.ready', {
                        source:
                          my.s.source === 'ollama'
                            ? t('translation.myServer.sourceOllama', { model: my.s.model })
                            : my.s.provider
                              ? t('translation.myServer.sourceAssistant', { name: my.s.provider })
                              : t('translation.myServer.sourceAssistantUnnamed'),
                      })
                    : t('translation.myServer.notSet')}
          </Text>
          {my.kind === 'state' && myReady ? (
            <Text style={muted} maxFontSizeMultiplier={2}>
              {t('translation.myServer.help', { daily: my.s.daily })}
            </Text>
          ) : null}
          <View style={styles.row}>
            <Button kind="secondary" label={myTesting ? t('translation.settings.testing') : t('translation.settings.test')} onPress={() => void testMine()} disabled={myTesting || my.kind === 'checking'} testID="settings-my-server-test" />
          </View>
          {myStatus ? (
            <Text style={[muted, { color: c.text }]} maxFontSizeMultiplier={2} testID="settings-my-server-status" accessibilityLiveRegion="polite">
              {myStatus}
            </Text>
          ) : null}
        </View>
      ) : null}
      {layout.direct === 'advanced' ? (
        <Pressable onPress={() => setAdvanced((v) => !v)} accessibilityRole="button" aria-expanded={advanced} testID="settings-translation-advanced">
          <Text style={[muted, { color: c.accent, fontWeight: '600' }]} maxFontSizeMultiplier={2}>
            {advanced ? '▾ ' : '▸ '}
            {t('translation.settings.advanced')}
          </Text>
        </Pressable>
      ) : null}
      {layout.direct === 'advanced' && advanced ? (
        <Text style={muted} maxFontSizeMultiplier={2}>
          {t('translation.settings.advancedHelp')}
        </Text>
      ) : null}
      {layout.direct !== 'advanced' || advanced ? (
        <>
          <Text style={[muted, { color: c.text, fontWeight: '600' }]} maxFontSizeMultiplier={2} testID="settings-ollama-title">
            {layout.direct === 'alternative' ? t('translation.settings.alternative') : t('translation.settings.ollama')}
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
        </>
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
