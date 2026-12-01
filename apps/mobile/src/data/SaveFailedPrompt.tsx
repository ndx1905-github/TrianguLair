/**
 * Web: "Your latest changes could not be saved in this browser" with Retry and Download a copy,
 * shown as long as a save of the local database has failed (IndexedDB full, blocked or broken).
 * The changes stay in memory meanwhile and every later edit tries again; renders nothing on the
 * phones and while saves succeed.
 */
import { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useMaybeData } from './DataProvider';

function download(bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/vnd.sqlite3' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `triangulair-unsaved-${new Date().toISOString().slice(0, 10)}.sqlite`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function SaveFailedPrompt() {
  const data = useMaybeData();
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  if (Platform.OS !== 'web' || !data || data.durability !== 'failed') return null;
  const retry = async () => {
    setBusy(true);
    try {
      await data.retrySave();
    } catch {
      // Still failing: the prompt stays.
    } finally {
      setBusy(false);
    }
  };
  const snapshot = data.exportSnapshot;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: insets.bottom + 12 }]}>
      <View style={[styles.bar, { backgroundColor: c.warningBg, borderColor: c.warning }]} accessibilityRole="alert" testID="save-failed">
        <Text style={{ color: c.text, fontSize: 14, flexShrink: 1 }} maxFontSizeMultiplier={2}>
          {t('data.saveFailed')}
        </Text>
        <View style={styles.actions}>
          {snapshot ? <Button kind="secondary" label={t('data.saveDownload')} onPress={() => download(snapshot())} testID="save-failed-download" /> : null}
          <Button label={t('data.saveRetry')} disabled={busy} onPress={() => void retry()} testID="save-failed-retry" />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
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
  },
  actions: { flexDirection: 'row', gap: 8 },
});
