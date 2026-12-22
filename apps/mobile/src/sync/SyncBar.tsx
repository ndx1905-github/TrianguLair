/**
 * Under the map's filter bar: the note about my storage when there is something to say ("Offline ·
 * 3 changes pending", "Your storage hasn't responded since yesterday", "Reconnect your storage"),
 * and the What's new highlight once "See on the map" was used. What's new itself opens from the
 * bell next to the search field (nav/WhatsNewBell.tsx), shown while something is unread.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Pill } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useAppState } from '../state/AppState';
import { noteText } from './noteText';
import { noteHref, ownNote } from './problems';
import { useMaybeSync } from './SyncProvider';

export function SyncBar() {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const router = useRouter();
  const sync = useMaybeSync();
  const { highlight, setHighlight } = useAppState();
  const snap = sync?.snapshot ?? null;
  if (!snap) return null;
  const note = ownNote(snap.status, snap.publishes);
  if (!note && !highlight) return null;
  const toneBg = note?.tone === 'error' ? c.warningBg : note?.tone === 'warning' ? c.warningBg : c.surface;
  const toneBorder = note?.tone === 'error' ? c.danger : note?.tone === 'warning' ? c.warning : c.border;

  return (
    <View style={styles.row} pointerEvents="box-none">
      {note && (
        <Pressable
          onPress={() => router.push(noteHref(note))}
          style={[styles.note, { backgroundColor: toneBg, borderColor: toneBorder, shadowColor: c.shadow }]}
          accessibilityRole="button"
          accessibilityLiveRegion="polite"
          testID={`sync-note-${note.id}`}
        >
          <Text style={{ color: c.text, fontSize: 14, fontWeight: '600', flexShrink: 1 }} maxFontSizeMultiplier={2}>
            {noteText(note, snap.status, t, locale, Date.now())}
          </Text>
          <Text style={{ color: c.accent, fontSize: 14, fontWeight: '700' }} maxFontSizeMultiplier={2}>
            {note.action === 'storage' ? t('sync.note.fix') : t('sync.note.open')}
          </Text>
        </Pressable>
      )}
      {highlight && (
        <Pill
          label={t('wn.highlight')}
          selected
          onRemove={() => setHighlight(null)}
          removeLabel={t('wn.highlightClear')}
          testID="whatsnew-highlight"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    maxWidth: 460,
    flexShrink: 1,
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
});
