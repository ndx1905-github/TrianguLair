import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Camera, GeoJSONSource, Images, Layer, Map as MLMap, Marker, OfflineManager, type CameraRef, type LayerProps, type MapRef } from '@maplibre/maplibre-react-native';
import { SvgXml } from 'react-native-svg';

import { CAPTION_FONT, CAPTION_HEIGHT, CHIP_OUTLINE, CHIP_TEXT_COLOR, LABEL_TEXT_COLOR, captionWidth, chipBox } from '../../pins/chip';
import { PIN_VIEWBOX, pinLayout, pinScale, pinSvg } from '../../pins/pinSvg';
import { dotsKey as dotsKeyOf } from '../../pins/dots';
import { BADGE_VIEWBOX, badgeSvg } from '../../zones/badgeSvg';
import { OUTLINE_LAYERS, SHAPES_SOURCE, shapeBeforeId, shapeLayers, shapesToGeoJSON } from '../../zones/shapes';
import { EDGE_TAP_RADIUS, resolveTap } from './tapPriority';
import { BaseMapFallback, specKey, type BaseMapStyle, type StyleObject } from './baseMap';
import { DEFAULT_LABELS, absolutizeStyle, localizeStyle, type LabelOptions } from './latinLabels';
import {
  AMENITIES_SOURCE,
  OVERLAY_BEFORE,
  POI_DOT,
  POI_LABEL,
  POI_MIN_ZOOM,
  POI_TAP_LAYERS,
  analyzeStyle,
  needsOverpassAmenities,
  overlayBeforeId,
  overlayLayers,
  overlayPlan,
  poiShownAt,
  type StyleInfo,
} from './mapOverlays';
import { AmenitiesLoader, type AmenityFeatures } from './amenitiesOverpass';
import { PoiDuplicates } from './poiDuplicates';
import { registerBaseFeatures } from './baseFeatures';
import { nearestBasePoi, type BasePoi } from '../../places/basePoi';
import { haversineM } from '@triangulair/data';
import { osmClient } from '../../osm/client';
import { clusterBubbleSize, clusterColors } from './cluster';
import { orderedMarkers } from './markerOrder';
import type { MapCluster, MapPin, MapViewProps } from './types';

/**
 * Native map: MapLibre React Native (requires a development build).
 *
 * Pins and cluster bubbles are `Marker` views (pins: an SVG through
 * react-native-svg), pixel-identical to web. Clustering is computed in JS on
 * the viewport's pins, so only a few dozen markers exist at a time. For large
 * datasets, move to a GeoJSONSource + SymbolLayer with pre-rendered images.
 *
 * Base map fallback (baseMap.ts): MapLibre Native serves the areas viewed from its ambient cache;
 * when the style cannot be loaded (`onDidFailLoadingMap`), the next configured address is used,
 * then a built-in blank style. MapLibre React Native 11 reports no per-tile error, so a tile host
 * that fails while its style loads is only covered by the cache.
 *
 * The ambient cache (the areas viewed, kept across launches, least recently used dropped first) is
 * on by default in MapLibre Native; its cap is raised to AMBIENT_CACHE_BYTES once per launch.
 *
 * Names (latinLabels.ts): a style given by address is read here (once per address) and handed to
 * MapLibre Native as JSON with its names in the app's language, else the Latin alphabet.
 *
 * Overlays (mapOverlays.ts): the loaded style is read once per address (a fetch of its JSON, as
 * MapLibre React Native does not expose the style), then the shops and places, toilets, drinking
 * water and transit layers are drawn under the zones, with their glyph images (assets/map-glyphs,
 * written by scripts/map-glyphs.mjs); toilets and water from Overpass when the style's tiles have
 * none. A tap on a place of the base map (ours, or the style's own) reports it (onBasePoiPress).
 *
 * Markers stack by markerOrder.ts (their zIndex, and drawn bottom first): the selected place, then
 * the bubbles, then the pins (greyed ones, outside a list in its preview, last).
 */
/** MapLibre Native's ambient cache cap (its default is 50 MB). */
const AMBIENT_CACHE_BYTES = 100 * 1024 * 1024;
let ambientCacheSet = false;
function setAmbientCache(): void {
  if (ambientCacheSet) return;
  ambientCacheSet = true;
  OfflineManager.setMaximumAmbientCacheSize(AMBIENT_CACHE_BYTES).catch(() => {});
}

/** A style's JSON is given up on after this (the map then loads the address itself). */
const STYLE_FETCH_TIMEOUT_MS = 5_000;
const styleJsons = new globalThis.Map<string, Promise<StyleObject | null>>();
/** A style's JSON (read once per address for the session; null when it cannot be read now). */
function styleJsonOf(url: string): Promise<StyleObject | null> {
  let p = styleJsons.get(url);
  if (!p) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), STYLE_FETCH_TIMEOUT_MS);
    p = fetch(url, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: unknown) => {
        const s = json as StyleObject | null;
        if (!s || s.version !== 8 || !Array.isArray(s.layers)) throw new Error('not a style');
        return s;
      })
      .catch(() => {
        styleJsons.delete(url);
        return null;
      })
      .finally(() => clearTimeout(timer));
    styleJsons.set(url, p);
  }
  return p;
}

/** What a style offers to draw on. */
function styleInfoOf(style: BaseMapStyle): Promise<StyleInfo> {
  if (typeof style !== 'string') return Promise.resolve(analyzeStyle(style));
  return styleJsonOf(style).then((json) => analyzeStyle(json));
}

/**
 * The style handed to MapLibre Native: with the names in the app's language, else the Latin
 * alphabet (latinLabels.ts). A style given by address is read here and handed over as JSON (its
 * relative addresses made absolute); when it cannot be read (offline), its address, so that
 * MapLibre Native serves it from its cache with the style's own labels. Setting off: as given.
 */
function labelledStyle(style: BaseMapStyle, labels: LabelOptions): Promise<BaseMapStyle> {
  if (typeof style !== 'string') return Promise.resolve(localizeStyle(style, labels));
  if (!labels.latin) return Promise.resolve(style);
  return styleJsonOf(style).then((json) => (json ? localizeStyle(absolutizeStyle(json, style), labels) : style));
}

/** The overlays' glyph images (poiGlyphs.ts), at pixel ratio 2. */
const GLYPH_IMAGES = {
  'tl-glyph-food': require('../../../assets/map-glyphs/tl-glyph-food.png'),
  'tl-glyph-cafe': require('../../../assets/map-glyphs/tl-glyph-cafe.png'),
  'tl-glyph-bar': require('../../../assets/map-glyphs/tl-glyph-bar.png'),
  'tl-glyph-shop': require('../../../assets/map-glyphs/tl-glyph-shop.png'),
  'tl-glyph-culture': require('../../../assets/map-glyphs/tl-glyph-culture.png'),
  'tl-glyph-health': require('../../../assets/map-glyphs/tl-glyph-health.png'),
  'tl-glyph-nature': require('../../../assets/map-glyphs/tl-glyph-nature.png'),
  'tl-glyph-rail': require('../../../assets/map-glyphs/tl-glyph-rail.png'),
  'tl-glyph-drop': require('../../../assets/map-glyphs/tl-glyph-drop.png'),
} as const;

/** Pixels around a tap within which a place of the base map is taken. */
const POI_TAP_RADIUS = 12;

type QueryFeature = { id?: unknown; properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: unknown } | null };

/** Our layers faded out by rank below their zoom (not tappable then). */
const RANKED = new Set<string>([POI_DOT, POI_LABEL]);

/** Ignore a map press right after a pin press (both can fire on some platforms). */
const PIN_PRESS_GUARD_MS = 350;

function PinMarker({ pin, selected, z, dark, onPress }: { pin: MapPin; selected: boolean; z: number; dark: boolean; onPress: (id: string) => void }) {
  const scale = pinScale(pin, selected);
  const dotsKey = dotsKeyOf(pin.dots);
  const { xml, width, height, offset } = useMemo(() => {
    const spec = { colors: pin.colors, iconPath: pin.iconPath, faded: pin.faded, greyed: pin.greyed, maybeClosed: !!pin.maybeClosed, tempClosed: !!pin.tempClosed, warning: !!pin.warning, notTested: !!pin.notTested, favorite: !!pin.favorite, pending: !!pin.pending, dark, dots: pin.dots ?? null };
    if (pin.badge) {
      const size = { width: BADGE_VIEWBOX.width * scale, height: BADGE_VIEWBOX.height * scale };
      return { xml: badgeSvg(spec, size), ...size, offset: [0, 0] as [number, number] };
    }
    // The canvas grows when friends' dots stick out; `offset` puts the tip (not the view's bottom
    // centre) on the coordinate.
    const layout = pinLayout(spec, scale);
    return { xml: pinSvg(spec, { width: PIN_VIEWBOX.width * scale, height: PIN_VIEWBOX.height * scale }), width: layout.width, height: layout.height, offset: layout.offset };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin.colors, pin.iconPath, pin.faded, pin.greyed, pin.maybeClosed, pin.tempClosed, pin.warning, pin.notTested, pin.favorite, pin.pending, dark, pin.badge, dotsKey, scale]);
  if (pin.chip) return <ChipMarker pin={pin} chip={pin.chip} selected={selected} z={z} onPress={onPress} />;
  // A caption over the head: the view grows upwards (and is wide enough for it), the tip stays on
  // the point.
  const capW = pin.caption ? Math.max(width, captionWidth(pin.caption)) : width;
  const capH = pin.caption ? CAPTION_HEIGHT + 2 : 0;
  // Pins: anchor "bottom" + offset. Zone badges: centred.
  return (
    <Marker
      id={pin.id}
      lngLat={[pin.lon, pin.lat]}
      anchor={pin.badge ? 'center' : 'bottom'}
      offset={offset}
      style={{ zIndex: z }}
      onPress={() => onPress(pin.id)}
    >
      <View style={{ width: capW, height: height + capH, alignItems: 'center' }} accessible accessibilityRole="button" accessibilityLabel={pin.label}>
        {pin.caption ? (
          <View style={[styles.caption, { backgroundColor: pin.colors[0] ?? '#475569' }]}>
            <Text style={styles.captionText} maxFontSizeMultiplier={1} numberOfLines={1}>
              {pin.caption}
            </Text>
          </View>
        ) : null}
        <SvgXml xml={xml} width={width} height={height} />
      </View>
    </Marker>
  );
}

/** A round marker with a number, or a small label that cannot be tapped (pins/chip.ts). */
function ChipMarker({ pin, chip, selected, z, onPress }: { pin: MapPin; chip: NonNullable<MapPin['chip']>; selected: boolean; z: number; onPress: (id: string) => void }) {
  const b = chipBox(chip, selected);
  const fill = pin.colors[0] ?? '#475569';
  if (chip.label) {
    return (
      <Marker id={pin.id} lngLat={[pin.lon, pin.lat]} anchor="center" style={{ zIndex: z }}>
        <View style={[styles.label, { height: b.height, borderRadius: b.height / 2 }]} accessible accessibilityLabel={pin.label}>
          <Text style={{ color: LABEL_TEXT_COLOR, fontSize: b.fontSize, fontWeight: '600' }} maxFontSizeMultiplier={1} numberOfLines={1}>
            {chip.text}
          </Text>
        </View>
      </Marker>
    );
  }
  const outer = b.width + 2 * b.ring;
  return (
    <Marker id={pin.id} lngLat={[pin.lon, pin.lat]} anchor="center" style={{ zIndex: z }} onPress={() => onPress(pin.id)}>
      <View
        style={{ width: outer, height: outer, borderRadius: outer / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: b.ring ? fill : 'transparent' }}
        accessible
        accessibilityRole="button"
        accessibilityLabel={pin.label}
        aria-selected={selected}
      >
        <View style={[styles.chip, { width: b.width, height: b.height, borderRadius: b.width / 2, backgroundColor: fill, borderColor: '#FFFFFF', opacity: pin.faded ? 0.85 : 1 }]}>
          <Text style={{ color: CHIP_TEXT_COLOR, fontSize: b.fontSize, fontWeight: '800' }} maxFontSizeMultiplier={1}>
            {chip.text}
          </Text>
        </View>
      </View>
    </Marker>
  );
}

function ClusterMarker({ cluster, z, onPress }: { cluster: MapCluster; z: number; onPress: (id: string) => void }) {
  const size = clusterBubbleSize(cluster.count);
  const { fill, text } = clusterColors(cluster.color);
  return (
    <Marker id={cluster.id} lngLat={[cluster.lon, cluster.lat]} anchor="center" style={{ zIndex: z }} onPress={() => onPress(cluster.id)}>
      <View
        style={[styles.cluster, { width: size, height: size, borderRadius: size / 2, backgroundColor: fill }]}
        accessible
        accessibilityRole="button"
        accessibilityLabel={cluster.label}
      >
        <Text style={[styles.clusterText, { color: text }]} maxFontSizeMultiplier={1}>
          {cluster.count}
        </Text>
      </View>
    </Marker>
  );
}

export default function Map({
  baseMap,
  center,
  zoom,
  camera,
  pins,
  clusters = [],
  selectedPinId,
  onPinPress,
  onClusterPress,
  onLongPress,
  onMapPress,
  onBasePoiPress,
  unnamedPois,
  onRegionChange,
  onUserMoveStart,
  shapes = [],
  onShapePress,
  style,
}: MapViewProps) {
  const lastPinPress = useRef(0);
  const cameraRef = useRef<CameraRef>(null);
  const mapRef = useRef<MapRef>(null);

  // Base map addresses to try; a new list when the theme changes.
  const baseKey = specKey(baseMap);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fallback = useMemo(() => new BaseMapFallback(baseMap), [baseKey]);
  const [styleIndex, setStyleIndex] = useState(fallback.index);
  useEffect(setAmbientCache, []);
  // The style with its names (labelledStyle). While a new one is read, the previous one stays;
  // nothing is drawn before the first.
  const labels = baseMap.labels ?? DEFAULT_LABELS;
  const wantKey = `${fallback.key}#${fallback.index}#${labels.lang}#${labels.latin}`;
  const [labelled, setLabelled] = useState<{ key: string; style: BaseMapStyle } | null>(null);
  useEffect(() => {
    let live = true;
    void labelledStyle(fallback.current(), labels).then((style) => live && setLabelled({ key: wantKey, style }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantKey]);
  const styleReady = labelled?.key === wantKey;
  const mapStyle = labelled?.style as ComponentProps<typeof MLMap>['mapStyle'] | undefined;

  // Overlays: the loaded style's info, then the layers for the current settings.
  const [loaded, setLoaded] = useState<{ key: string; index: number } | null>(null);
  const [info, setInfo] = useState<StyleInfo | null>(null);
  useEffect(() => {
    setInfo(null);
    if (!loaded || loaded.key !== fallback.key || loaded.index !== fallback.index) return;
    let live = true;
    void styleInfoOf(fallback.current()).then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, [loaded, fallback, styleIndex]);
  const overlays = baseMap.overlays ?? { pois: false, toilets: false, water: false, transit: false };
  const plan = useMemo(
    () => (info ? overlayPlan(info, overlays) : null),
    [info, overlays.pois, overlays.toilets, overlays.water, overlays.transit], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Places of the base map that are pins too (poiDuplicates.ts): left out of our places layers.
  const dupRef = useRef(new PoiDuplicates());
  const [hidden, setHidden] = useState<number[]>([]);
  const overlayList = useMemo(
    () => (info && plan ? overlayLayers(info, plan, baseMap.dark, hidden, labels) : []),
    [info, plan, baseMap.dark, hidden, labels.lang, labels.latin], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const hasPoiDots = overlayList.some((l) => l.id === POI_DOT);
  const refreshDuplicates = useCallback(() => {
    const dup = dupRef.current;
    dup.setPins(pins.filter((p) => !p.badge));
    const done = () => {
      const ids = dup.hidden();
      setHidden((prev) => (prev.join() === ids.join() ? prev : ids));
    };
    const map = mapRef.current;
    if (!map || !hasPoiDots || (lastRegion.current?.zoom ?? 0) < POI_MIN_ZOOM) return done();
    map
      .queryRenderedFeatures({ layers: [POI_DOT] })
      .then((features) => dup.look(features as QueryFeature[]))
      .catch(() => {})
      .finally(done);
  }, [pins, hasPoiDots]);
  useEffect(refreshDuplicates, [refreshDuplicates]);
  const [amenities, setAmenities] = useState<AmenityFeatures | null>(null);
  const amenitiesRef = useRef<AmenitiesLoader | null>(null);
  const lastRegion = useRef<{ bbox: [number, number, number, number]; zoom: number } | null>(null);
  const overpassAmenities = needsOverpassAmenities(plan);
  useEffect(() => {
    if (!overpassAmenities) return;
    const loader = new AmenitiesLoader({ query: (ql, signal) => osmClient().overpass.query(ql, { signal }), onData: setAmenities });
    amenitiesRef.current = loader;
    if (lastRegion.current) loader.update(lastRegion.current);
    return () => {
      loader.dispose();
      amenitiesRef.current = null;
    };
  }, [overpassAmenities]);

  /** The place of the base map nearest to a tap (ours or the style's own), within POI_TAP_RADIUS, or null. */
  const findPoi = async (lat: number, lon: number, x: number, y: number): Promise<BasePoi | null> => {
    const ours = POI_TAP_LAYERS.filter((id) => overlayList.some((l) => l.id === id));
    const ranked = ours.filter((id) => RANKED.has(id));
    const others = [...ours.filter((id) => !RANKED.has(id)), ...(info?.poiLayerIds ?? [])];
    const map = mapRef.current;
    if (!onBasePoiPress || !map || ranked.length + others.length === 0) return null;
    const r = POI_TAP_RADIUS;
    const box: [[number, number], [number, number]] = [
      [x - r, y - r],
      [x + r, y + r],
    ];
    const zoom = lastRegion.current?.zoom ?? null;
    const query = async (layers: string[]) => (layers.length ? ((await map.queryRenderedFeatures(box, { layers })) as QueryFeature[]) : []);
    // Every places layer at once (ours, the style's own), named or not when asked: the nearest wins.
    const [a, b] = await Promise.all([query(ranked), query(others)]);
    const shownA = a.filter((f) => zoom === null || poiShownAt(f.properties?.rank, zoom) || f.properties?.class === 'railway');
    return nearestBasePoi([...shownA, ...b], (p) => haversineM({ lat, lon }, p), { unnamed: !!unnamedPois }) ?? null;
  };

  /** Whether a tap is on the outline of this zone (within EDGE_TAP_RADIUS). */
  const onEdgeOf = async (x: number, y: number, id: string): Promise<boolean> => {
    const map = mapRef.current;
    if (!map) return false;
    const r = EDGE_TAP_RADIUS;
    const box: [[number, number], [number, number]] = [
      [x - r, y - r],
      [x + r, y + r],
    ];
    const features = (await map.queryRenderedFeatures(box, { layers: OUTLINE_LAYERS })) as QueryFeature[];
    return features.some((f) => String(f.properties?.id) === id);
  };

  /**
   * A tap on the map or on one of my zones (`shape`): a place of the base map before the zone, unless
   * the tap is on the zone's outline (tapPriority.ts); my pins took their own taps before.
   */
  const handleTap = (lat: number, lon: number, x: number, y: number, shape: string | null = null) => {
    void (async () => {
      const onShapeEdge = shape !== null && (await onEdgeOf(x, y, shape).catch(() => false));
      const poi = onShapeEdge ? null : await findPoi(lat, lon, x, y).catch(() => null);
      const target = resolveTap({ shape, onShapeEdge, poi });
      if (target.kind === 'shape') onShapePress?.(target.id);
      else if (target.kind === 'poi') onBasePoiPress?.(target.poi);
      else onMapPress?.({ lat, lon });
    })();
  };
  const handleMapPress = (lat: number, lon: number, x: number, y: number) => handleTap(lat, lon, x, y);

  // Local search (baseFeatures.ts): the places of the base map drawn now (MapLibre React Native
  // exposes no query on the style's own sources, so the places layers drawn, ours or the style's).
  const poiLayersRef = useRef<string[]>([]);
  poiLayersRef.current = [...POI_TAP_LAYERS.filter((id) => overlayList.some((l) => l.id === id)), ...(info?.poiLayerIds ?? [])];
  useEffect(
    () =>
      registerBaseFeatures(async () => {
        const layers = poiLayersRef.current;
        const map = mapRef.current;
        return map && layers.length ? ((await map.queryRenderedFeatures({ layers })) as QueryFeature[]) : [];
      }),
    [],
  );

  const handlePinPress = useCallback(
    (id: string) => {
      lastPinPress.current = Date.now();
      onPinPress?.(id);
    },
    [onPinPress],
  );
  const handleClusterPress = useCallback(
    (id: string) => {
      lastPinPress.current = Date.now();
      onClusterPress?.(id);
    },
    [onClusterPress],
  );

  const shapeData = useMemo(() => shapesToGeoJSON(shapes), [shapes]);
  // Bottom first, and each with its zIndex (markerOrder.ts): pins, then bubbles, then the selected place.
  const markers = useMemo(() => orderedMarkers(pins, clusters, selectedPinId), [pins, clusters, selectedPinId]);

  const camKey = useRef<number | null>(null);
  useEffect(() => {
    if (!camera || camKey.current === camera.key) return;
    camKey.current = camera.key;
    cameraRef.current?.easeTo({ center: [camera.center.lon, camera.center.lat], zoom: camera.zoom, duration: 450 });
  }, [camera]);

  if (!mapStyle) return <View style={[styles.fill, style]} />;
  return (
    <View style={[styles.fill, style]}>
      <MLMap
        ref={mapRef}
        style={styles.fill}
        mapStyle={mapStyle}
        onDidFinishLoadingStyle={() => {
          if (!styleReady) return;
          fallback.styleLoad();
          setLoaded({ key: fallback.key, index: fallback.index });
        }}
        onDidFailLoadingMap={() => {
          if (!styleReady) return;
          if (fallback.styleError()) setStyleIndex(fallback.index);
        }}
        // Attribution is drawn by our own always-visible overlay (MapAttribution).
        attribution={false}
        logo={false}
        compass
        // Double-tap zoom and one-finger "quick zoom" (double-tap, hold, slide), as in Apple Maps:
        // MapLibre Native's defaults, set here so they stay on. A single tap never adds a place
        // (index.tsx): adding is a long press, so the first tap of these gestures does nothing.
        // The quick zoom's direction is MapLibre Native's own, and neither MapLibre React Native 11
        // nor MapLibre Native exposes a setting for it (the web map's is set: oneFingerZoom.ts).
        touchZoom
        doubleTapZoom
        doubleTapHoldZoom
        onPress={(e) => {
          if (Date.now() - lastPinPress.current < PIN_PRESS_GUARD_MS) return;
          const [lon, lat] = e.nativeEvent.lngLat;
          const [x, y] = e.nativeEvent.point;
          handleMapPress(lat, lon, x, y);
        }}
        onLongPress={(e) => {
          const [lon, lat] = e.nativeEvent.lngLat;
          onLongPress?.({ lat, lon });
        }}
        onRegionWillChange={(e) => {
          if (e.nativeEvent.userInteraction) onUserMoveStart?.();
        }}
        onRegionDidChange={(e) => {
          const { bounds, center: c, zoom: z } = e.nativeEvent;
          lastRegion.current = { bbox: [bounds[0], bounds[1], bounds[2], bounds[3]], zoom: z };
          amenitiesRef.current?.update(lastRegion.current);
          refreshDuplicates();
          onRegionChange?.({ bbox: [bounds[0], bounds[1], bounds[2], bounds[3]], center: { lon: c[0], lat: c[1] }, zoom: z });
        }}
      >
        <Camera ref={cameraRef} initialViewState={{ center: [center.lon, center.lat], zoom }} />
        <GeoJSONSource
          id={SHAPES_SOURCE}
          data={shapeData}
          onPress={(e) => {
            const hit = e.nativeEvent.features.find((f) => f.properties?.press === 1);
            if (!hit || !onShapePress) return;
            // Handled here: do not also report a map press.
            e.stopPropagation();
            lastPinPress.current = Date.now();
            const [lon, lat] = e.nativeEvent.lngLat;
            const [x, y] = e.nativeEvent.point;
            // A place of the base map inside the zone takes the tap first (tapPriority.ts).
            handleTap(lat, lon, x, y, String(hit.properties!.id));
          }}
        >
          {shapeLayers(baseMap.dark).map((layer) => {
            // The fill under the base map's names and places (a new layer when that changes).
            const before = shapeBeforeId(layer.id, info?.firstSymbolId);
            return <Layer key={`${layer.id}#${before ?? ''}`} {...(layer as LayerProps)} beforeId={before} />;
          })}
        </GeoJSONSource>
        <Images images={GLYPH_IMAGES} />
        {overpassAmenities && <GeoJSONSource id={AMENITIES_SOURCE} data={amenities ?? { type: 'FeatureCollection', features: [] }} />}
        {overlayList.map((layer) => (
          <Layer key={`${wantKey}#${layer.id}`} {...(layer as unknown as LayerProps)} beforeId={info ? overlayBeforeId(info, layer.id) : OVERLAY_BEFORE} />
        ))}
        {markers.map((m) =>
          m.kind === 'cluster' ? (
            <ClusterMarker key={`c:${m.cluster.id}`} cluster={m.cluster} z={m.z} onPress={handleClusterPress} />
          ) : (
            <PinMarker key={`p:${m.pin.id}`} pin={m.pin} selected={m.selected} z={m.z} dark={baseMap.dark} onPress={handlePinPress} />
          ),
        )}
      </MLMap>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  cluster: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
  },
  clusterText: { fontWeight: '700', fontSize: 14 },
  caption: { height: CAPTION_HEIGHT, borderRadius: CAPTION_HEIGHT / 2, paddingHorizontal: 7, justifyContent: 'center', marginBottom: 2, borderWidth: 1.5, borderColor: '#FFFFFF' },
  captionText: { color: '#FFFFFF', fontSize: CAPTION_FONT, fontWeight: '700' },
  chip: { alignItems: 'center', justifyContent: 'center', borderWidth: 2, shadowColor: CHIP_OUTLINE, shadowOpacity: 1, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 3 },
  label: { paddingHorizontal: 6, justifyContent: 'center', backgroundColor: '#FFFFFF', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(15,23,42,0.35)' },
});
