/**
 * The existence of a place on its card (places/existence.ts): "Exists", "Closed or gone", "Not
 * found — to check", "Seen on site on <date>"; when it is in doubt, "I saw it open" (my save's
 * `seenOpenAt`, shared with my friends like my other place fields; it also answers "Still open" to
 * a closed-place check) and links to check it. A place not linked to OpenStreetMap shows nothing
 * here unless the review I ran found nothing for it (a personal place is not a public place to
 * check). A public place of mine I answered "Not on OpenStreetMap" for: « Pas sur OpenStreetMap ·
 * Ajouter à OpenStreetMap – Google Maps », small links (the first opens AddToOsm.tsx here; never on
 * a friend's place). "Add to OpenStreetMap" is also in the card's "More" (manage mode) and the
 * review screen.
 */
import { useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { PlaceRecord, SaveRecord } from '@triangulair/data';
import { isOpenAt } from '@triangulair/osm';

import { closureCardShown, readSignals } from '../closure/glue';
import { osmDate, signalDate } from '../closure/labels';
import { resolveClosure } from '../closure/run';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { reviewState } from '../osmLink/useReview';
import { existenceOf, isDoubtful, type Existence, type ExistenceInput } from '../places/existence';
import { googleMapsSearchUrl, osmObjectUrl } from '../places/verifyLinks';
import { AddToOsm } from './AddToOsm';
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

/** What the existence of a place is worked out from (also used by the card, places/verifyLinks.ts). */
export function existenceInputOf(place: PlaceRecord, friendSaves: readonly Pick<SaveRecord, 'seenOpenAt'>[]): ExistenceInput {
  const friendsSeenAt = Math.max(0, ...friendSaves.map((s) => s.seenOpenAt ?? 0));
  const hours = place.openingHours ?? place.osmTags?.opening_hours;
  const openNow = hours ? isOpenAt(hours, new Date(), { lat: place.lat, lon: place.lon }) : null;
  return { place, signals: readSignals(place), notFound: reviewState().matches[place.id]?.kind === 'none', kept: reviewState().kept.includes(place.id), friendsSeenAt, openNow };
}

/** What the section shows: the existence line, with "Seen on site" only when in doubt. */
function shownExistence(input: ExistenceInput): Existence | null {
  const raw = existenceOf(input);
  return raw?.kind === 'seen' && !isDoubtful(input) ? { kind: 'exists' } : raw;
}

/**
 * Whether the existence section shows its own Google Maps link: the check links when the place is
 * in doubt, or "OpenStreetMap – Google Maps" when it simply exists.
 */
export function existenceShowsChecks(place: PlaceRecord, friendSaves: readonly Pick<SaveRecord, 'seenOpenAt'>[]): boolean {
  // The doubtful-place box (ClosureSection) has its own « Vérifier : OpenStreetMap – Google Maps ».
  if (closureCardShown(place)) return true;
  const input = existenceInputOf(place, friendSaves);
  const k = shownExistence(input)?.kind;
  return isDoubtful(input) || k === 'exists' || k === 'notOnOsm';
}

export function ExistenceSection({ place, save, friendSaves }: Props) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const { mutate } = useData();
  const [sawNow, setSawNow] = useState(false);
  const [adding, setAdding] = useState(false);
  const input = existenceInputOf(place, friendSaves);
  // "Seen on site" and "I saw it open" only when its existence is in doubt (closed, temporarily
  // closed, to check, not on OpenStreetMap); otherwise it simply "Exists".
  const doubtful = isDoubtful(input);
  const e = shownExistence(input);
  const mine = !!save;
  if (!e && !sawNow) return null;
  // The doubtful-place box above already says it, asks, and links the checks: nothing repeated here
  // (no « Fermé ou disparu » + « Je l'ai vu ouvert » under « Il est fermé » / « Il est ouvert »).
  if (closureCardShown(place)) return null;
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
      case 'notOnOsm':
        return t('existence.notOnOsm');
      case 'seen':
        return t('existence.seen', { date: signalDate(new Date(x.at).toISOString(), tr.locale) ?? '' });
    }
  };
  const link = (label: string, url: string, testID: string) => (
    <Pressable onPress={() => void Linking.openURL(url)} accessibilityRole="link" hitSlop={8} testID={testID}>
      <Text style={{ color: c.textMuted, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </Pressable>
  );

  return (
    <View style={styles.box} testID="card-existence-section">
      {e?.kind === 'exists' && (
        // It exists: just "OpenStreetMap – Google Maps", both links, same small size.
        <View style={styles.wrap} testID="card-existence" accessibilityLabel={text(e)} {...dataSet({ kind: e.kind })}>
          {osmObjectUrl(place) ? (
            <Pressable onPress={() => void Linking.openURL(osmObjectUrl(place)!)} accessibilityRole="link" hitSlop={8} testID="card-existence-osm">
              <Text style={{ color: c.textMuted, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
                {t('existence.osm')}
              </Text>
            </Pressable>
          ) : (
            <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
              {t('existence.osm')}
            </Text>
          )}
          <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
            {t('existence.linkSep')}
          </Text>
          <Pressable onPress={() => void Linking.openURL(googleMapsSearchUrl(place))} accessibilityRole="link" hitSlop={8} testID="card-existence-google">
            <Text style={{ color: c.textMuted, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
              {t('existence.googleMaps')}
            </Text>
          </Pressable>
        </View>
      )}
      {e?.kind === 'notOnOsm' && (
        // A public place not on OpenStreetMap: « Pas sur OpenStreetMap · Ajouter à OpenStreetMap – Google Maps ».
        <>
          <View style={styles.wrap} testID="card-existence" accessibilityLabel={text(e)} {...dataSet({ kind: e.kind })}>
            <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
              {text(e)}
            </Text>
            {mine && (
              <>
                <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                  {t('existence.dot')}
                </Text>
                <Pressable onPress={() => setAdding((v) => !v)} accessibilityRole="link" aria-expanded={adding} hitSlop={8} testID="card-existence-add-osm">
                  <Text style={{ color: c.textMuted, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
                    {t('addOsm.open')}
                  </Text>
                </Pressable>
              </>
            )}
            <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
              {mine ? t('existence.linkSep') : t('existence.dot')}
            </Text>
            <Pressable onPress={() => void Linking.openURL(googleMapsSearchUrl(place))} accessibilityRole="link" hitSlop={8} testID="card-existence-google">
              <Text style={{ color: c.textMuted, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
                {t('existence.googleMaps')}
              </Text>
            </Pressable>
          </View>
          {mine && <AddToOsm place={place} open={adding} />}
        </>
      )}
      {e && e.kind !== 'exists' && e.kind !== 'notOnOsm' && (
        <Text style={{ color: e.kind === 'closed' || e.kind === 'temporarilyClosed' || e.kind === 'unverified' ? c.text : c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} testID="card-existence" {...dataSet({ kind: e.kind })}>
          {text(e)}
        </Text>
      )}
      {mine && doubtful && (
        <View style={styles.wrap}>
          <Button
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
          />
        </View>
      )}
      {doubtful && (
        // Plain links to check it before answering, one small line « Vérifier : OpenStreetMap –
        // Google Maps » (as the existence line and the doubtful-place box): nothing is sent beyond opening them.
        <View style={styles.wrap} testID="card-check-links">
          <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
            {t('closure.check')}
          </Text>
          {osmObjectUrl(place) && link(t('existence.osm'), osmObjectUrl(place)!, 'card-check-osm')}
          {osmObjectUrl(place) && (
            <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
              {t('existence.linkSep')}
            </Text>
          )}
          {link(t('existence.googleMaps'), googleMapsSearchUrl(place), 'card-check-google')}
        </View>
      )}
      {sawNow && (
        <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="card-saw-open-done">
          {t('existence.sawOpenDone')}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6, marginTop: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
});
