import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { loadedBaseFeatures } from './map/baseFeatures';
import type { MapRegion } from './map/types';
import { useData } from '../data/DataProvider';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { osmClient } from '../osm/client';
import { annotate, fromLocal, fromNearby, type Candidate } from '../places/add';
import { categoryLabel, formatDistance } from '../places/card';
import { shownCandidateName } from '../places/names';
import { useNameDisplay } from '../places/useNames';
import { bboxAround, candidateOfPhoton, searchAroundByName, type NearbyState } from '../places/localSearch';

interface Props {
  /** The visible area (results "Around here" are near it). */
  region: MapRegion | null;
  onClose: () => void;
  /** A place of mine or my friends': its card, on the map. */
  onPickMine: (placeId: string) => void;
  /** A place around here: its add form (as a tap on the base map). */
  onPickAround: (c: Candidate) => void;
}

/** Wait after the last keystroke before asking the network, ms. */
const DEBOUNCE_MS = 300;
/** No network search under this many letters. */
const MIN_NETWORK = 3;
/** The Overpass name search (raced on two endpoints) gives up after this. */
const OVERPASS_TIMEOUT_MS = 6_000;
/** Overpass is only asked for a small visible area (zoomed in). */
const OVERPASS_MIN_ZOOM = 14;

/**
 * The map screen's search (spec "Search"): one field, two groups of results.
 *
 * - My places: the local search over names, tags and comments (mine and my friends'), instant.
 * - Around here: the names that match near the visible area, first from the base map's tiles
 *   already loaded (instant), then Photon (biased to the visible area: that area first, then more
 *   broadly) and Overpass (a name search in the visible area, raced on two endpoints, short
 *   timeout), merged as they answer. Debounced; a new text cancels the previous requests; no
 *   network under 3 letters.
 */
export function MapSearch({ region, onClose, onPickMine, onPickAround }: Props) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const { repo, version } = useData();
  const nameDisplay = useNameDisplay();
  const { gutter, wide, filterMaxWidth, height } = useLayout();
  const [text, setText] = useState('');
  const [around, setAround] = useState<NearbyState | null>(null);
  const center = region?.center ?? null;

  const known = (placeId: string) => {
    const mine = repo.getMySaveForPlace(placeId);
    const friends = repo.savesForPlace(placeId).filter((s) => s.ownerId !== repo.meId && s.deletedAt === null && s.sharing !== 'private').length;
    return { mine: !!mine && mine.deletedAt === null, friendsCount: friends };
  };

  // My places: instant, offline.
  const mine = useMemo(
    () => (text.trim().length >= 2 ? repo.search(text, { ...(center ? { from: center } : {}), limit: 20 }).map(fromLocal) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version, text, center?.lat, center?.lon],
  );

  // Around here: debounced; each new text aborts the previous search.
  const regionRef = useRef(region);
  regionRef.current = region;
  useEffect(() => {
    const q = text.trim();
    setAround(null);
    if (q.length < 2) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      const r = regionRef.current;
      const from = r?.center ?? { lat: 0, lon: 0 };
      const osm = osmClient();
      const network: ((signal: AbortSignal) => Promise<Candidate[]>)[] = [];
      if (q.length >= MIN_NETWORK && r) {
        const [w, s, e, n] = r.bbox;
        const view = { south: s, west: w, north: n, east: e };
        network.push((signal) =>
          osm.search
            .searchLocalFirst(q, { near: from, localBBox: view, minLocal: 5, zoom: Math.round(r.zoom), limit: 15, lang: tr.locale, signal })
            .then((list) => list.map(candidateOfPhoton).filter((x): x is Candidate => x !== null)),
        );
        if (r.zoom >= OVERPASS_MIN_ZOOM) {
          network.push((signal) =>
            osm.overpass
              .searchNameInBBox(q, view, { center: from, limit: 20, timeoutMs: OVERPASS_TIMEOUT_MS, signal })
              .then((list) => list.map(fromNearby).filter((x): x is Candidate => x !== null)),
          );
        }
      }
      void searchAroundByName(q, from, r?.bbox ?? bboxOf(from), { tiles: () => loadedBaseFeatures(), network }, setAround, { signal: ctrl.signal });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const aroundList = useMemo(() => {
    if (!around) return [];
    const mineIds = new Set(mine.map((x) => x.placeId));
    return annotate(around.list, known).filter((x) => !x.placeId || !mineIds.has(x.placeId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [around, mine, version]);

  const q = text.trim();
  const pending = !!around && around.pending > 0;
  const searchingAround = q.length >= 2 && (!around || pending);
  const allFailed = !!around && !pending && around.failed > 0 && aroundList.length === 0;

  const row = (cand: Candidate, group: 'mine' | 'around') => {
    const dist = formatDistance(cand.distance, tr);
    // In the Latin alphabet, the original first in the line under it (places/names.ts).
    const shown = shownCandidateName(cand, nameDisplay, (id) => repo.getPlace(id));
    const meta = [
      shown.original,
      cand.category ? categoryLabel(cand.category, tr) : null,
      group === 'mine' && !cand.alreadyMine ? t('search.friends') : null,
      cand.address,
    ].filter(Boolean);
    return (
      <Pressable
        key={`${group}:${cand.key}`}
        onPress={() => (group === 'mine' || (cand.alreadyMine && cand.placeId) ? onPickMine(cand.placeId!) : onPickAround(cand))}
        style={({ pressed }) => [styles.row, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
        accessibilityRole="button"
        testID={`search-${group}-${cand.name}`}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, { color: c.text }]} numberOfLines={1} maxFontSizeMultiplier={2}>
            {shown.name}
          </Text>
          {meta.length > 0 && (
            <Text style={[styles.meta, { color: c.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={2}>
              {meta.join(' · ')}
            </Text>
          )}
        </View>
        {cand.alreadyMine && group === 'around' && (
          <Text style={[styles.meta, { color: c.open }]} maxFontSizeMultiplier={2}>
            ✓
          </Text>
        )}
        {dist && (
          <Text style={[styles.dist, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {dist}
          </Text>
        )}
      </Pressable>
    );
  };

  return (
    <View
      style={[
        styles.panel,
        { backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow, marginHorizontal: gutter, maxWidth: wide ? filterMaxWidth : undefined },
        wide ? { alignSelf: 'flex-start', width: filterMaxWidth } : null,
      ]}
      testID="map-search"
    >
      <View style={styles.header}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={t('search.placeholder')}
          placeholderTextColor={c.textMuted}
          style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surfaceAlt }]}
          accessibilityLabel={t('search.placeholder')}
          autoFocus
          autoCorrect={false}
          returnKeyType="search"
          testID="map-search-input"
        />
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('search.close')}
          hitSlop={8}
          style={[styles.close, { backgroundColor: c.surfaceAlt }]}
          testID="map-search-close"
        >
          <Text style={{ color: c.textMuted, fontSize: 16 }} maxFontSizeMultiplier={1.5}>
            ✕
          </Text>
        </Pressable>
      </View>
      {q.length >= 2 && (
        <ScrollView style={{ maxHeight: Math.max(220, Math.round(height * 0.55)) }} contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 8, gap: 6 }} keyboardShouldPersistTaps="handled">
          <Text style={[styles.group, { color: c.textMuted }]} maxFontSizeMultiplier={1.8} testID="search-group-mine">
            {t('search.mine')}
          </Text>
          {mine.length ? mine.map((x) => row(x, 'mine')) : <Hint text={t('search.none')} />}
          <Text style={[styles.group, { color: c.textMuted }]} maxFontSizeMultiplier={1.8} testID="search-group-around">
            {t('search.around')}
          </Text>
          {aroundList.map((x) => row(x, 'around'))}
          {searchingAround ? (
            <View style={styles.more} testID="search-more" accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={c.accent} />
              <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                {t('add.searchingMore')}
              </Text>
            </View>
          ) : allFailed ? (
            <Hint text={t('search.offline')} />
          ) : aroundList.length === 0 ? (
            <Hint text={q.length < MIN_NETWORK ? t('search.minLength') : t('search.none')} />
          ) : null}
          {q.length >= MIN_NETWORK && (
            <Text style={[styles.attrib, { color: c.textMuted }]} maxFontSizeMultiplier={1.6}>
              {t('add.photonAttribution')}
            </Text>
          )}
        </ScrollView>
      )}
    </View>
  );
}

function Hint({ text }: { text: string }) {
  const c = useUiColors();
  return (
    <Text style={{ color: c.textMuted, fontSize: 13, paddingVertical: 4 }} maxFontSizeMultiplier={2}>
      {text}
    </Text>
  );
}

/** About 1 km around a point, when the visible area is not known yet. */
function bboxOf(at: { lat: number; lon: number }): [number, number, number, number] {
  const b = bboxAround(at, 1000);
  return [b.west, b.south, b.east, b.north];
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingBottom: 6 },
  input: { flex: 1, minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 },
  close: { minWidth: 44, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  group: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  name: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 13, marginTop: 2 },
  dist: { fontSize: 13, fontWeight: '600' },
  more: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  attrib: { fontSize: 11, marginTop: 6 },
});
