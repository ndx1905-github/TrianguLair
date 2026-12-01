/**
 * "A new version is ready · Reload" (web PWA builds only; renders nothing on the phones). The new
 * service worker waits until this button: the database is saved, then the page reloads on the new
 * version. "Later" hides the bar until the next launch, which runs the new version anyway once
 * every tab of the app is closed.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/ui';
import { useMaybeData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useMaybeSync } from '../sync/SyncProvider';
import { PWA_ENABLED, applyUpdate, pwaState, startPwa, subscribePwa } from './pwa';

export function PwaUpdatePrompt() {
  useEffect(() => {
    if (PWA_ENABLED) startPwa();
  }, []);
  const state = useSyncExternalStore(subscribePwa, pwaState, pwaState);
  const [hidden, setHidden] = useState(false);
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const data = useMaybeData();
  const sync = useMaybeSync();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snapshotRequested, setSnapshotRequested] = useState(false);
  const unsafe = data?.durability === 'failed';
  const pending = data?.durability === 'pending';
  if (!PWA_ENABLED || (hidden && !unsafe) || (!state.updateReady && !unsafe && !pending)) return null;
  const exportSnapshot = () => {
    if (!data || typeof document === 'undefined') return;
    const snapshot = data.exportSnapshot();
    const blob = new Blob([new Uint8Array(snapshot)], { type: 'application/vnd.sqlite3' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `triangulair-recovery-${new Date().toISOString().slice(0, 10)}.sqlite`;
    a.click();
    setSnapshotRequested(true);
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };
  const reload = async (acceptRisk = false) => {
    if (busy) return;
    setBusy(true);
    setError(false);
    let releaseDataFence: (() => void) | undefined;
    let resumeSync = () => {};
    try {
      if (sync) resumeSync = await sync.prepareForUpdate();
      if (data) releaseDataFence = await data.quiesceWrites();
      if (acceptRisk) exportSnapshot();
      else await data?.flush();
      await applyUpdate();
    } catch (e) {
      console.error('Could not commit browser data before update', e);
      releaseDataFence?.();
      resumeSync();
      setError(true);
      setBusy(false);
    }
  };
  const retry = async () => {
    if (!data) return;
    setBusy(true);
    setError(false);
    try { await data.retryDurability(); } catch (e) {
      console.error('Browser data durability retry failed', e);
      setError(true);
    } finally { setBusy(false); }
  };
  return (
    <View pointerEvents={busy ? 'auto' : 'box-none'} style={[busy ? styles.updateFence : styles.wrap, { bottom: busy ? 0 : insets.bottom + 12 }]}>
      <View style={[styles.bar, { backgroundColor: c.surface, borderColor: c.border }]} accessibilityRole="alert" testID="pwa-update">
        <Text style={{ color: c.text, fontSize: 14, flexShrink: 1 }} maxFontSizeMultiplier={2}>
          {unsafe ? t('pwa.durability.failed') : pending ? t('pwa.durability.pending') : t('pwa.update')}
        </Text>
        {error ? <Text style={{ color: c.danger, fontSize: 13 }}>{t('pwa.durability.retryFailed')}</Text> : null}
        {unsafe ? <Text style={{ color: c.textMuted, fontSize: 12 }}>{t('pwa.durability.exportHint')}</Text> : null}
        <View style={styles.actions}>
          {unsafe ? <Button kind="secondary" label={t('pwa.durability.export')} onPress={exportSnapshot} testID="pwa-durability-export" /> : null}
          {unsafe ? <Button kind="secondary" label={t('pwa.durability.retry')} disabled={busy} onPress={() => void retry()} testID="pwa-durability-retry" /> : null}
          {state.updateReady ? <Button kind="secondary" label={t('pwa.later')} onPress={() => setHidden(true)} testID="pwa-update-later" /> : null}
          {state.updateReady && !unsafe ? <Button label={t('pwa.reload')} disabled={busy || pending} onPress={() => void reload()} testID="pwa-update-reload" /> : null}
          {unsafe && state.updateReady ? <Button kind="danger" label={t('pwa.durability.confirmReloadAnyway')} disabled={busy || !snapshotRequested} onPress={() => void reload(true)} testID="pwa-update-reload-anyway" /> : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  updateFence: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: 16, backgroundColor: 'rgba(0,0,0,0.08)' },
  wrap: { position: 'absolute', left: 12, right: 12, alignItems: 'center' },
  bar: {
    width: '100%',
    maxWidth: 560,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  actions: { flexDirection: 'row', gap: 8 },
});
