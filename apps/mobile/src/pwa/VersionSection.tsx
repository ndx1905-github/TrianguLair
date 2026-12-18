/**
 * Bottom of Settings: the full release version of this build (e.g. 0.9.0-beta.31), and in the web
 * app (PWA) the build id of the service worker in use and "Check for an update" (which switches to
 * a new version at once when one is waiting, after saving the database).
 */
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '../components/ui';
import { useMaybeData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { RELEASE_VERSION } from '../version';
import { PWA_ENABLED, checkForUpdate, swBuildId } from './pwa';

export function VersionSection() {
  const c = useUiColors();
  const { t } = useI18n();
  const data = useMaybeData();
  const [build, setBuild] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<'up-to-date' | 'unavailable' | null>(null);
  useEffect(() => {
    if (!PWA_ENABLED) return;
    let alive = true;
    void swBuildId().then((b) => alive && setBuild(b));
    return () => {
      alive = false;
    };
  }, []);
  const check = async () => {
    setChecking(true);
    setResult(null);
    try {
      const r = await checkForUpdate(data ? () => data.flush() : undefined);
      if (r !== 'reloading') setResult(r);
    } finally {
      setChecking(false);
    }
  };
  const muted = { color: c.textMuted, fontSize: 13 } as const;
  return (
    <View style={{ gap: 6, marginTop: 16, alignItems: 'center' }} testID="settings-version">
      <Text style={muted} maxFontSizeMultiplier={2} selectable testID="settings-version-text">
        {t('settings.version', { version: RELEASE_VERSION })}
      </Text>
      {build && (
        <Text style={muted} maxFontSizeMultiplier={2} selectable testID="settings-sw-build">
          {t('settings.swBuild', { build })}
        </Text>
      )}
      {PWA_ENABLED && (
        <Button kind="secondary" label={t('settings.checkUpdate')} onPress={() => void check()} disabled={checking} testID="settings-check-update" />
      )}
      {result && (
        <Text style={muted} maxFontSizeMultiplier={2} testID="settings-update-result">
          {t(result === 'up-to-date' ? 'settings.upToDate' : 'settings.updateUnavailable')}
        </Text>
      )}
    </View>
  );
}
