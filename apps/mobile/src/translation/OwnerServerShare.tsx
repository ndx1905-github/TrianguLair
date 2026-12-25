/**
 * Settings › Translation › « My friends can use my translation to read my comments »: the one place
 * where this is chosen (the Nextcloud settings page no longer has it), with the friends' daily
 * limit beside it. The web app served by my Nextcloud only, whatever translates there (its
 * Assistant or the Ollama server set in it). On: sharing is turned on in my Nextcloud
 * (`tshare_enabled`) and a new token goes to my vault, so that every device of mine publishes it to
 * my friends (packages/sync, translate-share.ts). "Make a new key": the old one stops working at
 * once. Off: the token is revoked, sharing is turned off, and the token leaves my next publication.
 * Since my comments' translations are published with them (stock.ts), friends rarely need it.
 */
import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { Button } from '../components/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useNextcloud } from '../nextcloud/state';
import { fetchTranslateState, revokeTranslateToken, rotateTranslateToken, saveFriendsSharing, type TranslateServerState } from '../nextcloud/translateShare';
import { useMaybeSync } from '../sync/SyncProvider';

export function OwnerServerShare() {
  const c = useUiColors();
  const { t } = useI18n();
  const nc = useNextcloud();
  const sync = useMaybeSync();
  const ctl = sync?.controller() ?? null;
  const [server, setServer] = useState<TranslateServerState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [daily, setDaily] = useState('');
  const [, bump] = useState(0);
  const urls = nc.urls;
  const user = nc.config?.user ?? null;

  useEffect(() => {
    if (!urls || !user) return;
    let live = true;
    fetchTranslateState(urls).then(
      (s) => {
        if (!live) return;
        setServer(s);
        setDaily(String(s.daily));
      },
      () => live && setServer(null),
    );
    return () => {
      live = false;
    };
  }, [urls, user]);

  if (!urls || !user || !ctl || !server?.allowed) return null;
  const share = ctl.translationShare();
  const muted = { color: c.textMuted, fontSize: 14 } as const;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(false);
    try {
      await fn();
      setServer(await fetchTranslateState(urls));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
      bump((n) => n + 1);
    }
  };
  const turnOn = () =>
    run(async () => {
      if (!server.enabled) await saveFriendsSharing(urls, { enabled: true });
      await ctl.setTranslationShare(await rotateTranslateToken(urls));
    });
  const turnOff = () =>
    run(async () => {
      await ctl.setTranslationShare(null);
      await revokeTranslateToken(urls);
      await saveFriendsSharing(urls, { enabled: false });
    });
  const saveDaily = () => {
    const n = parseInt(daily, 10);
    if (Number.isFinite(n) && n > 0 && n !== server.daily) void run(async () => void (await saveFriendsSharing(urls, { daily: n })));
  };
  const on = !!share && server.enabled;

  return (
    <View style={{ gap: 8 }} testID="settings-translation-share">
      <Text style={[muted, { color: c.text, fontWeight: '600' }]} maxFontSizeMultiplier={2}>
        {t('translation.share.title')}
      </Text>
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('translation.share.help')}
      </Text>
      {!server.sourceReady ? (
        <Text style={muted} maxFontSizeMultiplier={2} testID="settings-translation-share-not-ready">
          {t('translation.share.notReady')}
        </Text>
      ) : (
        <>
          <ToggleRow label={t('translation.share.on')} help={t('translation.share.onHelp')} value={on} onChange={(v) => void (v ? turnOn() : turnOff())} disabled={busy} testID="settings-translation-share-toggle" />
          {on ? (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text style={muted} maxFontSizeMultiplier={2}>
                  {t('translation.share.daily')}
                </Text>
                <TextInput
                  value={daily}
                  onChangeText={setDaily}
                  onBlur={saveDaily}
                  onSubmitEditing={saveDaily}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  style={{ borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, minWidth: 80, color: c.text, borderColor: c.border, backgroundColor: c.surface }}
                  accessibilityLabel={t('translation.share.daily')}
                  testID="settings-translation-share-daily"
                />
              </View>
              <Text style={muted} maxFontSizeMultiplier={2}>
                {server.tokenSet ? t('translation.share.active') : t('translation.share.revokedOnServer')}
              </Text>
              <Button kind="secondary" label={t('translation.share.newKey')} onPress={() => void turnOn()} disabled={busy} testID="settings-translation-share-rotate" />
              <Text style={muted} maxFontSizeMultiplier={2}>
                {t('translation.share.newKeyHint')}
              </Text>
            </>
          ) : null}
        </>
      )}
      {error ? (
        <Text style={[muted, { color: c.danger }]} maxFontSizeMultiplier={2} accessibilityLiveRegion="polite">
          {t('translation.share.failed')}
        </Text>
      ) : null}
    </View>
  );
}
