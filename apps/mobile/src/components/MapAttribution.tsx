import { useSyncExternalStore } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { MAP_ATTRIBUTION_URL, MAP_REPORT_URL } from '../config';
import { baseMapStatus, subscribeBaseMapStatus } from './map/baseMap';
import { attributionKind, useBaseMapChoice } from './map/baseMapChoice';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';

/**
 * Always-visible map attribution (required by OSM / OpenFreeMap, spec "Base map"):
 * "OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors" (opens the copyright page) and
 * "Report an error" (OpenStreetMap's page for fixing the map). A custom style keeps the
 * OpenStreetMap credit; one that fell back to OpenFreeMap credits OpenFreeMap.
 *
 * With `left` (the main map): in the bottom-right corner, its right edge lined up with the "+"
 * button above it, under the floating dock (nav/tabs.ts `attributionBottom`); it wraps (right
 * aligned) rather than reach past `left`. Small but still readable and clickable.
 */
export function MapAttribution({
  bottom,
  right,
  left,
  onHeight,
}: {
  bottom: number;
  right: number;
  /** The room it may take on the left (the main map): it is placed in a row from `left` to `right`. */
  left?: number;
  /** Its height (it wraps with large text). */
  onHeight?: (h: number) => void;
}) {
  const c = useUiColors();
  const { t } = useI18n();
  const choice = useBaseMapChoice();
  const status = useSyncExternalStore(subscribeBaseMapStatus, baseMapStatus, baseMapStatus);
  const kind = attributionKind(choice, status === 'primary');
  const box = (
    <View
      style={[styles.box, left != null ? styles.inline : { position: 'absolute', bottom, right }, { backgroundColor: c.surface + 'D9' }]}
      onLayout={onHeight ? (e) => onHeight(Math.round(e.nativeEvent.layout.height)) : undefined}
      testID="map-attribution"
    >
      <Text style={[styles.text, { color: c.textMuted }]} maxFontSizeMultiplier={1.6}>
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
  if (left == null) return box;
  return (
    <View style={[styles.corner, { bottom, left, right }]} pointerEvents="box-none">
      {box}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    maxWidth: '90%',
  },
  corner: { position: 'absolute', alignItems: 'flex-end' },
  // In the corner: never wider than most of the row, so it stays a corner block on a phone.
  inline: { maxWidth: '80%' },
  text: { fontSize: 11, textAlign: 'right' },
  link: { textDecorationLine: 'underline' },
});
