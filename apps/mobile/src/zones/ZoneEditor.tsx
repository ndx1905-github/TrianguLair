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
 *
 * With `editPlaceId` ("Edit shape" on the card of a zone of mine), the same editor opens on the
 * zone's current shape (editShape.ts): move, add or remove points, undo, move the whole zone,
 * one part at a time for a multi-part zone, a street edited as an open path (or converted to an
 * area); "Save" writes the new geometry to my save like any other field (synced; the place's
 * representative point follows), "Cancel" leaves it as it was.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { newLocalPlaceId, type FilterZone, type PlaceGeometry } from '@triangulair/data';

import Map from '../components/map/Map';
import { useBaseMap } from '../components/map/useBaseMap';
import type { LatLon, MapRegion } from '../components/map/types';
import { MapAttribution } from '../components/MapAttribution';
import type { SaveFields } from '../components/SaveEditor';
import { Banner, Button, Segmented } from '../components/ui';
import { INITIAL_CENTER, INITIAL_ZOOM, OSM_FIXTURES } from '../config';
import { useData } from '../data/DataProvider';
import { useLayout } from '../hooks/useLayout';
import { useIsDark, useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useAppState } from '../state/AppState';
import { EMPTY_LINE, EMPTY_POINTS, lineToArea, minPoints, moveShapeTo, pointsProblem, pointsToLine, pointsToPolygon, removeSelected, tapPoints, undoPoint, type PointsDraft } from './drawing';
import { draftFromGeometry, geometryWithDraft, isEditableGeometry, largestPart, partsOf, sameGeometry, translateGeometry, type EditableGeometry } from './editShape';
import { centroidOf } from './geo';
import { fitCamera } from '../places/camera';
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

/** The zone being edited: its shape so far (other parts), the part in the editor, and the move mode. */
interface EditState {
  base: EditableGeometry;
  part: number;
  points: PointsDraft;
}

export function ZoneEditor({ purpose = 'save', editPlaceId }: { purpose?: 'save' | 'list'; editPlaceId?: string }) {
  const c = useUiColors();
  const dark = useIsDark();
  const baseMap = useBaseMap(dark);
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { wide, gutter, sheetWidth, height, width } = useLayout();
  const { repo, mutate } = useData();
  const { region: lastRegion, focusPlace } = useAppState();

  // ---------------------------------------------------------------- editing an existing zone
  const editing = useMemo(() => {
    if (!editPlaceId) return null;
    const place = repo.getPlace(editPlaceId);
    const save = repo.getMySaveForPlace(editPlaceId);
    // Only my own drawn or imported zones: a friend's zone, or one from OSM, is read-only.
    if (!place || place.kind !== 'zone' || place.osmType || !save || save.deletedAt !== null || !isEditableGeometry(place.geometry)) return { place: null };
    return { place, geometry: place.geometry as EditableGeometry };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editPlaceId]);
  const original = editing?.place ? editing.geometry! : null;
  const [edit, setEdit] = useState<EditState | null>(() => (original ? { base: original, part: largestPart(original), points: draftFromGeometry(original) } : null));
  const history = useRef<EditState[]>([]);
  const [moveMode, setMoveMode] = useState(false);

  const [initial] = useState(() => {
    if (original) {
      // Fit the zone in the part of the map the panel leaves visible (above the panel on a phone,
      // beside it on a wide screen), with a margin to reach the points near the edge.
      const pts = partsOf(original).flat().map(([lon, lat]) => ({ lon: lon!, lat: lat! }));
      const top = insets.top + 110;
      const bottom = wide ? height - 40 : Math.round(height * 0.54) - 40;
      const band = { width: (wide ? width - sheetWidth - gutter * 3 : width) - 80, height: Math.max(bottom - top, 120) };
      const cam = fitCamera(pts, { ...band, maxZoom: 18, fallback: { center: INITIAL_CENTER, zoom: INITIAL_ZOOM } });
      // Shift the centre so the shape sits in the middle of that band (Web Mercator, 512 px tiles).
      const degPerPx = (360 / (512 * 2 ** cam.zoom)) * Math.cos((cam.center.lat * Math.PI) / 180);
      const dx = wide ? (sheetWidth + gutter) / 2 : 0;
      const dy = height / 2 - (top + bottom) / 2;
      return { zoom: cam.zoom, center: { lat: cam.center.lat - dy * degPerPx, lon: cam.center.lon + (dx * 360) / (512 * 2 ** cam.zoom) } };
    }
    return lastRegion ? { center: lastRegion.center, zoom: Math.max(lastRegion.zoom, purpose === 'list' ? 5 : 14) } : { center: INITIAL_CENTER, zoom: INITIAL_ZOOM };
  });
  const [region, setRegion] = useState<MapRegion | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const viewport: Viewport | null = region && size.width > 0 ? { bbox: region.bbox, ...size } : null;
  const mpp = viewport ? metresPerPixel(viewport) : 1;

  const [step, setStep] = useState<'shape' | 'form'>('shape');
  const [newPoints, setNewPoints] = useState<PointsDraft>(EMPTY_POINTS);
  const points = edit ? edit.points : newPoints;
  const setPoints = useCallback(
    (fn: (d: PointsDraft) => PointsDraft) => {
      if (!edit) return setNewPoints(fn);
      // Not in a state updater (run twice in development): the history must grow once per change.
      const next = fn(edit.points);
      if (next === edit.points) return;
      // Every change of the outline can be undone (picking a point alone is not a change).
      if (next.points !== edit.points.points || !!next.line !== !!edit.points.line) history.current.push(edit);
      setEdit({ ...edit, points: next });
    },
    [edit],
  );

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // ---------------------------------------------------------------- taps on the map
  const onMapPress = useCallback(
    (at: LatLon) => {
      if (step !== 'shape') return;
      if (edit && moveMode) {
        // Move: the zone's centre goes to the tap, every part with it.
        const e = edit;
        if (e.points.points.length > 0) {
          history.current.push(e);
          const c = centroidOf(e.points.points);
          const merged = geometryWithDraft(e.base, e.part, e.points);
          const base = translateGeometry(merged ?? e.base, at.lat - c.lat, at.lon - c.lon);
          setEdit({ ...e, base, points: merged ? draftFromGeometry(base, e.part) : moveShapeTo(e.points, at) });
        }
        setMoveMode(false);
        return;
      }
      setPoints((d) => tapPoints(d, at, HIT_PX * mpp));
    },
    [step, mpp, edit, moveMode, setPoints],
  );

  // ---------------------------------------------------------------- the result
  const edited = useMemo(() => (edit ? geometryWithDraft(edit.base, edit.part, edit.points) : null), [edit]);
  const result: Result | null = useMemo(() => {
    if (edit) return null;
    if (points.line) {
      const l = pointsToLine(points);
      return l ? { geometry: l, name: t('zone.defaultName'), summary: t('zone.summary.line', { count: l.coordinates.length }) } : null;
    }
    const g = pointsToPolygon(points);
    return g ? { geometry: g, name: t('zone.defaultName'), summary: t('zone.summary.points', { count: g.coordinates[0]!.length - 1 }) } : null;
  }, [points, t, edit]);

  // ---------------------------------------------------------------- shapes on the map
  const shapes = useMemo<MapShape[]>(() => {
    const accent = c.accent;
    const out: MapShape[] = [];
    if (edit) {
      // The other parts of the zone (and the holes of this one), as they are.
      const rest = partsOf(edit.base)
        .map((part, i) => ({ part, i }))
        .filter(({ i }) => i !== edit.part)
        .map(({ part }) => part.map((p) => [p[0]!, p[1]!]));
      if (edit.base.type === 'Polygon') rest.push(...edit.base.coordinates.slice(1));
      if (edit.base.type === 'MultiPolygon') rest.push(...edit.base.coordinates[edit.part]!.slice(1));
      if (rest.length) out.push({ id: 'others', geometry: { type: 'MultiLineString', coordinates: rest }, color: c.textMuted, style: 'candidate' });
    }
    if (points.points.length) {
      const coords = points.points.map((p) => [p.lon, p.lat]);
      if (points.closed && !points.line) out.push({ id: 'draft', geometry: { type: 'Polygon', coordinates: [[...coords, coords[0]!]] }, color: accent, style: 'draft' });
      else if (coords.length >= 2) out.push({ id: 'draft', geometry: { type: 'LineString', coordinates: coords }, color: accent, style: 'candidate' });
      if (step === 'shape') {
        out.push({ id: 'vertices', geometry: { type: 'MultiPoint', coordinates: coords }, color: accent, style: 'draft' });
        const sel = points.selected !== null ? points.points[points.selected] : !points.closed && !points.line ? points.points[0] : undefined;
        if (sel) out.push({ id: 'vertex-selected', geometry: { type: 'Point', coordinates: [sel.lon, sel.lat] }, color: points.selected !== null ? '#DC2626' : '#16A34A', style: 'draft', selected: true });
      }
    }
    return out;
  }, [step, points, c.accent, c.textMuted, edit]);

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

  const saveShape = () => {
    if (!edit || !edited || !editPlaceId) return;
    if (original && !sameGeometry(edited, original)) mutate((s) => s.updateSave(editPlaceId, { geometry: edited }));
    back();
  };
  const undoEdit = () => {
    const prev = history.current.pop();
    if (prev) setEdit(prev);
  };
  const nextPart = () => {
    if (!edit || !edited) return;
    const n = partsOf(edited).length;
    const part = (edit.part + 1) % n;
    setEdit({ base: edited, part, points: draftFromGeometry(edited, part) });
  };

  // ---------------------------------------------------------------- UI
  const problem = pointsProblem(points);

  if (editPlaceId && !edit) {
    return (
      <View style={[styles.root, { backgroundColor: c.background, padding: 24, paddingTop: insets.top + 24, gap: 12 }]}>
        <Banner tone="warning">{t('zone.edit.readOnly')}</Banner>
        <Button label={t('common.back')} onPress={back} testID="back" />
      </View>
    );
  }

  const parts = edit ? partsOf(edit.base).length : 1;
  const editTools = edit && (
    <View style={{ gap: 10 }} testID="zone-edit-tools">
      <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="zone-hint">
        {moveMode ? t('zone.edit.hintMove') : points.selected !== null ? t('zone.points.hintMoveTo') : points.line ? t('zone.edit.hintLine') : t('zone.points.hintEdit')}
      </Text>
      {problem === 'selfIntersecting' && <Banner tone="warning">{t('zone.points.selfIntersecting')}</Banner>}
      {problem === 'tooSmall' && <Banner tone="warning">{t('zone.points.tooSmall')}</Banner>}
      {parts > 1 && (
        <View style={styles.wrap}>
          <Text style={{ color: c.text, alignSelf: 'center' }} maxFontSizeMultiplier={2} testID="zone-edit-part">
            {t('zone.edit.part', { n: edit.part + 1, count: parts })}
          </Text>
          <Button kind="secondary" label={t('zone.edit.nextPart')} onPress={nextPart} disabled={!edited} testID="zone-edit-next-part" />
        </View>
      )}
      <View style={styles.wrap}>
        <Button kind="secondary" label={t('zone.undo')} onPress={undoEdit} disabled={history.current.length === 0} testID="zone-edit-undo" />
        {points.selected !== null && (
          <Button kind="secondary" label={t('zone.points.removeVertex')} onPress={() => setPoints(removeSelected)} disabled={points.points.length <= minPoints(points)} testID="zone-edit-remove" />
        )}
        <Button kind={moveMode ? 'primary' : 'secondary'} label={t('zone.edit.move')} onPress={() => setMoveMode((m) => !m)} testID="zone-edit-move" />
        {points.line && edit.base.type === 'LineString' && points.points.length >= 3 && (
          <Button kind="secondary" label={t('zone.edit.toArea')} onPress={() => setPoints(lineToArea)} testID="zone-edit-to-area" />
        )}
      </View>
      <View style={styles.wrap}>
        <Button label={t('zone.edit.save')} onPress={saveShape} disabled={!edited} testID="zone-edit-save" />
        <Button kind="secondary" label={t('common.cancel')} onPress={back} testID="zone-edit-cancel" />
      </View>
    </View>
  );

  const tools = (
    <View style={{ gap: 10 }}>
      {purpose !== 'list' && (
        <Segmented
          options={[
            { value: 'area', label: t('zone.shape.area') },
            { value: 'line', label: t('zone.shape.line') },
          ]}
          value={points.line ? 'line' : 'area'}
          onChange={(v) => setPoints(() => (v === 'line' ? EMPTY_LINE : EMPTY_POINTS))}
          testID="zone-shape-kind"
        />
      )}
      <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="zone-hint">
        {points.line && !points.closed
          ? t('zone.points.hintLine')
          : !points.closed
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
        <Button kind="secondary" label={t('zone.clear')} onPress={() => setPoints(() => (points.line ? EMPTY_LINE : EMPTY_POINTS))} disabled={points.points.length === 0} />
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
            {edit ? t('zone.edit.title') : purpose === 'list' ? t('zone.titleList') : t('zone.title')}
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
          {editTools ? (
            editTools
          ) : step === 'shape' || !result ? (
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
