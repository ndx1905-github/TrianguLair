/**
 * Settings › Translation › "Share my Ollama with my friends to translate my comments" (the web app
 * served by my Nextcloud only: the address, model and limits are set in Nextcloud › Settings ›
 * TrianguLair). On: a new token from my Nextcloud goes to my vault, so that every device of mine
 * publishes it to my friends (packages/sync, translate-share.ts). "Make a new key": the old one
 * stops working at once. Off: the token is revoked and leaves my next publication.
 */
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '../components/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useNextcloud } from '../nextcloud/state';
import { fetchTranslateState, revokeTranslateToken, rotateTranslateToken, type TranslateServerState } from '../nextcloud/translateShare';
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
  const [, bump] = useState(0);
  const urls = nc.urls;
  const user = nc.config?.user ?? null;

  useEffect(() => {
    if (!urls || !user) return;
    let live = true;
    fetchTranslateState(urls).then((s) => live && setServer(s), () => live && setServer(null));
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
  const turnOn = () => run(async () => ctl.setTranslationShare(await rotateTranslateToken(urls)));
  const turnOff = () =>
    run(async () => {
      await ctl.setTranslationShare(null);
      await revokeTranslateToken(urls);
    });

  return (
    <View style={{ gap: 8 }} testID="settings-translation-share">
      <Text style={[muted, { color: c.text, fontWeight: '600' }]} maxFontSizeMultiplier={2}>
        {t('translation.share.title')}
      </Text>
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('translation.share.help')}
      </Text>
      {!server.ready ? (
        <Text style={muted} maxFontSizeMultiplier={2} testID="settings-translation-share-not-ready">
          {t('translation.share.notReady')}
        </Text>
      ) : (
        <>
          <ToggleRow label={t('translation.share.on')} value={!!share} onChange={(on) => void (on ? turnOn() : turnOff())} disabled={busy} testID="settings-translation-share-toggle" />
          {share ? (
            <>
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
