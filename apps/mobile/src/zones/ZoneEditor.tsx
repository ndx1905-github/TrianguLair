/**
 * New zone (T-110): a polygon drawn by points (spec "Zones"): tap the
 * vertices, tap the first to close, then tap a vertex and tap where it goes,
 * or tap an edge to add one.
 *
 * Then the zone gets the same fields as a place and is saved as GeoJSON
 * through the data package. With `purpose = 'list'`, the shape (an area) is
 * handed back to the list editor instead.
 *
 * Zones made earlier from an OSM neighbourhood, street segments or finger painting are kept,
 * shown and edited as before; only these ways of creating one are gone.
 */
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { newLocalPlaceId, type FilterZone, type PlaceGeometry } from '@triangulair/data';

import Map from '../components/map/Map';
import { useBaseMap } from '../components/map/baseMapChoice';
import type { LatLon, MapRegion } from '../components/map/types';
import { MapAttribution } from '../components/MapAttribution';
import type { SaveFields } from '../components/SaveEditor';
import { Banner, Button } from '../components/ui';
import { INITIAL_CENTER, INITIAL_ZOOM, OSM_FIXTURES } from '../config';
import { useData } from '../data/DataProvider';
import { useLayout } from '../hooks/useLayout';
import { useIsDark, useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useAppState } from '../state/AppState';
import { EMPTY_POINTS, pointsProblem, pointsToPolygon, tapPoints, undoPoint, type PointsDraft } from './drawing';
import { metresPerPixel, type Viewport } from './geo';
import { setPendingListZone } from './pendingZone';
import type { MapShape } from './shapes';
import { ZoneForm } from './ZoneForm';

/** Touch tolerance, px (converted to metres at the current zoom). */
const HIT_PX = 22;

interface Result {
  geometry: PlaceGeometry;
  name: string;
  summary: string;
}

export function ZoneEditor({ purpose = 'save' }: { purpose?: 'save' | 'list' }) {
  const c = useUiColors();
  const dark = useIsDark();
  const baseMap = useBaseMap(dark);
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { wide, gutter, sheetWidth, height } = useLayout();
  const { repo, mutate } = useData();
  const { region: lastRegion, focusPlace } = useAppState();

  const [initial] = useState(() =>
    lastRegion ? { center: lastRegion.center, zoom: Math.max(lastRegion.zoom, purpose === 'list' ? 5 : 14) } : { center: INITIAL_CENTER, zoom: INITIAL_ZOOM },
  );
  const [region, setRegion] = useState<MapRegion | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const viewport: Viewport | null = region && size.width > 0 ? { bbox: region.bbox, ...size } : null;
  const mpp = viewport ? metresPerPixel(viewport) : 1;

  const [step, setStep] = useState<'shape' | 'form'>('shape');
  const [points, setPoints] = useState<PointsDraft>(EMPTY_POINTS);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // ---------------------------------------------------------------- taps on the map
  const onMapPress = useCallback(
    (at: LatLon) => {
      if (step !== 'shape') return;
      setPoints((d) => tapPoints(d, at, HIT_PX * mpp));
    },
    [step, mpp],
  );

  // ---------------------------------------------------------------- the result
  const result: Result | null = useMemo(() => {
    const g = pointsToPolygon(points);
    return g ? { geometry: g, name: t('zone.defaultName'), summary: t('zone.summary.points', { count: g.coordinates[0]!.length - 1 }) } : null;
  }, [points, t]);

  // ---------------------------------------------------------------- shapes on the map
  const shapes = useMemo<MapShape[]>(() => {
    const accent = c.accent;
    const out: MapShape[] = [];
    if (points.points.length) {
      const coords = points.points.map((p) => [p.lon, p.lat]);
      if (points.closed) out.push({ id: 'draft', geometry: { type: 'Polygon', coordinates: [[...coords, coords[0]!]] }, color: accent, style: 'draft' });
      else if (coords.length >= 2) out.push({ id: 'draft', geometry: { type: 'LineString', coordinates: coords }, color: accent, style: 'candidate' });
      if (step === 'shape') {
        out.push({ id: 'vertices', geometry: { type: 'MultiPoint', coordinates: coords }, color: accent, style: 'draft' });
        const sel = points.selected !== null ? points.points[points.selected] : !points.closed ? points.points[0] : undefined;
        if (sel) out.push({ id: 'vertex-selected', geometry: { type: 'Point', coordinates: [sel.lon, sel.lat] }, color: points.selected !== null ? '#DC2626' : '#16A34A', style: 'draft', selected: true });
      }
    }
    return out;
  }, [step, points, c.accent]);

  // ---------------------------------------------------------------- next steps
  const useForList = () => {
    if (!result) return;
    const g = result.geometry;
    if (g.type !== 'Polygon' && g.type !== 'MultiPolygon') return;
    const zone: FilterZone = { kind: 'drawn', name: result.name, geometry: g };
    setPendingListZone(zone);
    back();
  };

  const save = (name: string, f: SaveFields) => {
    if (!result) return;
    const place = { id: newLocalPlaceId(), name, category: null, kind: 'zone' as const, edge: 'sharp' as const, geometry: result.geometry };
    const id = mutate((s) =>
      s.putSave({
        place,
        tagIds: f.tagIds,
        mainTagId: f.tagIds[0] ?? null,
        status: f.status,
        priceLevel: f.priceLevel,
        comment: f.comment,
        commentVisibility: f.commentVisibility,
        sharing: f.sharing,
      }),
    );
    const placeId = repo.getSave(id)?.placeId ?? place.id;
    focusPlace(placeId);
    if (router.canDismiss()) router.dismissAll();
    else router.replace('/');
  };

  // ---------------------------------------------------------------- UI
  const problem = pointsProblem(points);

  const tools = (
    <View style={{ gap: 10 }}>
      <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="zone-hint">
        {!points.closed
          ? points.points.length >= 3
            ? t('zone.points.hintClose')
            : t('zone.points.hintAdd')
          : points.selected !== null
            ? t('zone.points.hintMoveTo')
            : t('zone.points.hintEdit')}
      </Text>
      {problem === 'selfIntersecting' && <Banner tone="warning">{t('zone.points.selfIntersecting')}</Banner>}
      {problem === 'tooSmall' && <Banner tone="warning">{t('zone.points.tooSmall')}</Banner>}
      <View style={styles.wrap}>
        <Button
          kind="secondary"
          label={points.closed && points.selected !== null ? t('zone.points.removeVertex') : t('zone.undo')}
          onPress={() => setPoints(undoPoint)}
          disabled={points.points.length === 0}
          testID="zone-points-undo"
        />
        <Button kind="secondary" label={t('zone.clear')} onPress={() => setPoints(EMPTY_POINTS)} disabled={points.points.length === 0} />
      </View>

      {result && (
        <Text style={{ color: c.text, fontWeight: '600' }} maxFontSizeMultiplier={2} testID="zone-result">
          {result.summary}
        </Text>
      )}
      <Button
        label={purpose === 'list' ? t('zone.useForList') : t('zone.next')}
        onPress={() => (purpose === 'list' ? useForList() : setStep('form'))}
        disabled={!result}
        testID="zone-next"
      />
    </View>
  );

  const panelStyle = wide
    ? { top: insets.top + 64, right: insets.right + gutter, width: sheetWidth, maxHeight: height - insets.top - insets.bottom - 96, borderRadius: 20 }
    : { left: 0, right: 0, bottom: 0, maxHeight: Math.round(height * (step === 'form' ? 0.75 : 0.46)), borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: insets.bottom + 12 };

  return (
    <View style={[styles.root, { backgroundColor: c.background }]} onLayout={(e: LayoutChangeEvent) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
      <Map
        baseMap={baseMap}
        center={initial.center}
        zoom={initial.zoom}
        pins={[]}
        shapes={shapes}
        onMapPress={onMapPress}
        onRegionChange={setRegion}
      />

      <View style={[styles.topBar, { paddingTop: insets.top + 8, paddingHorizontal: insets.left + gutter }]} pointerEvents="box-none">
        <Pressable onPress={back} style={[styles.chip, { backgroundColor: c.surface, borderColor: c.border }]} accessibilityRole="button" accessibilityLabel={t('common.back')} testID="back">
          <Text style={{ color: c.accent, fontWeight: '700', fontSize: 15 }} maxFontSizeMultiplier={2}>
            ‹ {t('common.back')}
          </Text>
        </Pressable>
        <View style={[styles.chip, { backgroundColor: c.surface, borderColor: c.border, flexShrink: 1 }]}>
          <Text style={{ color: c.text, fontWeight: '700', fontSize: 16 }} accessibilityRole="header" maxFontSizeMultiplier={2} numberOfLines={1}>
            {purpose === 'list' ? t('zone.titleList') : t('zone.title')}
          </Text>
        </View>
        {OSM_FIXTURES && (
          <View style={{ flexShrink: 1 }} pointerEvents="none">
            <Banner>{t('osm.fixtureShort')}</Banner>
          </View>
        )}
      </View>

      <View style={[styles.panel, panelStyle, { backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow, paddingHorizontal: gutter + 4 }]} testID="zone-panel">
        <ScrollView contentContainerStyle={{ paddingVertical: 14 }} keyboardShouldPersistTaps="handled">
          {step === 'shape' || !result ? (
            tools
          ) : (
            <ZoneForm initialName={result.name} summary={result.summary} onBack={() => setStep('shape')} onSave={save} />
          )}
        </ScrollView>
      </View>

      <MapAttribution bottom={wide ? insets.bottom + 6 : Math.round(height * 0.46) + 6} right={insets.right + gutter / 2} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  chip: { minHeight: 44, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center' },
  panel: {
    position: 'absolute',
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: -2 },
    elevation: 12,
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hint: { fontSize: 14 },
});
