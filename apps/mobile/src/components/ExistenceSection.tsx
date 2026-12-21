/**
 * The existence of a place on its card (places/existence.ts): "Exists", "Closed or gone", "Not
 * found — to check", "Seen on site on <date>"; "I saw it open" (my save's `seenOpenAt`, shared
 * with my friends like my other place fields; it also answers "Still open" to a closed-place
 * check), and for a place of mine not on OpenStreetMap, "Add to OpenStreetMap": an anonymous note
 * at its position (the exact text shown before it is sent), or the iD editor there. Always with
 * the reminder: only what I know myself, never anything copied from a proprietary map.
 */
import { useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { shownName, type PlaceRecord, type SaveRecord } from '@triangulair/data';
import { isOpenAt, noteText, osmEditUrls, type CreatedNote } from '@triangulair/osm';

import { readSignals } from '../closure/glue';
import { osmDate, signalDate } from '../closure/labels';
import { resolveClosure } from '../closure/run';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { osmClient } from '../osm/client';
import { reviewState } from '../osmLink/useReview';
import { categoryLabel } from '../places/card';
import { existenceOf, isDoubtful, type Existence } from '../places/existence';
import { categoryOf } from '../places/filters';
import { googleMapsSearchUrl, osmObjectUrl } from '../places/verifyLinks';
import { Button } from './ui';

/** Web only: data attributes for the end-to-end tests. */
const dataSet = (d: Record<string, string>) => (Platform.OS === 'web' ? { dataSet: d } : {});

interface Props {
  place: PlaceRecord;
  /** My live save of it (null: a friend's place). */
  save: SaveRecord | null;
  /** Friends' saves of it (their "seen open" dates). */
  friendSaves: readonly Pick<SaveRecord, 'seenOpenAt'>[];
}

type NoteState = { s: 'idle' } | { s: 'sending' } | { s: 'sent'; note: CreatedNote } | { s: 'failed' };

export function ExistenceSection({ place, save, friendSaves }: Props) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const { mutate } = useData();
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<NoteState>({ s: 'idle' });
  const [sawNow, setSawNow] = useState(false);
  const friendsSeenAt = Math.max(0, ...friendSaves.map((s) => s.seenOpenAt ?? 0));
  const hours = place.openingHours ?? place.osmTags?.opening_hours;
  const openNow = hours ? isOpenAt(hours, new Date(), { lat: place.lat, lon: place.lon }) : null;
  const input = { place, signals: readSignals(place), notFound: reviewState().matches[place.id]?.kind === 'none', friendsSeenAt, openNow };
  // "Seen on site" and "I saw it open" only when its existence is in doubt (closed, temporarily
  // closed, to check, not on OpenStreetMap); otherwise it simply "Exists".
  const doubtful = isDoubtful(input);
  const raw = existenceOf(input);
  const e: Existence | null = raw?.kind === 'seen' && !doubtful ? { kind: 'exists' } : raw;
  const mine = !!save;
  if (!e && !mine) return null;
  const text = (x: Existence): string => {
    switch (x.kind) {
      case 'exists':
        return t('existence.exists');
      case 'closed':
        return t(x.confirmed ? 'existence.closedConfirmed' : 'existence.closed');
      case 'temporarilyClosed': {
        const date = osmDate(x.reopening, tr.locale);
        return date ? t('existence.temporarilyClosedUntil', { date }) : t('existence.temporarilyClosed');
      }
      case 'unverified':
        return t('existence.unverified');
      case 'seen':
        return t('existence.seen', { date: signalDate(new Date(x.at).toISOString(), tr.locale) ?? '' });
    }
  };
  const cat = categoryOf({ category: place.category, info: null });
  const body = noteText({
    heading: t('addOsm.noteHeading'),
    name: shownName(place),
    category: cat && cat.id !== 'other' ? categoryLabel(cat.id, tr) : null,
    footer: t('addOsm.noteFooter'),
  });
  const urls = osmEditUrls(place);
  const send = () => {
    setNote({ s: 'sending' });
    osmClient()
      .osmApi.note(place, body)
      .then((n) => setNote({ s: 'sent', note: n }))
      .catch(() => setNote({ s: 'failed' }));
  };
  const link = (label: string, url: string, testID: string) => (
    <Pressable onPress={() => void Linking.openURL(url)} accessibilityRole="link" testID={testID}>
      <Text style={{ color: c.accent, fontSize: 14, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </Pressable>
  );

  return (
    <View style={styles.box} testID="card-existence-section">
      {e && (
        <Text style={{ color: e.kind === 'closed' || e.kind === 'temporarilyClosed' || e.kind === 'unverified' ? c.text : c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} testID="card-existence" {...dataSet({ kind: e.kind })}>
          {text(e)}
        </Text>
      )}
      {mine && place.kind !== 'zone' && (doubtful || !place.osmType) && (
        <View style={styles.wrap}>
          {doubtful && <Button
            kind="secondary"
            label={t('existence.sawOpen')}
            onPress={() => {
              const now = Date.now();
              mutate((s) => s.updateSave(place.id, { seenOpenAt: now }));
              // Seen open: answers any closure flag (also one I acknowledged) until the OSM tags change.
              if (place.status === 'maybe_closed' || readSignals(place).length > 0) resolveClosure(place, 'still_open', mutate);
              setSawNow(true);
            }}
            testID="card-saw-open"
          />}
          {!place.osmType && <Button kind="secondary" label={t('addOsm.open')} onPress={() => setAdding((v) => !v)} testID="card-add-osm" />}
        </View>
      )}
      {doubtful && place.kind !== 'zone' && (
        // Plain links to check it before answering: nothing is sent beyond opening them.
        <View style={styles.wrap} testID="card-check-links">
          {link(t('existence.checkGoogle'), googleMapsSearchUrl(place), 'card-check-google')}
          {osmObjectUrl(place) && link(t('existence.checkOsm'), osmObjectUrl(place)!, 'card-check-osm')}
        </View>
      )}
      {sawNow && (
        <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="card-saw-open-done">
          {t('existence.sawOpenDone')}
        </Text>
      )}
      {adding && mine && !place.osmType && (
        <View style={[styles.panel, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} testID="add-osm">
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2} accessibilityRole="header">
            {t('addOsm.title', { name: shownName(place) })}
          </Text>
          <Text style={{ color: c.text, fontSize: 13 }} maxFontSizeMultiplier={2} testID="add-osm-licence">
            {t('addOsm.licence')}
          </Text>
          <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }} maxFontSizeMultiplier={2}>
            {t('addOsm.note')}
          </Text>
          <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
            {t('addOsm.noteHelp')}
          </Text>
          <Text style={[styles.quote, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]} maxFontSizeMultiplier={2} testID="add-osm-note-text">
            {body}
          </Text>
          {note.s === 'sent' ? (
            <View style={styles.wrap} testID="add-osm-note-sent">
              <Text style={{ color: c.text, fontSize: 14 }}>{t('addOsm.noteSent')}</Text>
              {link(t('addOsm.noteView'), note.note.url, 'add-osm-note-view')}
            </View>
          ) : note.s === 'failed' ? (
            <View style={{ gap: 4 }} testID="add-osm-note-failed">
              <Text style={{ color: c.text, fontSize: 14 }}>{t('addOsm.noteFailed')}</Text>
              {link(t('addOsm.noteByHand'), urls.note, 'add-osm-note-by-hand')}
            </View>
          ) : (
            <Button label={note.s === 'sending' ? t('addOsm.noteSending') : t('addOsm.noteSend')} onPress={send} disabled={note.s === 'sending'} testID="add-osm-note-send" />
          )}
          {link(t('addOsm.editor'), urls.id, 'add-osm-editor')}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6, marginTop: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  panel: { gap: 8, padding: 10, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  quote: { fontSize: 13, padding: 8, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
});
