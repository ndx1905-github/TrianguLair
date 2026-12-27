/**
 * "Add to OpenStreetMap" for a place of mine not on OpenStreetMap: an anonymous note at its
 * position (the exact text shown before it is sent), or the iD editor there. Always with the
 * reminder: only what I know myself, never anything copied from a proprietary map. Offered in the
 * card's "More" (manage mode), on the review screen for places not found, and as a small link on
 * the existence line « Pas sur OpenStreetMap · Ajouter à OpenStreetMap – Google Maps » of a public
 * place of mine not on OpenStreetMap (`open` given: the line has the link, this is the panel);
 * never for a personal place. The note's text: places/osmNote.ts.
 */
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { shownName, type PlaceRecord } from '@triangulair/data';
import { osmEditUrls, type CreatedNote } from '@triangulair/osm';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { osmClient } from '../osm/client';
import { osmNoteText } from '../places/osmNote';
import { Button } from './ui';

type NoteState = { s: 'idle' } | { s: 'sending' } | { s: 'sent'; note: CreatedNote } | { s: 'failed' };

export function AddToOsm({ place, testID = 'card-add-osm', open }: { place: PlaceRecord; testID?: string; open?: boolean }) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const [addingHere, setAdding] = useState(false);
  // `open` given: opened by a link elsewhere (the existence line), no button here.
  const adding = open ?? addingHere;
  const [note, setNote] = useState<NoteState>({ s: 'idle' });
  if (place.osmType || place.kind === 'zone') return null;
  if (open === false) return null;
  const body = osmNoteText(place, tr);
  const urls = osmEditUrls(place);
  const send = () => {
    setNote({ s: 'sending' });
    osmClient()
      .osmApi.note(place, body)
      .then((n) => setNote({ s: 'sent', note: n }))
      .catch(() => setNote({ s: 'failed' }));
  };
  const link = (label: string, url: string, id: string) => (
    <Pressable onPress={() => void Linking.openURL(url)} accessibilityRole="link" testID={id}>
      <Text style={{ color: c.accent, fontSize: 14, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </Pressable>
  );
  return (
    <View style={{ gap: 8 }}>
      {open === undefined && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Button kind="secondary" label={t('addOsm.open')} onPress={() => setAdding((v) => !v)} testID={testID} />
        </View>
      )}
      {adding && (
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
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  panel: { gap: 8, padding: 10, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  quote: { fontSize: 13, padding: 8, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
});
