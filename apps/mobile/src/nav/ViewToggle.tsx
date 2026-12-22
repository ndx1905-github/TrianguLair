/**
 * "Map / List" on the map screen, under the search field: the same filters for both views (the
 * list is the former Places tab; /list opens the map screen in list mode).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import type { MapView } from '../state/AppState';

export function ViewToggle({ value, onChange }: { value: MapView; onChange: (v: MapView) => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  return (
    <View style={[styles.group, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} accessibilityRole="radiogroup" accessibilityLabel={t('mapview.a11y')} testID="view-toggle">
      {(['map', 'list'] as MapView[]).map((v) => {
        const on = v === value;
        return (
          <Pressable
            key={v}
            onPress={() => onChange(v)}
            style={[styles.segment, on && { backgroundColor: c.selectedBg, borderColor: c.accent }]}
            accessibilityRole="radio"
            aria-checked={on}
            testID={`view-${v}`}
          >
            <Text style={{ color: on ? c.accent : c.textMuted, fontWeight: on ? '700' : '500', fontSize: 14 }} maxFontSizeMultiplier={1.8}>
              {t(`mapview.${v}`)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', alignSelf: 'flex-start', marginHorizontal: 8, marginTop: 6, padding: 2, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  segment: { minHeight: 32, minWidth: 64, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: 'transparent' },
});
