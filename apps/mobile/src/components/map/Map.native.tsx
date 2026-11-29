import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Camera, GeoJSONSource, Layer, Map as MLMap, Marker, OfflineManager, type CameraRef, type LayerProps } from '@maplibre/maplibre-react-native';
import { SvgXml } from 'react-native-svg';

import { PIN_VIEWBOX, pinLayout, pinScale, pinSvg } from '../../pins/pinSvg';
import { BADGE_VIEWBOX, badgeSvg } from '../../zones/badgeSvg';
import { SHAPE_LAYERS, SHAPES_SOURCE, shapesToGeoJSON } from '../../zones/shapes';
import { BaseMapFallback, specKey, type BaseMapStyle } from './baseMap';
import { OVERLAY_BEFORE, TOILETS_SOURCE, analyzeStyle, overlayLayers, overlayPlan, type StyleInfo } from './mapOverlays';
import { ToiletsLoader, type ToiletFeatures } from './toiletsOverpass';
import { osmClient } from '../../osm/client';
import { clusterBubbleSize, clusterColors } from './cluster';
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
 * Overlays (mapOverlays.ts): the loaded style is read once per address (a fetch of its JSON, as
 * MapLibre React Native does not expose the style), then the shops and toilets layers are drawn
 * under the zones; toilets from Overpass when the style's tiles have none.
 */
/** MapLibre Native's ambient cache cap (its default is 50 MB). */
const AMBIENT_CACHE_BYTES = 100 * 1024 * 1024;
let ambientCacheSet = false;
function setAmbientCache(): void {
  if (ambientCacheSet) return;
  ambientCacheSet = true;
  OfflineManager.setMaximumAmbientCacheSize(AMBIENT_CACHE_BYTES).catch(() => {});
}

const styleInfos = new globalThis.Map<string, Promise<StyleInfo>>();
/** What a style offers to draw on (its JSON, read once per address for the session). */
function styleInfoOf(style: BaseMapStyle): Promise<StyleInfo> {
  if (typeof style !== 'string') return Promise.resolve(analyzeStyle(style));
  let p = styleInfos.get(style);
  if (!p) {
    p = fetch(style)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => analyzeStyle(json))
      .catch(() => {
        styleInfos.delete(style);
        return analyzeStyle(null);
      });
    styleInfos.set(style, p);
  }
  return p;
}

/** Ignore a map press right after a pin press (both can fire on some platforms). */
const PIN_PRESS_GUARD_MS = 350;

function PinMarker({ pin, selected, onPress }: { pin: MapPin; selected: boolean; onPress: (id: string) => void }) {
  const scale = pinScale(pin, selected);
  const dotsKey = pin.dots ? `${pin.dots.colors.join(',')}+${pin.dots.more}` : '';
  const { xml, width, height, offset } = useMemo(() => {
    const spec = { colors: pin.colors, iconPath: pin.iconPath, faded: pin.faded, greyed: pin.greyed, maybeClosed: !!pin.maybeClosed, dots: pin.dots ?? null };
    if (pin.badge) {
      const size = { width: BADGE_VIEWBOX.width * scale, height: BADGE_VIEWBOX.height * scale };
      return { xml: badgeSvg(spec, size), ...size, offset: [0, 0] as [number, number] };
    }
    // The canvas grows when friends' dots stick out; `offset` puts the tip (not the view's bottom
    // centre) on the coordinate.
    const layout = pinLayout(spec, scale);
    return { xml: pinSvg(spec, { width: PIN_VIEWBOX.width * scale, height: PIN_VIEWBOX.height * scale }), width: layout.width, height: layout.height, offset: layout.offset };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin.colors, pin.iconPath, pin.faded, pin.greyed, pin.maybeClosed, pin.badge, dotsKey, scale]);
  // Pins: anchor "bottom" + offset. Zone badges: centred.
  return (
    <Marker
      id={pin.id}
      lngLat={[pin.lon, pin.lat]}
      anchor={pin.badge ? 'center' : 'bottom'}
      offset={offset}
      onPress={() => onPress(pin.id)}
    >
      <View style={{ width, height }} accessible accessibilityRole="button" accessibilityLabel={pin.label}>
        <SvgXml xml={xml} width={width} height={height} />
      </View>
    </Marker>
  );
}

function ClusterMarker({ cluster, onPress }: { cluster: MapCluster; onPress: (id: string) => void }) {
  const size = clusterBubbleSize(cluster.count);
  const { fill, text } = clusterColors(cluster.color);
  return (
    <Marker id={cluster.id} lngLat={[cluster.lon, cluster.lat]} anchor="center" onPress={() => onPress(cluster.id)}>
      <View
        style={[styles.cluster, { width: size, height: size, borderRadius: size / 2, backgroundColor: fill, opacity: cluster.color ? 1 : 0.75 }]}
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
  onRegionChange,
  onUserMoveStart,
  shapes = [],
  onShapePress,
  style,
}: MapViewProps) {
  const lastPinPress = useRef(0);
  const cameraRef = useRef<CameraRef>(null);

  // Base map addresses to try; a new list when the theme changes.
  const baseKey = specKey(baseMap);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fallback = useMemo(() => new BaseMapFallback(baseMap), [baseKey]);
  const [styleIndex, setStyleIndex] = useState(fallback.index);
  const mapStyle = fallback.current() as ComponentProps<typeof MLMap>['mapStyle'];
  useEffect(setAmbientCache, []);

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
  const overlays = baseMap.overlays ?? { pois: false, toilets: false };
  const plan = useMemo(() => (info ? overlayPlan(info, overlays) : null), [info, overlays.pois, overlays.toilets]); // eslint-disable-line react-hooks/exhaustive-deps
  const overlayList = useMemo(() => (info && plan ? overlayLayers(info, plan, baseMap.dark) : []), [info, plan, baseMap.dark]);
  const [toilets, setToilets] = useState<ToiletFeatures | null>(null);
  const toiletsRef = useRef<ToiletsLoader | null>(null);
  const lastRegion = useRef<{ bbox: [number, number, number, number]; zoom: number } | null>(null);
  const overpassToilets = plan?.toilets === 'overpass';
  useEffect(() => {
    if (!overpassToilets) return;
    const loader = new ToiletsLoader({ query: (ql, signal) => osmClient().overpass.query(ql, { signal }), onData: setToilets });
    toiletsRef.current = loader;
    if (lastRegion.current) loader.update(lastRegion.current);
    return () => {
      loader.dispose();
      toiletsRef.current = null;
    };
  }, [overpassToilets]);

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

  const camKey = useRef<number | null>(null);
  useEffect(() => {
    if (!camera || camKey.current === camera.key) return;
    camKey.current = camera.key;
    cameraRef.current?.easeTo({ center: [camera.center.lon, camera.center.lat], zoom: camera.zoom, duration: 450 });
  }, [camera]);

  return (
    <View style={[styles.fill, style]}>
      <MLMap
        style={styles.fill}
        mapStyle={mapStyle}
        onDidFinishLoadingStyle={() => {
          fallback.styleLoad();
          setLoaded({ key: fallback.key, index: fallback.index });
        }}
        onDidFailLoadingMap={() => {
          if (fallback.styleError()) setStyleIndex(fallback.index);
        }}
        // Attribution is drawn by our own always-visible overlay (MapAttribution).
        attribution={false}
        logo={false}
        compass
        // Double-tap zoom and one-finger "quick zoom" (double-tap, hold, slide), as in Apple Maps:
        // MapLibre Native's defaults, set here so they stay on. A single tap never adds a place
        // (index.tsx): adding is a long press, so the first tap of these gestures does nothing.
        touchZoom
        doubleTapZoom
        doubleTapHoldZoom
        onPress={(e) => {
          if (Date.now() - lastPinPress.current < PIN_PRESS_GUARD_MS) return;
          const [lon, lat] = e.nativeEvent.lngLat;
          onMapPress?.({ lat, lon });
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
          toiletsRef.current?.update(lastRegion.current);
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
            onShapePress(String(hit.properties!.id));
          }}
        >
          {SHAPE_LAYERS.map((layer) => (
            <Layer key={layer.id} {...(layer as LayerProps)} />
          ))}
        </GeoJSONSource>
        {overpassToilets && <GeoJSONSource id={TOILETS_SOURCE} data={toilets ?? { type: 'FeatureCollection', features: [] }} />}
        {overlayList.map((layer) => (
          <Layer key={`${fallback.key}#${fallback.index}#${layer.id}`} {...(layer as unknown as LayerProps)} beforeId={OVERLAY_BEFORE} />
        ))}
        {clusters.map((c) => (
          <ClusterMarker key={c.id} cluster={c} onPress={handleClusterPress} />
        ))}
        {pins.map((pin) => (
          <PinMarker key={pin.id} pin={pin} selected={pin.id === selectedPinId} onPress={handlePinPress} />
        ))}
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
});
