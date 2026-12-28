import { useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { PlaceRecord } from '@triangulair/data';

import { closureCardShown, isTemporary, openSignals, remapTargetOf, reopeningOf, signalsSince } from '../closure/glue';
import { osmDate, signalDate, signalText } from '../closure/labels';
import { relinkRemapped, type Relinked } from '../closure/remap';
import { resolveClosure } from '../closure/run';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { googleMapsSearchUrl, osmObjectUrl } from '../places/verifyLinks';
import { Button } from './ui';

/** Web only: data attributes for the end-to-end tests. */
const dataSet = (d: Record<string, string>) => (Platform.OS === 'web' ? { dataSet: d } : {});

/**
 * Closed-place status on the card (T-113). A place in doubt gets one box: the "maybe closed"
 * badge with its reasons and date, one question with two answers « Il est fermé » / « Il est
 * ouvert » (and a discreet « Plus tard », which only folds the question), and one small line
 * « Vérifier : OpenStreetMap – Google Maps ». Nothing is ever closed or deleted without that
 * answer. A temporary closure (works, hours off, an opening date ahead) asks whether it is still
 * closed: « Il est fermé » answers it without changing anything (not raised again until the OSM
 * tags change). A place re-mapped on OpenStreetMap (deleted, the same place under a new element
 * nearby) is not "maybe closed": « Déplacé ou redessiné sur OpenStreetMap » with « Relier au
 * nouveau » (one tap, Undo on the card).
 */
export function ClosureSection({ place, mine, onRelinked }: { place: PlaceRecord; mine: boolean; onRelinked?: (r: Relinked) => void }) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const { mutate } = useData();
  const [later, setLater] = useState(false);
  const signals = openSignals(place);

  const link = (label: string, url: string, testID: string) => (
    <Pressable onPress={() => void Linking.openURL(url)} accessibilityRole="link" hitSlop={8} testID={testID}>
      <Text style={[styles.small, { color: c.textMuted, textDecorationLine: 'underline' }]} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </Pressable>
  );
  // « Vérifier : OpenStreetMap – Google Maps », as the existence line (PR #189): small, one line.
  const checks = (osmUrl: string | null, google = true) => (
    <View style={styles.wrap} testID="card-check-links">
      <Text style={[styles.small, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
        {t('closure.check')}
      </Text>
      {osmUrl && link(t('existence.osm'), osmUrl, 'card-check-osm')}
      {osmUrl && google && (
        <Text style={[styles.small, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('existence.linkSep')}
        </Text>
      )}
      {google && link(t('existence.googleMaps'), googleMapsSearchUrl(place), 'card-check-google')}
    </View>
  );
  const laterLink = (
    <Pressable onPress={() => setLater(true)} accessibilityRole="button" hitSlop={8} testID="closure-later">
      <Text style={[styles.small, { color: c.textMuted, textDecorationLine: 'underline' }]} maxFontSizeMultiplier={2}>
        {t('closure.later')}
      </Text>
    </Pressable>
  );

  if (closureCardShown(place)) {
    const since = signalDate(signalsSince(signals), tr.locale);
    const temporary = isTemporary(signals);
    const reopening = osmDate(reopeningOf(signals), tr.locale);
    const fromPeople = signals.length > 0 && signals.every((s) => s.source !== 'osm');
    return (
      <View style={[styles.box, { backgroundColor: c.warningBg, borderColor: c.warning }]} testID="closure-maybe" {...dataSet({ temporary: temporary ? '1' : '0' })}>
        <View style={styles.badgeRow}>
          <View style={[styles.badge, { backgroundColor: '#6B7280' }]}>
            <Text style={styles.badgeText} maxFontSizeMultiplier={1.6} testID="closure-badge">
              {temporary ? (reopening ? t('closure.temporaryUntil', { date: reopening }) : t('closure.temporary')) : `✕ ${t('closure.badge')}`}
            </Text>
          </View>
          {since && (
            <Text style={[styles.since, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
              {t('closure.since', { date: since })}
            </Text>
          )}
        </View>
        {signals.map((s, i) => (
          <Text key={`${s.code}-${i}`} style={[styles.reason, { color: c.text }]} maxFontSizeMultiplier={2} testID="closure-reason">
            • {signalText(s, tr)} <Text style={{ color: c.textMuted }}>({t(`closure.reliability.${s.reliability}`)})</Text>
          </Text>
        ))}
        {fromPeople && (
          <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {t('closure.osmHint')}
          </Text>
        )}
        {mine && !later && (
          <>
            <Text style={[styles.hint, { color: c.text }]} maxFontSizeMultiplier={2} testID="closure-question">
              {temporary ? t('closure.askTemporary') : t('closure.ask')}
            </Text>
            <View style={styles.actions}>
              <Button
                kind={temporary ? 'secondary' : 'danger'}
                label={t('closure.isClosed')}
                onPress={() => resolveClosure(place, temporary ? 'acknowledged' : 'closed', mutate)}
                testID="closure-confirm"
              />
              <Button kind="secondary" label={t('closure.isOpen')} onPress={() => resolveClosure(place, 'still_open', mutate)} testID="closure-still-open" />
              {laterLink}
            </View>
          </>
        )}
        {checks(osmObjectUrl(place))}
      </View>
    );
  }
  const remap = mine ? remapTargetOf(place) : null;
  if (remap && !later) {
    const newUrl = osmObjectUrl({ ...place, osmType: remap.ref.type, osmId: remap.ref.id });
    return (
      <View style={[styles.box, { backgroundColor: c.surfaceAlt, borderColor: c.border }]} testID="closure-remapped">
        <Text style={[styles.reason, { color: c.text, fontWeight: '600' }]} maxFontSizeMultiplier={2}>
          {t('closure.remapped')}
        </Text>
        <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('closure.remappedHelp', { name: remap.name })}
        </Text>
        <View style={styles.actions}>
          <Button
            label={t('closure.relink')}
            onPress={() => {
              const r = relinkRemapped(place, mutate);
              if (r) onRelinked?.(r);
            }}
            testID="closure-relink"
          />
          {laterLink}
        </View>
        {/* The new element on OpenStreetMap (Google Maps is on the existence line below). */}
        {checks(newUrl, false)}
      </View>
    );
  }
  if (place.status === 'closed') {
    return (
      <View style={[styles.box, { backgroundColor: c.surfaceAlt, borderColor: c.border }]} testID="closure-closed">
        <Text style={[styles.reason, { color: c.text }]} maxFontSizeMultiplier={2}>
          {t('closure.closed')}
        </Text>
        {mine && (
          <View style={styles.actions}>
            <Button kind="secondary" label={t('closure.reopen')} onPress={() => resolveClosure(place, 'still_open', mutate)} testID="closure-reopen" />
          </View>
        )}
      </View>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  box: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 6, marginTop: 10 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  since: { fontSize: 13 },
  reason: { fontSize: 14 },
  hint: { fontSize: 13 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 4 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  small: { fontSize: 13 },
});
