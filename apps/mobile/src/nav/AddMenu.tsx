/**
 * The map's "+" (bottom-right, above the tab bar): a small menu with "Add a place" and "Draw a
 * zone" (the zone button used to sit on the map itself). A tap outside or "+" again closes it.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';

export function AddButton({ open, onPress }: { open: boolean; onPress: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  return (
    <Pressable
      onPress={onPress}
      style={[styles.fab, { backgroundColor: c.accent, shadowColor: c.shadow }]}
      accessibilityRole="button"
      aria-expanded={open}
      aria-haspopup="menu"
      accessibilityLabel={open ? t('addMenu.close') : t('addMenu.open')}
      testID="open-add"
    >
      <Text style={styles.fabText} maxFontSizeMultiplier={1.4}>
        {open ? '×' : '+'}
      </Text>
    </Pressable>
  );
}

export function AddMenu({ bottom, right, onClose, onPlace, onZone }: { bottom: number; right: number; onClose: () => void; onPlace: () => void; onZone: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const item = (icon: string, label: string, help: string, onPress: () => void, testID: string) => (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.item, { backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
      accessibilityRole="menuitem"
      accessibilityLabel={label}
      accessibilityHint={help}
      testID={testID}
    >
      <Text style={[styles.icon, { color: c.accent }]} maxFontSizeMultiplier={1.4}>
        {icon}
      </Text>
      <View style={{ flexShrink: 1 }}>
        <Text style={[styles.label, { color: c.text }]} maxFontSizeMultiplier={2}>
          {label}
        </Text>
        <Text style={[styles.help, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {help}
        </Text>
      </View>
    </Pressable>
  );
  return (
    <>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('addMenu.close')} testID="add-menu-backdrop" />
      <View
        style={[styles.menu, { bottom, right, backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow }]}
        accessibilityRole="menu"
        testID="add-menu"
      >
        {item('📍', t('addMenu.place'), t('addMenu.placeHelp'), onPlace, 'add-place')}
        <View style={[styles.sep, { backgroundColor: c.border }]} />
        {item('◱', t('addMenu.zone'), t('addMenu.zoneHelp'), onZone, 'open-new-zone')}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  fab: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  fabText: { color: '#FFFFFF', fontSize: 32, fontWeight: '400', marginTop: -2 },
  menu: {
    position: 'absolute',
    width: 280,
    maxWidth: '90%',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10 },
  icon: { fontSize: 22, width: 28, textAlign: 'center' },
  label: { fontSize: 16, fontWeight: '700' },
  help: { fontSize: 13, marginTop: 1 },
  sep: { height: StyleSheet.hairlineWidth },
});
