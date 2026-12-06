import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { PlaceRecord } from '@triangulair/data';

import { loadedBaseFeatures } from './map/baseFeatures';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { osmClient } from '../osm/client';
import { annotate, fromNearby, type Candidate } from '../places/add';
import { formatDistance } from '../places/card';
import { shownCandidateName, withOriginal } from '../places/names';
import { useNameDisplay } from '../places/useNames';
import { LINK_RADIUS_M, candidateOfPhoton, candidateOfPoi, linkTarget, nearbyCache, searchNearby, tilePoisNear } from '../places/localSearch';
import { Button } from './ui';

interface Props {
  /** One of my places that is not linked to OpenStreetMap. */
  place: PlaceRecord;
  onLink: (target: Candidate) => void;
}

/**
 * "Link to <name> (OpenStreetMap)" in the card's manage mode (spec "No duplicates"): one of my
 * places not linked to OpenStreetMap, with a place of a similar name within 40 m on the base map
 * (the tiles already loaded, at once) or, when the tiles have none, from Overpass and Photon. After
 * a confirmation the card links my save to that OpenStreetMap object (PlaceCard: undo offered).
 */
export function LinkOsmSection({ place, onLink }: Props) {
  const c = useUiColors();
  const tr = useI18n();
  const nameDisplay = useNameDisplay();
  const { t } = tr;
  const { repo } = useData();
  const [target, setTarget] = useState<Candidate | null>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    setTarget(null);
    setConfirm(false);
    const ctrl = new AbortController();
    const at = { lat: place.lat, lon: place.lon };
    const known = (placeId: string) => {
      const s = repo.getMySaveForPlace(placeId);
      return { mine: !!s && s.deletedAt === null, friendsCount: 0 };
    };
    const found = (list: Candidate[]) => {
      const best = linkTarget(place, annotate(list, known));
      if (best && !ctrl.signal.aborted) setTarget((prev) => (prev?.key === best.key ? prev : best));
      return best;
    };
    void (async () => {
      // The base map's places first: no network when one of them is it.
      const tiles = await loadedBaseFeatures();
      if (ctrl.signal.aborted || found(tilePoisNear(tiles, at, LINK_RADIUS_M).map((p) => candidateOfPoi(p, p.distance)))) return;
      const osm = osmClient();
      await searchNearby(
        at,
        LINK_RADIUS_M,
        {
          network: [
            (signal) =>
              osm.overpass
                .nearbyFast(at, { radius: LINK_RADIUS_M, limit: 20, timeoutMs: 8_000, signal })
                .then((l) => l.map(fromNearby).filter((x): x is Candidate => x !== null)),
            (signal) =>
              osm.photon
                .reverseNearby(at, { radiusM: LINK_RADIUS_M, limit: 10, lang: tr.locale, signal })
                .then((l) => l.map(candidateOfPhoton).filter((x): x is Candidate => x !== null)),
          ],
        },
        (s) => void found(s.list),
        { signal: ctrl.signal, cache: nearbyCache },
      );
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place.id, place.lat, place.lon, place.name]);

  if (!target) return null;
  // In the Latin alphabet, with the original (places/names.ts).
  const name = withOriginal(shownCandidateName(target, nameDisplay));
  return (
    <View style={[styles.box, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} testID="link-osm">
      <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
        {confirm ? t('link.confirm', { name }) : t('link.explain', { distance: formatDistance(target.distance, tr) ?? '' })}
      </Text>
      <View style={styles.row}>
        {confirm ? (
          <>
            <Button label={t('link.do')} onPress={() => onLink(target)} testID="link-osm-confirm" />
            <Button kind="secondary" label={t('common.cancel')} onPress={() => setConfirm(false)} testID="link-osm-cancel" />
          </>
        ) : (
          <Button kind="secondary" label={t('link.offer', { name })} onPress={() => setConfirm(true)} testID="link-osm-offer" />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 12, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
