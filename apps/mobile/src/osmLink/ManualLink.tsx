/**
 * "Link to OpenStreetMap…" (the card's manage mode; "Pick on the map" / "Search another name" in the
 * one-by-one review): when the automatic matching missed it, I link my place to an OpenStreetMap
 * object myself (manual.ts).
 *
 * - Pick on the map: my place on a map; I tap a place of the base map, named or not (its OSM
 *   reference from the tile, or found again around the tap by its name, or by its position and
 *   category when drawn without one: "Unnamed café") or one of the numbered OpenStreetMap places
 *   within 150 m (also listed under the map, whatever their name);
 * - Search another name: a text (my name at first) searched around my place (Overpass, accents and
 *   case ignored, then Photon), the results with their distance.
 *
 * The place chosen: its name, category and distance; "Keep my name" (the default when the names
 * differ) or "Use the OpenStreetMap name"; the usual confirmation, then the link (`linkByHand`),
 * remembered as a link made by hand (review.ts `recordManualLink`).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { shownName, type PlaceRecord } from '@triangulair/data';

import Map from '../components/map/Map';
import { loadedBaseFeatures } from '../components/map/baseFeatures';
import type { BasePoi } from '../places/basePoi';
import { useBaseMap } from '../components/map/useBaseMap';
import { MapAttribution } from '../components/MapAttribution';
import { Button, Segmented } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useFactsLookup, useTags } from '../data/usePlaces';
import { useIsDark, useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { osmClient } from '../osm/client';
import { buildPin } from '../pins/build';
import { fromNearby } from '../places/add';
import { categoryLabel, formatDistance, type Translator } from '../places/card';
import { EMPTY_FILTER, categoryOf } from '../places/filters';
import { candidateOfPhoton, candidateOfPoi, tilePoisNear } from '../places/localSearch';
import { shownOsmName, withOriginal } from '../places/names';
import { useNameDisplay } from '../places/useNames';
import { iconPath } from '../theme/tags';
import {
  MANUAL_SEARCH_RADIUS_M,
  PICK_RADIUS_M,
  RESOLVE_RADIUS_M,
  UNNAMED_RESOLVE_RADIUS_M,
  customNameAfter,
  linkByHand,
  manualLinkRecord,
  mergePicks,
  nameChoiceOf,
  pickOf,
  poiPickable,
  resolveTapped,
  resolveUnnamed,
  searchBBox,
  tagOf,
  unnamedLabel,
  type Pickable,
} from './manual';
import type { LinkCandidate } from './match';
import { PlaceActions } from './PlaceActions';
import { forget, recordManualLink, type LinkRecord } from './review';
import { candidatePinId, osmUrl, reviewMapModel } from './reviewMap';
import { updateReview } from './useReview';

export type ManualMode = 'map' | 'search';

/** Web only: data attributes for the end-to-end tests. */
const dataSet = (d: Record<string, string>) => (Platform.OS === 'web' ? { dataSet: d } : {});

const isMineOf = (repo: ReturnType<typeof useData>['repo']) => (id: string) => {
  const s = repo.getMySaveForPlace(id);
  return !!s && s.deletedAt === null;
};

/**
 * A place of the base map tapped: an OSM pick, its reference from the tile or found again around
 * the tap, by its name, or (drawn without a name) by its position and category: then "Unnamed café".
 */
export async function pickTapped(poi: BasePoi, place: PlaceRecord, isMine: (id: string) => boolean, tr: Translator, signal?: AbortSignal): Promise<LinkCandidate | null> {
  const nodes = (list: Awaited<ReturnType<ReturnType<typeof osmClient>['overpass']['nearbyFast']>>) => list.map(fromNearby).filter((x): x is NonNullable<typeof x> => x !== null);
  if (poi.unnamed) {
    const hit: Pickable | null = poi.ref
      ? candidateOfPoi(poi, null)
      : resolveUnnamed(poi, nodes(await osmClient().overpass.atSpot(poi, { radius: UNNAMED_RESOLVE_RADIUS_M, tag: tagOf(poi.osmCategory), limit: 20, timeoutMs: 8_000, ...(signal && { signal }) })));
    if (!hit) return null;
    const c = pickOf(place, hit, isMine);
    // Named on OpenStreetMap after all (not on the tile): that name.
    return c && !hit.name.trim() ? { ...c, name: unnamedLabel(hit.osmCategory ?? poi.osmCategory, tr), unnamed: true } : c;
  }
  const base = poiPickable(poi, candidateOfPoi(poi, null));
  if (poi.ref) return pickOf(place, base, isMine);
  const around = await osmClient().overpass.nearbyFast(poi, { radius: RESOLVE_RADIUS_M, limit: 30, timeoutMs: 8_000, ...(signal && { signal }) });
  const hit = resolveTapped(poi, nodes(around));
  return hit ? pickOf(place, { ...hit, ...(poi.variants && { variants: poi.variants }) }, isMine) : null;
}

type Status = 'idle' | 'loading' | 'failed' | 'done';

interface Props {
  place: PlaceRecord;
  via: LinkRecord['via'];
  initialMode?: ManualMode;
  onLinked: (r: { from: PlaceRecord; to: string; name: string }) => void;
  onClose: () => void;
  /** "Delete this place" done (the place went to the trash). */
  onDeleted?: () => void;
}

export function ManualLink({ place, via, initialMode = 'map', onLinked, onClose, onDeleted }: Props) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const dark = useIsDark();
  const baseMap = useBaseMap(dark);
  const nameDisplay = useNameDisplay();
  const lookup = useFactsLookup();
  const { tags, byId } = useTags();
  const { repo, mutate } = useData();
  const isMine = useMemo(() => isMineOf(repo), [repo]);
  const [mode, setMode] = useState<ManualMode>(initialMode);
  const [nearby, setNearby] = useState<LinkCandidate[]>([]);
  const [nearbyStatus, setNearbyStatus] = useState<Status>('idle');
  const [query, setQuery] = useState(() => place.myName || place.name);
  const [results, setResults] = useState<LinkCandidate[]>([]);
  const [searchStatus, setSearchStatus] = useState<Status>('idle');
  const [picked, setPicked] = useState<LinkCandidate | null>(null);
  const [resolving, setResolving] = useState<string | null>(null);
  const [unresolved, setUnresolved] = useState<string | null>(null);
  const [keepMine, setKeepMine] = useState(true);
  const ctrl = useRef<AbortController | null>(null);
  const at = useMemo(() => ({ lat: place.lat, lon: place.lon }), [place.lat, place.lon]);

  const pick = (p: LinkCandidate | null) => {
    setPicked(p);
    setUnresolved(null);
    // "Keep my name" first when the names differ.
    setKeepMine(true);
  };

  // The OpenStreetMap places around (base map at once, then Overpass), whatever their name.
  useEffect(() => {
    if (mode !== 'map') return;
    const ac = new AbortController();
    setNearbyStatus('loading');
    const show = (list: Pickable[]) =>
      setNearby(
        mergePicks([list], at, { radiusM: PICK_RADIUS_M })
          .map((x) => pickOf(place, x, isMine))
          .filter((x): x is LinkCandidate => x !== null)
          .slice(0, 12),
      );
    void (async () => {
      const tiles = await loadedBaseFeatures();
      if (ac.signal.aborted) return;
      const fromTiles = tilePoisNear(tiles, at, PICK_RADIUS_M).map((p) => poiPickable(p, candidateOfPoi(p, p.distance)));
      show(fromTiles);
      try {
        const net = await osmClient().overpass.nearbyFast(at, { radius: PICK_RADIUS_M, limit: 40, timeoutMs: 8_000, signal: ac.signal });
        if (ac.signal.aborted) return;
        show([...net.map(fromNearby).filter((x): x is NonNullable<typeof x> => x !== null), ...fromTiles]);
        setNearbyStatus('done');
      } catch {
        if (!ac.signal.aborted) setNearbyStatus(fromTiles.length > 0 ? 'done' : 'failed');
      }
    })();
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, place.id, at]);

  useEffect(() => () => ctrl.current?.abort(), []);

  const onTap = (poi: BasePoi) => {
    ctrl.current?.abort();
    const ac = new AbortController();
    ctrl.current = ac;
    const label = poi.unnamed ? unnamedLabel(poi.osmCategory, tr) : poi.name;
    setResolving(label);
    setUnresolved(null);
    void pickTapped(poi, place, isMine, tr, ac.signal)
      .then((p) => {
        if (ac.signal.aborted) return;
        if (p) pick(p);
        else setUnresolved(label);
      })
      .catch(() => !ac.signal.aborted && setUnresolved(label))
      .finally(() => !ac.signal.aborted && setResolving(null));
  };

  const search = async () => {
    const q = query.trim();
    if (!q) return;
    ctrl.current?.abort();
    const ac = new AbortController();
    ctrl.current = ac;
    setSearchStatus('loading');
    const osm = osmClient();
    const [ovp, pho] = await Promise.allSettled([
      osm.overpass.searchNameInBBox(q, searchBBox(at, MANUAL_SEARCH_RADIUS_M), { center: at, limit: 30, fold: true, timeoutMs: 9_000, signal: ac.signal }),
      osm.photon.search(q, { near: at, zoom: 16, locationBiasScale: 0.2, limit: 10, lang: tr.locale, signal: ac.signal }),
    ]);
    if (ac.signal.aborted) return;
    if (ovp.status === 'rejected' && pho.status === 'rejected') {
      setSearchStatus('failed');
      return;
    }
    const lists = [
      ovp.status === 'fulfilled' ? ovp.value.map(fromNearby).filter((x): x is NonNullable<typeof x> => x !== null) : [],
      pho.status === 'fulfilled' ? pho.value.map((r, i) => candidateOfPhoton(r, i)).filter((x): x is NonNullable<typeof x> => x !== null) : [],
    ];
    setResults(
      mergePicks(lists, at, { radiusM: MANUAL_SEARCH_RADIUS_M, query: q })
        .map((x) => pickOf(place, x, isMine))
        .filter((x): x is LinkCandidate => x !== null)
        .slice(0, 15),
    );
    setSearchStatus('done');
  };

  const choice = picked ? nameChoiceOf(place, picked.name, !!picked.unnamed) : null;
  const confirm = () => {
    if (!picked || !choice) return;
    const custom = customNameAfter(choice, keepMine);
    const to = mutate((s) => linkByHand(s, place, picked, custom));
    if (!to) return;
    const now = Date.now();
    updateReview((s) => recordManualLink(forget(s, [place.id]), manualLinkRecord(place, to, picked, via, now), place.osmType ? place.id : undefined));
    onLinked({ from: place, to, name: custom ?? (picked.unnamed ? shownName(place) : picked.name) });
  };

  const model = useMemo(() => {
    const facts = lookup(place.id);
    const look = facts ? buildPin({ facts, match: 'match' }, EMPTY_FILTER, tags, byId, false) : { colors: [], iconPath: iconPath('fallback') };
    const cands = picked && !nearby.some((x) => x.ref.type === picked.ref.type && x.ref.id === picked.ref.id) ? [...nearby, picked] : nearby;
    const chosen = picked ? cands.findIndex((x) => x.ref.type === picked.ref.type && x.ref.id === picked.ref.id) : -1;
    return {
      cands,
      ...reviewMapModel({
        place: { id: place.id, name: place.myName || place.name, lat: place.lat, lon: place.lon },
        mine: look,
        candidates: cands,
        chosen,
        nameDisplay,
        labels: {
          mine: t('osmReview.mine'),
          minePin: (name) => t('osmReview.minePin', { name }),
          candidatePin: (n, name) => t('osmReview.candidatePin', { n, name }),
          distance: picked ? formatDistance(picked.distanceM, tr) : null,
        },
      }),
    };
  }, [place, nearby, picked, lookup, tags, byId, nameDisplay, t, tr]);

  const line = (x: LinkCandidate) => {
    const name = x.unnamed ? x.name : withOriginal(shownOsmName(x.name, null, nameDisplay));
    // "Unnamed café" tells its category already.
    const cat = x.category && !x.unnamed ? categoryOf({ category: x.category, info: null }) : null;
    const parts = [name, cat ? categoryLabel(cat.id, tr) : x.unnamed ? null : x.category, formatDistance(x.distanceM, tr)].filter(Boolean);
    return `${parts.join(' · ')}${x.alreadyMine ? ` · ${t('osmReview.alreadyMine')}` : ''}`;
  };
  const isPicked = (x: LinkCandidate) => !!picked && picked.ref.type === x.ref.type && picked.ref.id === x.ref.id;
  const row = (x: LinkCandidate, i: number, prefix: string) => (
    <Pressable
      key={`${x.ref.type}/${x.ref.id}`}
      onPress={() => pick(x)}
      accessibilityRole="radio"
      aria-checked={isPicked(x)}
      style={[styles.row, { borderColor: isPicked(x) ? c.accent : c.border }]}
      testID={`${prefix}-${i + 1}`}
      {...dataSet({ osmRef: `${x.ref.type}/${x.ref.id}` })}
    >
      <Text style={{ color: isPicked(x) ? c.text : c.textMuted, fontWeight: isPicked(x) ? '700' : '400', fontSize: 14 }} maxFontSizeMultiplier={2}>
        {prefix === 'manual-near' ? `${i + 1}. ${line(x)}` : line(x)}
      </Text>
    </Pressable>
  );

  const name = picked?.unnamed ? picked.name : withOriginal(shownOsmName(picked?.name ?? '', null, nameDisplay));
  return (
    <View style={[styles.box, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} testID="manual-link">
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2} accessibilityRole="header">
        {t('manualLink.title', { name: place.myName || place.name })}
      </Text>
      <Segmented
        options={[
          { value: 'map' as ManualMode, label: t('manualLink.modeMap') },
          { value: 'search' as ManualMode, label: t('manualLink.modeSearch') },
        ]}
        value={mode}
        onChange={setMode}
        testID="manual-link-mode"
      />
      {mode === 'map' ? (
        <>
          <Text style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {t('manualLink.mapHint')}
          </Text>
          <View style={[styles.map, { borderColor: c.border }]} testID="manual-link-map" {...dataSet({ lat: String(place.lat), lon: String(place.lon) })}>
            <Map
              baseMap={baseMap}
              center={at}
              zoom={18}
              pins={model.pins}
              shapes={model.shapes}
              selectedPinId={model.selectedPinId}
              onPinPress={(id) => {
                const hit = model.cands.find((x) => candidatePinId(x) === id);
                if (hit) pick(hit);
              }}
              onBasePoiPress={onTap}
              unnamedPois
            />
            <MapAttribution bottom={4} right={6} />
          </View>
          {resolving && <Text style={[styles.muted, { color: c.textMuted }]}>{t('manualLink.resolving', { name: resolving })}</Text>}
          {unresolved && (
            <Text style={[styles.muted, { color: c.text }]} testID="manual-link-unresolved">
              {t('manualLink.unresolved', { name: unresolved })}
            </Text>
          )}
          <Text style={[styles.muted, { color: c.textMuted, fontWeight: '700' }]}>{t('manualLink.nearby', { distance: formatDistance(PICK_RADIUS_M, tr) ?? '' })}</Text>
          <View style={styles.list} testID="manual-link-nearby">
            {nearby.map((x, i) => row(x, i, 'manual-near'))}
          </View>
          {nearby.length === 0 && (
            <Text style={[styles.muted, { color: c.textMuted }]} testID="manual-link-nearby-status">
              {nearbyStatus === 'loading' ? t('manualLink.nearbyLoading') : nearbyStatus === 'failed' ? t('manualLink.nearbyFailed') : t('manualLink.nearbyNone')}
            </Text>
          )}
        </>
      ) : (
        <>
          <View style={styles.wrap}>
            <TextInput
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => void search()}
              returnKeyType="search"
              maxLength={60}
              style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
              accessibilityLabel={t('manualLink.searchLabel')}
              maxFontSizeMultiplier={2}
              testID="manual-link-query"
            />
            <Button label={t('manualLink.searchDo')} onPress={() => void search()} disabled={searchStatus === 'loading' || !query.trim()} testID="manual-link-search" />
          </View>
          <View style={styles.list} testID="manual-link-results">
            {results.map((x, i) => row(x, i, 'manual-result'))}
          </View>
          {searchStatus !== 'idle' && results.length === 0 && (
            <Text style={[styles.muted, { color: c.textMuted }]} testID="manual-link-search-status">
              {searchStatus === 'loading' ? t('manualLink.searching') : searchStatus === 'failed' ? t('manualLink.searchFailed') : t('manualLink.searchNone')}
            </Text>
          )}
        </>
      )}
      {picked && choice && (
        <View style={[styles.picked, { borderColor: c.accent, backgroundColor: c.surface }]} testID="manual-link-picked" {...dataSet({ osmRef: `${picked.ref.type}/${picked.ref.id}` })}>
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2} testID="manual-link-picked-name">
            {name}
          </Text>
          <Text style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="manual-link-picked-details">
            {[picked.category && !picked.unnamed ? (categoryOf({ category: picked.category, info: null }) ? categoryLabel(categoryOf({ category: picked.category, info: null })!.id, tr) : picked.category) : null, t('manualLink.distance', { distance: formatDistance(picked.distanceM, tr) ?? '' })].filter(Boolean).join(' · ')}
          </Text>
          {picked.alreadyMine && <Text style={[styles.muted, { color: c.text }]}>{t('manualLink.alreadyMine')}</Text>}
          <Pressable onPress={() => void Linking.openURL(osmUrl(picked.ref))} accessibilityRole="link" testID="manual-link-osm">
            <Text style={{ color: c.accent, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
              {t('osmReview.viewOsm')}
            </Text>
          </Pressable>
          {choice.unnamed && (
            <Text style={[styles.muted, { color: c.text }]} maxFontSizeMultiplier={2} testID="manual-link-unnamed-keep">
              {t('manualLink.unnamedKeep', { name: choice.mine ?? '' })}
            </Text>
          )}
          {choice.differ && (
            <View style={{ gap: 4 }} accessibilityRole="radiogroup">
              {[true, false].map((keep) => (
                <Pressable key={String(keep)} onPress={() => setKeepMine(keep)} accessibilityRole="radio" aria-checked={keepMine === keep} style={styles.radio} testID={keep ? 'manual-link-keep-name' : 'manual-link-osm-name'}>
                  <View style={[styles.dot, { borderColor: c.accent, backgroundColor: keepMine === keep ? c.accent : 'transparent' }]} />
                  <Text style={{ color: c.text, fontSize: 14, flexShrink: 1 }} maxFontSizeMultiplier={2}>
                    {keep ? t('manualLink.keepName', { name: choice.mine ?? '' }) : t('manualLink.osmName', { name })}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} testID="manual-link-confirm-text">
            {t('link.confirm', { name })}
          </Text>
          <View style={styles.wrap}>
            <Button label={t('link.do')} onPress={confirm} testID="manual-link-confirm" />
            <Button kind="secondary" label={t('common.cancel')} onPress={() => pick(null)} testID="manual-link-cancel" />
          </View>
        </View>
      )}
      <View style={styles.wrap}>
        <Button kind="secondary" label={t('manualLink.close')} onPress={onClose} testID="manual-link-close" />
      </View>
      <PlaceActions place={place} onDeleted={onDeleted ?? onClose} onNotOnOsm={onClose} testPrefix="manual-link" />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 12, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 8 },
  map: { height: 260, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  muted: { fontSize: 13 },
  list: { gap: 4 },
  row: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1, minHeight: 40, justifyContent: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  input: { flexGrow: 1, minWidth: 180, minHeight: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, fontSize: 15 },
  picked: { gap: 6, padding: 10, borderRadius: 10, borderWidth: 1.5 },
  radio: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2 },
});
