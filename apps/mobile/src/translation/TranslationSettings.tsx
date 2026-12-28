/**
 * Settings › Translation (spec "Translation: one source"):
 *
 * - « Translate comments automatically (French ↔ English) » (on by default; it acts only when a
 *   source works): the reader's on-screen translation and the background queue of the whole stock
 *   (agent.tsx, stock.ts), with « 312 / 1,140 comments translated » and Pause / Resume.
 * - One source, shown as such: « Translation: <source> — works » and « Test ». My Nextcloud (its
 *   Assistant, else the Ollama server set in it), else an Ollama server my browser calls (saved
 *   here, only without a Nextcloud of mine), else this browser's built-in translator
 *   (providers.ts `pickActiveSource`). The other methods appear only under « Use another method »,
 *   offered when the source does not work (or none is set); « Reset » goes back to the automatic
 *   choice. Settings of unused methods stay stored but are shown nowhere.
 * - « My friends can use my translation to read my comments »: the one place for it
 *   (OwnerServerShare.tsx).
 * - Never a translation service: nothing else receives the comments.
 */
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, SectionTitle } from '../components/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { forgetStockFailures, myServer, translationSettingsChanged, useBackgroundState, useMyServerTarget, useStockProgress, useTranslationSettingsVersion } from './agent';
import type { SkipReason } from './background';
import { fetchMyServerState, MY_SERVER_TEST_TIMEOUT_MS, myServerErrorText, myServerTranslate, type MyServerView } from './myServer';
import { useNextcloud } from '../nextcloud/state';
import { saveBrowserOllama } from '../nextcloud/translateShare';
import { OwnerServerError, type OwnerServerProblem } from './ownerServer';
import { translatorApi } from './onDevice';
import { OwnerServerShare } from './OwnerServerShare';
import { isModelName, normalizeOllamaUrl, ollamaConfig, ollamaTest, safariBlocksLocalHttp, setOllamaConfig } from './ollama';
import { autoTranslateComments, backgroundSettings, setAutoTranslateComments, setBackgroundSettings, setStockPaused, stockPaused } from './settings';
import { chosenSource, pickActiveSource, setChosenSource, type SourceId } from './providers';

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
  const problemOfError = (e: unknown): OwnerServerProblem => (e instanceof OwnerServerError ? e.problem : 'unreachable');
  useEffect(() => {
    setMyStatus(null);
    if (!target) return setMy(null);
    let live = true;
    setMy({ kind: 'checking' });
    fetchMyServerState(target).then(
      (st) => live && setMy({ kind: 'state', s: st }),
      (e) => live && setMy({ kind: 'error', problem: problemOfError(e), error: e }),
    );
    return () => {
      live = false;
    };
  }, [target]);
  const [other, setOther] = useState(false);
  const [ollamaOk, setOllamaOk] = useState<boolean | null>(null);
  const chosen = chosenSource();
  const myState: 'none' | 'unknown' | 'ready' | 'not-ready' = !target ? 'none' : my?.kind === 'state' ? (my.s.allowed && my.s.ready ? 'ready' : 'not-ready') : my?.kind === 'error' ? 'not-ready' : 'unknown';
  const active = pickActiveSource({ chosen, myServer: myState, onDevice: !!translatorApi(), ollama: !!saved });
  const myReady = myState === 'ready';
  // Whether the active source works: my server by its state, my Ollama by its last test, the browser's own always.
  const works: boolean | null = active === 'my-server' ? (myState === 'ready' ? true : myState === 'unknown' ? null : false) : active === 'ollama' ? ollamaOk : active === 'on-device' ? true : false;
  const showOthers = other || active === null || works === false;
  const choose = (v: SourceId | null) => {
    setChosenSource(v);
    myServer.reset();
    bump((n) => n + 1);
    translationSettingsChanged();
  };
  const sourceName =
    active === 'my-server'
      ? my?.kind === 'state' && my.s.source === 'ollama'
        ? t('translation.source.ncOllama', { model: my.s.model })
        : my?.kind === 'state' && my.s.provider
          ? t('translation.source.assistant', { name: my.s.provider })
          : t('translation.source.assistantUnnamed')
      : active === 'ollama'
        ? t('translation.source.ollama', { model: saved?.model ?? '' })
        : t('translation.source.onDevice');
  const stateText = works === true ? t('translation.source.works') : works === false ? t('translation.source.notWorking') : active === 'ollama' ? t('translation.source.set') : t('translation.source.checking');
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
      const m = myServerErrorText(e, target);
      setMyStatus(t(m.key, m.params));
    } finally {
      setMyTesting(false);
    }
  };
  const mixed = !safari && Platform.OS === 'web' && typeof window !== 'undefined' && window.location.protocol === 'https:' && !!normalized?.startsWith('http:') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(normalized);

  const save = () => {
    if (!valid) return;
    setOllamaConfig({ url: normalized!, model: model.trim() });
    // Saved under « Use another method » while my Nextcloud is there: it becomes the one source.
    if (target) setChosenSource('ollama');
    tellNextcloud(normalized!);
    setUrl(normalized!);
    setStatus(t('translation.settings.saved'));
    bump((n) => n + 1);
    translationSettingsChanged();
  };
  const remove = () => {
    setOllamaConfig(null);
    if (chosenSource() === 'ollama') setChosenSource(null);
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
    if (!changed) setOllamaOk(r.ok);
    setStatus(r.ok ? t('translation.settings.testOk', { model: model.trim() }) : t(`translation.ollama.${r.problem}`));
  };

  return (
    <View style={{ gap: 10 }} testID="settings-translation">
      <SectionTitle>{t('translation.settings.title')}</SectionTitle>
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('translation.settings.intro')}
      </Text>
      <AutoSection />
      <View style={{ gap: 8 }} testID="settings-translation-source">
        <Text style={[muted, { color: c.text, fontWeight: '600' }]} maxFontSizeMultiplier={2} testID="settings-translation-source-line" accessibilityLiveRegion="polite">
          {active ? t('translation.source.line', { source: sourceName, state: stateText }) : t('translation.source.none')}
        </Text>
        {active === 'my-server' && my?.kind === 'error' ? (
          <Text style={[muted, { color: c.danger }]} maxFontSizeMultiplier={2} testID="settings-my-server-state">
            {(() => {
              const m = myServerErrorText(my.error ?? new OwnerServerError(my.problem), target);
              return t(m.key, m.params);
            })()}
          </Text>
        ) : active === 'my-server' && my?.kind === 'state' && !my.s.allowed ? (
          <Text style={[muted, { color: c.danger }]} maxFontSizeMultiplier={2} testID="settings-my-server-state">
            {t('translation.myServer.disabled')}
          </Text>
        ) : active === 'my-server' && my?.kind === 'state' && !my.s.ready ? (
          <Text style={[muted, { color: c.danger }]} maxFontSizeMultiplier={2} testID="settings-my-server-state">
            {t('translation.myServer.notSet')}
          </Text>
        ) : active === 'my-server' && my?.kind === 'state' && myReady ? (
          <Text style={muted} maxFontSizeMultiplier={2}>
            {t('translation.myServer.help', { daily: my.s.daily })}
          </Text>
        ) : null}
        {active === 'my-server' ? (
          <>
            <View style={styles.row}>
              <Button kind="secondary" label={myTesting ? t('translation.settings.testing') : t('translation.settings.test')} onPress={() => void testMine()} disabled={myTesting || my?.kind === 'checking'} testID="settings-my-server-test" />
            </View>
            {myStatus ? (
              <Text style={[muted, { color: c.text }]} maxFontSizeMultiplier={2} testID="settings-my-server-status" accessibilityLiveRegion="polite">
                {myStatus}
              </Text>
            ) : null}
          </>
        ) : active === 'ollama' && !showOthers ? (
          <>
            <View style={styles.row}>
              <Button kind="secondary" label={testing ? t('translation.settings.testing') : t('translation.settings.test')} onPress={() => void test()} disabled={!valid || testing} testID="settings-ollama-test" />
            </View>
            {status ? (
              <Text style={[muted, { color: c.text }]} maxFontSizeMultiplier={2} testID="settings-ollama-status" accessibilityLiveRegion="polite">
                {status}
              </Text>
            ) : null}
          </>
        ) : null}
        {active && works !== false && !other ? null : active ? (
          <Pressable onPress={() => setOther((v) => !v)} accessibilityRole="button" aria-expanded={showOthers} testID="settings-translation-other">
            <Text style={[muted, { color: c.accent, fontWeight: '600' }]} maxFontSizeMultiplier={2}>
              {showOthers ? '▾ ' : '▸ '}
              {t('translation.source.other')}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {showOthers ? (
        <View style={{ gap: 8 }} testID="settings-translation-others">
          <View style={styles.row}>
            {target && active !== 'my-server' ? <Button kind="secondary" label={t('translation.source.useMyServer')} onPress={() => choose('my-server')} testID="settings-use-my-server" /> : null}
            {translatorApi() && active !== 'on-device' ? <Button kind="secondary" label={t('translation.source.useOnDevice')} onPress={() => choose('on-device')} testID="settings-use-on-device" /> : null}
            {chosen ? <Button kind="secondary" label={t('translation.source.reset')} onPress={() => choose(null)} testID="settings-source-reset" /> : null}
          </View>
          <Text style={[muted, { color: c.text, fontWeight: '600' }]} maxFontSizeMultiplier={2} testID="settings-ollama-title">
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
            {(changed || (target && chosen !== 'ollama')) && valid ? <Button label={changed ? t('common.save') : t('translation.source.useOllama')} onPress={save} testID="settings-ollama-save" /> : null}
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
        </View>
      ) : null}
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('translation.settings.privacy')}
      </Text>
      <OwnerServerShare />
    </View>
  );
}

const REASON_ORDER: readonly SkipReason[] = ['tooLong', 'unknownLang', 'unsupportedLang', 'error'];

/**
 * « Translate comments automatically (French ↔ English) », its progress (« 691 / 694 comments
 * translated, 3 impossible (too long, language unknown) », « See » the list with each reason,
 * « Try again ») and Pause / Resume.
 */
function AutoSection() {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const state = useBackgroundState();
  const progress = useStockProgress();
  const [showSkipped, setShowSkipped] = useState(false);
  const on = backgroundSettings().on && autoTranslateComments();
  const paused = stockPaused();
  const muted = { color: c.textMuted, fontSize: 14 } as const;
  const fmt = (n: number) => {
    try {
      return n.toLocaleString(locale);
    } catch {
      return String(n);
    }
  };
  const write = (v: boolean) => {
    setBackgroundSettings({ ...backgroundSettings(), on: v });
    setAutoTranslateComments(v);
    translationSettingsChanged();
  };
  const status =
    state.kind === 'paused'
      ? t(
          state.reason === 'user'
            ? 'translation.settings.stockUser'
            : state.reason === 'quota'
              ? 'translation.settings.stockQuota'
              : state.reason === 'offline'
                ? 'translation.settings.stockOffline'
                : state.reason === 'none'
                  ? 'translation.settings.stockNone'
                  : state.reason === 'hidden'
                    ? 'translation.settings.stockHidden'
                    : 'translation.settings.stockError',
        )
      : state.kind === 'working'
        ? t('translation.settings.stockWorking')
        : progress && progress.total > 0 && progress.done >= progress.total
          ? t('translation.settings.stockDone')
          : progress && progress.total > 0 && progress.impossible > 0 && progress.done + progress.impossible >= progress.total
            ? t('translation.settings.stockDoneSkipped', { count: progress.impossible })
            : '';
  const reasons = progress ? REASON_ORDER.filter((r) => progress.skipped.some((x) => x.reason === r)).map((r) => t(`translation.skip.${r}`)) : [];
  return (
    <View style={{ gap: 8 }} testID="settings-translation-background">
      <ToggleRow label={t('translation.settings.auto')} help={t('translation.settings.autoHelp')} value={on} onChange={write} testID="settings-translation-auto" />
      {on && progress ? (
        <>
          <Text style={[muted, { color: c.text }]} maxFontSizeMultiplier={2} accessibilityLiveRegion="polite" testID="settings-bg-progress">
            {progress.impossible > 0
              ? t('translation.settings.progressSkipped', { done: fmt(progress.done), total: fmt(progress.total), count: progress.impossible, n: fmt(progress.impossible), reasons: reasons.join(', ') })
              : t('translation.settings.progress', { done: fmt(progress.done), total: fmt(progress.total) })}
          </Text>
          {progress.impossible > 0 ? (
            <Pressable onPress={() => setShowSkipped((v) => !v)} accessibilityRole="button" aria-expanded={showSkipped} testID="settings-bg-skipped-toggle">
              <Text style={[muted, { color: c.accent, fontWeight: '600' }]} maxFontSizeMultiplier={2}>
                {showSkipped ? '▾ ' : '▸ '}
                {t('translation.settings.skippedSee')}
              </Text>
            </Pressable>
          ) : null}
          {progress.impossible > 0 && showSkipped ? (
            <View style={{ gap: 6 }} testID="settings-bg-skipped">
              {progress.skipped.slice(0, 50).map((x) => (
                <Text key={x.key} style={muted} maxFontSizeMultiplier={2} numberOfLines={2} testID="settings-bg-skipped-item">
                  {t('translation.settings.skippedItem', { text: x.text.trim().replace(/\s+/g, ' ').slice(0, 80), reason: t(`translation.skip.${x.reason}`), language: t(`translation.skip.into.${x.target}`) })}
                </Text>
              ))}
              <View style={styles.row}>
                <Button
                  kind="secondary"
                  label={t('translation.settings.skippedRetry')}
                  onPress={() => {
                    forgetStockFailures();
                    setShowSkipped(false);
                    translationSettingsChanged();
                  }}
                  testID="settings-bg-skipped-retry"
                />
              </View>
            </View>
          ) : null}
          {status ? (
            <Text style={muted} maxFontSizeMultiplier={2} testID="settings-bg-status">
              {status}
            </Text>
          ) : null}
          {progress.done + progress.impossible < progress.total ? (
            <View style={styles.row}>
              <Button
                kind="secondary"
                label={paused ? t('translation.settings.resume') : t('translation.settings.pause')}
                onPress={() => {
                  setStockPaused(!paused);
                  translationSettingsChanged();
                }}
                testID="settings-bg-pause"
              />
            </View>
          ) : null}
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
