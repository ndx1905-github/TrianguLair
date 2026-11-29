import { useSyncExternalStore } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { JAWG_ATTRIBUTION_URL, MAP_ATTRIBUTION_URL, MAP_REPORT_URL } from '../config';
import { baseMapStatus, subscribeBaseMapStatus } from './map/baseMap';
import { attributionKind, useBaseMapChoice } from './map/baseMapChoice';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';

/**
 * Always-visible map attribution (required by OSM / OpenFreeMap / Jawg, spec "Base map"):
 * "OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors" (opens the copyright page), or
 * "© Jawg Maps" and the OpenStreetMap credit with Jawg, and "Report an error" (OpenStreetMap's page
 * for fixing the map). A custom style keeps the OpenStreetMap credit. A Jawg or custom style that
 * fell back to OpenFreeMap credits OpenFreeMap.
 */
export function MapAttribution({ bottom, right, onHeight }: { bottom: number; right: number; /** Its height (it wraps with large text). */ onHeight?: (h: number) => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const choice = useBaseMapChoice();
  const status = useSyncExternalStore(subscribeBaseMapStatus, baseMapStatus, baseMapStatus);
  const kind = attributionKind(choice, status === 'primary');
  return (
    <View
      style={[styles.box, { bottom, right, backgroundColor: c.surface + 'D9' }]}
      onLayout={onHeight ? (e) => onHeight(Math.round(e.nativeEvent.layout.height)) : undefined}
      testID="map-attribution"
    >
      <Text style={[styles.text, { color: c.textMuted }]} maxFontSizeMultiplier={1.6}>
        {kind === 'jawg' && (
          <>
            <Text accessibilityRole="link" onPress={() => Linking.openURL(JAWG_ATTRIBUTION_URL)}>
              {t('map.attribution.jawg')}
            </Text>
            {' '}
          </>
        )}
        <Text accessibilityRole="link" onPress={() => Linking.openURL(MAP_ATTRIBUTION_URL)}>
          {kind === 'openfreemap' ? t('map.attribution') : t('map.attribution.osm')}
        </Text>
        {' · '}
        <Text accessibilityRole="link" onPress={() => Linking.openURL(MAP_REPORT_URL)} style={styles.link} testID="map-report-error">
          {t('map.reportError')}
        </Text>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    position: 'absolute',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    maxWidth: '90%',
  },
  text: { fontSize: 11 },
  link: { textDecorationLine: 'underline' },
});
