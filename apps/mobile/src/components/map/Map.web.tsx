import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Map as GLMap, Marker as GLMarker, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import { CAPTION_FONT, CAPTION_HEIGHT, CHIP_OUTLINE, CHIP_TEXT_COLOR, LABEL_TEXT_COLOR, chipBox } from '../../pins/chip';
import { PIN_VIEWBOX, pinLayout, pinScale, pinSvg } from '../../pins/pinSvg';
import { dotsKey as dotsKeyOf } from '../../pins/dots';
import { BADGE_VIEWBOX, badgeSvg } from '../../zones/badgeSvg';
import { OUTLINE_LAYERS, PRESSABLE_LAYERS, SHAPE_LAYERS, SHAPES_SOURCE, shapeBeforeId, shapeLayers, shapesToGeoJSON } from '../../zones/shapes';
import { TapDeferral } from './tapDeferral';
import { EDGE_TAP_RADIUS, resolveTap } from './tapPriority';
import { BaseMapFallback, specKey, type BaseMapStatus, type BaseMapStyle } from './baseMap';
import { redactToken } from './baseMapChoice';
import {
  AMENITIES_SOURCE,
  DEDUPED_LAYERS,
  POI_MIN_ZOOM,
  hideTileIds,
  OVERLAY_BEFORE,
  OVERLAY_LAYER_IDS,
  POI_DOT,
  POI_LABEL,
  POI_TAP_LAYERS,
  analyzeStyle,
  needsOverpassAmenities,
  overlayBeforeId,
  overlayLayers,
  overlayPlan,
  poiShownAt,
  type StyleInfo,
} from './mapOverlays';
import { AmenitiesLoader } from './amenitiesOverpass';
import { DEFAULT_LABELS, localizeTextField, showsName } from './latinLabels';
import { isOwnStyleName, triangulairStyle } from './triangulairStyle';
import { GLYPH_NAMES, GLYPH_PIXEL_RATIO, GLYPH_SIZE, glyphImageId, rasterizeGlyph } from './poiGlyphs';
import { nearestBasePoi } from '../../places/basePoi';
import { osmClient } from '../../osm/client';
import { clusterBubbleSize, clusterColors } from './cluster';
import { LongPressDetector } from './longPress';
import { clusterZIndex, pinZIndex } from './markerOrder';
import { slideUpZoomsIn } from './oneFingerZoom';
import { PoiDuplicates } from './poiDuplicates';
import { registerBaseFeatures } from './baseFeatures';
import type { MapCluster, MapPin, MapRegion, MapViewProps } from './types';

/**
 * Web map (testing only): MapLibre GL JS. Pins and cluster bubbles are HTML
 * markers; pins use the same inline SVG as native. maplibre-gl is imported
 * lazily so it never runs during any server-side/static rendering.
 *
 * maplibre-gl 6 is ESM only (no default export) and loads its worker from a
 * file of its own, which Metro does not bundle: scripts/maplibre-worker.mjs
 * copies it into public/, served at the root of the site.
 *
 * Base map fallback (baseMap.ts): an error loading the style, its TileJSON or a run of its tiles
 * switches to the next configured address, then to a built-in blank style.
 *
 * Over the base map, after every style load: the shops and places, public toilets, drinking water
 * and metro and tram lines of Settings › Map (mapOverlays.ts), under the zones, with their glyph
 * images (poiGlyphs.ts, drawn here); the toilets and water come from Overpass when the style's
 * tiles have none (amenitiesOverpass.ts). A tap on a place of the base map (ours, or the style's
 * own) reports it (onBasePoiPress) instead of a tap on the map; the cursor is a pointer over one.
 *
 * Markers stack by markerOrder.ts (CSS z-index): the selected place, then the bubbles, then the
 * pins (greyed ones, outside a list in its preview, last).
 */
type MapLibreModule = typeof import('maplibre-gl');

function workerUrl(lib: MapLibreModule): string {
  // The version keeps a browser from reusing the worker of another maplibre-gl (as maplibre-gl does).
  return `${process.env.EXPO_BASE_URL ?? ''}/maplibre-gl-worker.js?v=${lib.getVersion()}`;
}

function glStyle(s: BaseMapStyle): string | StyleSpecification {
  return s as string | StyleSpecification;
}

function pinKey(pin: MapPin, selected: boolean, dark: boolean): string {
  const dots = dotsKeyOf(pin.dots);
  const chip = pin.chip ? `${pin.chip.text}+${pin.chip.label ? 1 : 0}` : '';
  return [pin.lat, pin.lon, pin.colors.join(','), pin.iconPath.length, pin.faded, pin.greyed, !!pin.maybeClosed, !!pin.tempClosed, !!pin.warning, !!pin.notTested, !!pin.favorite, !!pin.pending, dark, pin.badge, dots, pin.label, selected, chip, pin.caption ?? '', pin.kind ?? ''].join('|');
}

function clusterKey(c: MapCluster): string {
  return [c.lat, c.lon, c.count, c.color].join('|');
}

/** Size of the marker element and its offset from the bottom-centre anchor (the tip on the point). */
function pinBox(pin: MapPin, selected: boolean): { width: number; height: number; offset: [number, number] } {
  if (pin.chip) {
    const b = chipBox(pin.chip, selected);
    return { width: b.width, height: b.height, offset: [0, 0] };
  }
  const scale = pinScale(pin, selected);
  if (pin.badge) return { width: BADGE_VIEWBOX.width * scale, height: BADGE_VIEWBOX.height * scale, offset: [0, 0] };
  return pinLayout({ dots: pin.dots ?? null, maybeClosed: !!pin.maybeClosed, tempClosed: !!pin.tempClosed, warning: !!pin.warning, notTested: !!pin.notTested, favorite: !!pin.favorite }, scale);
}

/** A round marker with a number, or a small label (pins/chip.ts). */
function makeChipElement(pin: MapPin, chip: NonNullable<MapPin['chip']>, selected: boolean, onPress: (id: string) => void): HTMLElement {
  const b = chipBox(chip, selected);
  const el = document.createElement(chip.label ? 'div' : 'button');
  if (el instanceof HTMLButtonElement) el.type = 'button';
  el.setAttribute('aria-label', pin.label);
  el.title = pin.label;
  el.dataset.pinId = pin.id;
  el.dataset.colors = pin.colors.join(',');
  if (pin.kind) el.dataset.kind = pin.kind;
  if (chip.label) el.dataset.text = chip.text;
  else el.dataset.number = chip.text;
  if (selected) el.dataset.selected = '1';
  const fill = pin.colors[0] ?? '#475569';
  el.style.cssText = chip.label
    ? `height:${b.height}px;padding:0 6px;border-radius:${b.height / 2}px;background:#FFFFFF;color:${LABEL_TEXT_COLOR};` +
      `font:600 ${b.fontSize}px system-ui,sans-serif;line-height:${b.height}px;white-space:nowrap;pointer-events:none;` +
      `box-shadow:0 0 0 1px rgba(15,23,42,0.25),0 1px 3px rgba(0,0,0,0.2);z-index:${pinZIndex(pin, false)}`
    : `width:${b.width}px;height:${b.height}px;padding:0;margin:0;border-radius:50%;background:${fill};color:${CHIP_TEXT_COLOR};` +
      `border:2px solid #FFFFFF;box-shadow:0 0 0 ${1 + b.ring}px ${selected ? fill : CHIP_OUTLINE},0 2px 5px rgba(0,0,0,0.3);` +
      `font:800 ${b.fontSize}px system-ui,sans-serif;display:flex;align-items:center;justify-content:center;cursor:pointer;` +
      `opacity:${pin.faded ? 0.85 : 1};z-index:${pinZIndex(pin, selected)}`;
  el.textContent = chip.text;
  if (!chip.label) {
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onPress(pin.id);
    });
  }
  return el;
}

function makePinElement(pin: MapPin, selected: boolean, onPress: (id: string) => void, dark: boolean): HTMLElement {
  if (pin.chip) return makeChipElement(pin, pin.chip, selected, onPress);
  const scale = pinScale(pin, selected);
  const { width, height } = pinBox(pin, selected);
  const el = document.createElement('button');
  el.type = 'button';
  el.setAttribute('aria-label', pin.label);
  el.title = pin.label;
  el.dataset.pinId = pin.id;
  // The band colors, for the end-to-end tests (what the pin is drawn with).
  el.dataset.colors = pin.colors.join(',');
  if (pin.greyed) el.dataset.greyed = '1';
  if (pin.badge) el.dataset.badge = '1';
  if (pin.notTested) el.dataset.notTested = '1';
  if (pin.warning) el.dataset.warning = '1';
  if (pin.tempClosed) el.dataset.closed = 'temporary';
  else if (pin.maybeClosed) el.dataset.closed = 'maybe';
  if (pin.favorite) el.dataset.favorite = '1';
  if (pin.pending) el.dataset.pending = '1';
  if (pin.dots) el.dataset.dots = `${pin.dots.colors.length + pin.dots.more}`;
  if (pin.dots?.community?.some(Boolean)) el.dataset.community = '1';
  if (pin.kind) el.dataset.kind = pin.kind;
  if (selected) el.dataset.selected = '1';
  el.style.cssText =
    `width:${width}px;height:${height}px;padding:0;margin:0;border:0;background:none;` +
    `cursor:pointer;display:block;z-index:${pinZIndex(pin, selected)}`;
  const spec = { colors: pin.colors, iconPath: pin.iconPath, faded: pin.faded, greyed: pin.greyed, maybeClosed: !!pin.maybeClosed, tempClosed: !!pin.tempClosed, warning: !!pin.warning, notTested: !!pin.notTested, favorite: !!pin.favorite, pending: !!pin.pending, dark, dots: pin.dots ?? null };
  el.innerHTML = pin.badge ? badgeSvg(spec, { width, height }) : pinSvg(spec, { width: PIN_VIEWBOX.width * scale, height: PIN_VIEWBOX.height * scale });
  if (pin.caption) {
    // Over the pin's head, outside its box (the marker's tip stays on the point).
    const cap = document.createElement('span');
    cap.textContent = pin.caption;
    cap.dataset.caption = '1';
    cap.style.cssText =
      `position:absolute;bottom:100%;left:50%;transform:translateX(-50%);margin-bottom:1px;height:${CAPTION_HEIGHT}px;` +
      `padding:0 7px;border-radius:${CAPTION_HEIGHT / 2}px;background:${pin.colors[0] ?? '#475569'};color:#FFFFFF;` +
      `font:700 ${CAPTION_FONT}px system-ui,sans-serif;line-height:${CAPTION_HEIGHT}px;white-space:nowrap;pointer-events:none;` +
      `box-shadow:0 0 0 1.5px #FFFFFF,0 1px 3px rgba(0,0,0,0.3)`;
    el.appendChild(cap);
  }
  el.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onPress(pin.id);
  });
  return el;
}

function makeClusterElement(c: MapCluster, onPress: (id: string) => void): HTMLElement {
  const size = clusterBubbleSize(c.count);
  const { fill, text } = clusterColors(c.color);
  const el = document.createElement('button');
  el.type = 'button';
  el.setAttribute('aria-label', c.label);
  el.title = c.label;
  el.dataset.clusterId = c.id;
  el.style.cssText =
    `width:${size}px;height:${size}px;border-radius:50%;border:2.5px solid #fff;` +
    `box-shadow:0 0 0 1px rgba(15,23,42,0.35),0 2px 6px rgba(0,0,0,0.25);background:${fill};` +
    `color:${text};font:700 ${size > 40 ? 15 : 13}px system-ui,sans-serif;cursor:pointer;padding:0;z-index:${clusterZIndex()};` +
    `display:flex;align-items:center;justify-content:center`;
  el.textContent = String(c.count);
  el.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onPress(c.id);
  });
  return el;
}

/** Pixels around a tap within which a place of the base map is taken. */
const POI_TAP_RADIUS = 12;

/** The glyph images of the overlays (after every style load: a new style has none). */
function addGlyphImages(m: GLMap): void {
  for (const g of GLYPH_NAMES) {
    const id = glyphImageId(g);
    if (!m.hasImage(id)) m.addImage(id, { width: GLYPH_SIZE, height: GLYPH_SIZE, data: rasterizeGlyph(g) }, { pixelRatio: GLYPH_PIXEL_RATIO });
  }
}

function regionOf(map: GLMap): MapRegion {
  const b = map.getBounds();
  const c = map.getCenter();
  return {
    bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
    center: { lat: c.lat, lon: c.lng },
    zoom: map.getZoom(),
  };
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<GLMap | null>(null);
  const libRef = useRef<MapLibreModule | null>(null);
  const markersRef = useRef(new globalThis.Map<string, { key: string; marker: GLMarker }>());
  const clusterMarkersRef = useRef(new globalThis.Map<string, { key: string; marker: GLMarker }>());
  const [ready, setReady] = useState(false);
  // Base map addresses to try (the fallback of the current theme).
  const fallbackRef = useRef<BaseMapFallback | null>(null);
  fallbackRef.current ??= new BaseMapFallback(baseMap);
  const [baseStatus, setBaseStatus] = useState<BaseMapStatus>(fallbackRef.current.status());

  // Latest callbacks, so map listeners registered once always call the current props.
  const cb = useRef({ onPinPress, onLongPress, onMapPress, onBasePoiPress, onRegionChange, onClusterPress, onUserMoveStart, onShapePress, unnamedPois });
  cb.current = { onPinPress, onLongPress, onMapPress, onBasePoiPress, onRegionChange, onClusterPress, onUserMoveStart, onShapePress, unnamedPois };
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;
  const overlays = baseMap.overlays ?? { pois: false, toilets: false, water: false, transit: false };
  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;
  const darkRef = useRef(baseMap.dark);
  darkRef.current = baseMap.dark;
  const labels = baseMap.labels ?? DEFAULT_LABELS;
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  // The text fields of the style's labels that show a name, as the style gave them (latinLabels.ts).
  const labelFieldsRef = useRef(new globalThis.Map<string, unknown>());
  const amenitiesRef = useRef<AmenitiesLoader | null>(null);
  const infoRef = useRef<StyleInfo | null>(null);
  // Places of the base map that are pins too (poiDuplicates.ts): left out of our places layers.
  const dupRef = useRef(new PoiDuplicates());
  const hiddenRef = useRef<number[]>([]);
  const baseFiltersRef = useRef(new globalThis.Map<string, unknown>());
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const [overlayIds, setOverlayIds] = useState('');

  /** (Re)draws the overlays for the loaded style and the current settings. */
  const applyOverlays = (m: GLMap) => {
    const style = m.getStyle();
    if (!style) return;
    const dark = darkRef.current;
    const info = analyzeStyle(style as Parameters<typeof analyzeStyle>[0]);
    infoRef.current = info;
    const plan = overlayPlan(info, overlaysRef.current);
    for (const id of OVERLAY_LAYER_IDS) if (m.getLayer(id)) m.removeLayer(id);
    addGlyphImages(m);
    if (needsOverpassAmenities(plan)) {
      amenitiesRef.current ??= new AmenitiesLoader({
        query: (ql, signal) => osmClient().overpass.query(ql, { signal }),
        onData: (data) => (mapRef.current?.getSource(AMENITIES_SOURCE) as { setData?: (d: unknown) => void } | undefined)?.setData?.(data),
      });
      if (!m.getSource(AMENITIES_SOURCE)) m.addSource(AMENITIES_SOURCE, { type: 'geojson', data: amenitiesRef.current.data() });
      amenitiesRef.current.update(regionOf(m));
    } else {
      amenitiesRef.current?.dispose();
      amenitiesRef.current = null;
      if (m.getSource(AMENITIES_SOURCE)) m.removeSource(AMENITIES_SOURCE);
    }
    baseFiltersRef.current = new globalThis.Map(overlayLayers(info, plan, dark).map((l) => [l.id, l.filter]));
    const layers = overlayLayers(info, plan, dark, hiddenRef.current, labelsRef.current);
    for (const layer of layers) {
      const before = overlayBeforeId(info, layer.id);
      m.addLayer(layer as Parameters<GLMap['addLayer']>[0], m.getLayer(before) ? before : m.getLayer(OVERLAY_BEFORE) ? OVERLAY_BEFORE : undefined);
    }
    setOverlayIds(layers.map((l) => l.id).join(' '));
  };
  const applyRef = useRef(applyOverlays);
  applyRef.current = applyOverlays;

  /** The style's names in the app's language, else the Latin alphabet (or their own script). */
  const applyLabels = (m: GLMap) => {
    for (const [id, field] of labelFieldsRef.current) {
      if (!m.getLayer(id)) continue;
      (m as unknown as { setLayoutProperty(layer: string, name: string, value: unknown): void }).setLayoutProperty(id, 'text-field', localizeTextField(field, labelsRef.current));
    }
  };
  /** After a style load: remembers the style's own name labels (not ours), then localizes them. */
  const captureLabels = (m: GLMap) => {
    const fields = new globalThis.Map<string, unknown>();
    const ours = new Set<string>([...OVERLAY_LAYER_IDS, ...SHAPE_LAYERS.map((l) => l.id)]);
    const style = m.getStyle();
    // Our own style was built for the labels of its time: its labels without the setting instead.
    const layers = isOwnStyleName(style?.name) ? triangulairStyle(darkRef.current, undefined, { lang: 'en', latin: false }).layers : (style?.layers ?? []);
    for (const l of layers as { id: string; type: string; layout?: Record<string, unknown> }[]) {
      const field = l.layout?.['text-field'];
      if (l.type === 'symbol' && !ours.has(l.id) && showsName(field)) fields.set(l.id, field);
    }
    labelFieldsRef.current = fields;
    applyLabels(m);
  };
  const labelsFns = useRef({ applyLabels, captureLabels });
  labelsFns.current = { applyLabels, captureLabels };

  /** Leaves out of our places layers the ones that are pins too (after a move, new pins, new tiles). */
  const refreshDuplicates = (m: GLMap) => {
    const dup = dupRef.current;
    dup.setPins(pinsRef.current.filter((p) => !p.badge));
    if (m.getLayer(POI_DOT) && m.getZoom() >= POI_MIN_ZOOM) dup.look(m.queryRenderedFeatures({ layers: [POI_DOT] }));
    const ids = dup.hidden();
    if (ids.join() === hiddenRef.current.join()) return;
    hiddenRef.current = ids;
    for (const id of DEDUPED_LAYERS) {
      if (m.getLayer(id) && baseFiltersRef.current.has(id)) m.setFilter(id, hideTileIds(baseFiltersRef.current.get(id), ids) as Parameters<GLMap['setFilter']>[1]);
    }
  };
  const dupRefresh = useRef(refreshDuplicates);
  dupRefresh.current = refreshDuplicates;

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let map: GLMap | null = null;
    let unregisterFeatures: (() => void) | null = null;
    (async () => {
      const lib: MapLibreModule = await import('maplibre-gl');
      if (cancelled || !containerRef.current) return;
      libRef.current = lib;
      if (!lib.getWorkerUrl()) lib.setWorkerUrl(workerUrl(lib));
      map = new lib.Map({
        container: containerRef.current,
        style: glStyle(fallbackRef.current!.current()),
        center: [center.lon, center.lat],
        zoom,
        // Attribution is drawn by our own always-visible overlay (MapAttribution).
        attributionControl: false,
        // Double-click / double-tap zoom, and one-finger zoom (tap, then hold and slide), part of
        // touchZoomRotate. Both are maplibre-gl's defaults: kept on; the slide's direction is set
        // below (up zooms in, down zooms out: oneFingerZoom.ts).
        doubleClickZoom: true,
        touchZoomRotate: true,
      });
      if (!slideUpZoomsIn(map)) console.warn('[map] one-finger zoom: direction not set (maplibre-gl changed)');
      // Zoom buttons for mouse users on wide windows. Bottom-left: the filter
      // panel is top-left, the place side panel top-right, the attribution bottom-right.
      if (containerRef.current.clientWidth >= 600) {
        map.addControl(new lib.NavigationControl({ showCompass: true }), 'bottom-left');
      }
      // Long press (maplibre-gl has none): see longPress.ts. Coordinates are relative to the canvas.
      const canvas = map.getCanvas();
      // The finger or button is often still down when the add screen opens: its release must not
      // also tap what is now under it (a row of that screen). Touch: the touchend is cancelled
      // (no click is made from it); mouse: the next click, anywhere, is swallowed.
      let firedThisTouch = false;
      const swallowNextClick = () => {
        const swallow = (ev: Event) => {
          ev.stopPropagation();
          ev.preventDefault();
          window.removeEventListener('click', swallow, true);
        };
        window.addEventListener('click', swallow, true);
        setTimeout(() => window.removeEventListener('click', swallow, true), 1500);
      };
      const press = new LongPressDetector(
        (x, y) => {
          firedThisTouch = true;
          swallowNextClick();
          const at = map!.unproject([x, y]);
          cb.current.onLongPress?.({ lat: at.lat, lon: at.lng });
        },
        { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
      );
      const local = (cx: number, cy: number): [number, number] => {
        const r = canvas.getBoundingClientRect();
        return [cx - r.left, cy - r.top];
      };
      canvas.addEventListener(
        'touchstart',
        (ev) => {
          const t = ev.touches[0];
          if (!t) return;
          if (ev.touches.length === 1) firedThisTouch = false;
          press.down('touch', ...local(t.clientX, t.clientY), ev.touches.length);
        },
        { passive: true },
      );
      canvas.addEventListener(
        'touchmove',
        (ev) => {
          const t = ev.touches[0];
          if (t) press.move(...local(t.clientX, t.clientY), ev.touches.length);
        },
        { passive: true },
      );
      canvas.addEventListener(
        'touchend',
        (ev) => {
          press.up('touch');
          if (firedThisTouch && ev.cancelable) ev.preventDefault();
        },
        { passive: false },
      );
      canvas.addEventListener('touchcancel', () => press.touchCancel(), { passive: true });
      // No browser menu on a long press or right click on the map.
      canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
      canvas.addEventListener('mousedown', (ev) => {
        if (ev.button === 0) press.down('mouse', ...local(ev.clientX, ev.clientY));
      });
      canvas.addEventListener('mousemove', (ev) => press.move(...local(ev.clientX, ev.clientY)));
      canvas.addEventListener('mouseup', () => press.up('mouse'));
      canvas.addEventListener('mouseleave', () => press.cancel());
      // Right click on desktop (a touch held on Android also fires it: the touch's own timer decides).
      map.on('contextmenu', (e) => press.contextMenu(e.point.x, e.point.y));
      // A pan, zoom or rotation is not a long press.
      map.on('movestart', () => press.cancel());
      /** The pressable shape (a zone) under a point, if any. */
      const shapeAt = (point: { x: number; y: number }): string | null => {
        const m = map!;
        const layers = PRESSABLE_LAYERS.filter((id) => m.getLayer(id));
        const hit = layers.length ? m.queryRenderedFeatures([point.x, point.y], { layers }).find((f) => f.properties?.press === 1) : undefined;
        return hit ? String(hit.properties!.id) : null;
      };
      /** Whether a point is on the outline of this zone (within EDGE_TAP_RADIUS). */
      const onEdgeOf = (point: { x: number; y: number }, id: string): boolean => {
        const m = map!;
        const layers = OUTLINE_LAYERS.filter((l) => m.getLayer(l));
        if (!layers.length) return false;
        const r = EDGE_TAP_RADIUS;
        return m
          .queryRenderedFeatures(
            [
              [point.x - r, point.y - r],
              [point.x + r, point.y + r],
            ],
            { layers },
          )
          .some((f) => String(f.properties?.id) === id);
      };
      /** The place of the base map (ours, or the style's own) nearest to a point, within POI_TAP_RADIUS. */
      const poiAt = (point: { x: number; y: number }) => {
        const m = map!;
        const poiLayers = [...POI_TAP_LAYERS, ...(infoRef.current?.poiLayerIds ?? [])].filter((id) => m.getLayer(id));
        if (!poiLayers.length) return undefined;
        const r = POI_TAP_RADIUS;
        const zoom = m.getZoom();
        return nearestBasePoi(
          m.queryRenderedFeatures(
            [
              [point.x - r, point.y - r],
              [point.x + r, point.y + r],
            ],
            { layers: poiLayers },
          )
          ,
          (poi) => {
            const at = m.project([poi.lon, poi.lat]);
            return at ? Math.hypot(at.x - point.x, at.y - point.y) : null;
          },
          {
            unnamed: !!cb.current.unnamedPois,
            // Ours are hidden by opacity below their zoom: not tappable then.
            shown: (f) => !(f.layer.id === POI_DOT || f.layer.id === POI_LABEL) || poiShownAt(f.properties?.rank, zoom),
          },
        ) ?? undefined;
      };
      // A tap on a zone, or on an empty spot of a map with zones to select, waits out the double-tap
      // window: it may be the first tap of a double-tap zoom, a one-finger zoom or a double-click
      // (tapDeferral.ts). A drawing map (no zones to select) takes its taps at once.
      const taps = new TapDeferral({ setTimeout: (fn, ms) => setTimeout(() => !cancelled && fn(), ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) });
      // On the whole map, pins included: a pin tapped meanwhile wins over the waiting zone.
      map.getContainer().addEventListener('pointerdown', (ev) => taps.down(ev.isPrimary), { passive: true });
      map.on('movestart', (e: { originalEvent?: unknown }) => (e.originalEvent ? taps.moved() : taps.cancel()));
      map.on('click', (e) => {
        // The release of a long press is not also a tap.
        if (press.swallowClick()) return;
        // My pins are buttons above the canvas (they took their taps). Then a place of the base map
        // (ours, or the style's own: offered to add), then a zone of mine, unless the tap is on the
        // zone's outline (tapPriority.ts).
        const shape = cb.current.onShapePress ? shapeAt(e.point) : null;
        const onShapeEdge = shape !== null && onEdgeOf(e.point, shape);
        const poi = cb.current.onBasePoiPress && !onShapeEdge ? (poiAt(e.point) ?? null) : null;
        const target = resolveTap({ shape, onShapeEdge, poi });
        if (target.kind === 'poi' && cb.current.onBasePoiPress) return cb.current.onBasePoiPress(target.poi);
        const at = { lat: e.lngLat.lat, lon: e.lngLat.lng };
        if (target.kind === 'shape') return taps.click(() => cb.current.onShapePress?.(target.id));
        if (cb.current.onShapePress) return taps.click(() => cb.current.onMapPress?.(at));
        cb.current.onMapPress?.(at);
      });
      // A hand over what a click would take (a place of the base map, a pressable zone); the map's
      // own cursor (grab, grabbing while dragging) elsewhere. Our pins and bubbles are buttons with
      // a pointer cursor of their own. At most one look per frame.
      let hoverAt: { x: number; y: number } | null = null;
      let hoverFrame = 0;
      const setCursor = (c: '' | 'pointer') => {
        if (canvas.style.cursor !== c) canvas.style.cursor = c;
      };
      const clickableAt = (point: { x: number; y: number }): boolean =>
        (!!cb.current.onShapePress && shapeAt(point) !== null) || (!!cb.current.onBasePoiPress && poiAt(point) !== undefined);
      // The zone under the mouse gets the selected zone's stronger look (feature-state, zones/shapes.ts).
      let hoveredShape: string | null = null;
      const setHovered = (id: string | null) => {
        if (id === hoveredShape) return;
        const m = map!;
        if (!m.getSource(SHAPES_SOURCE)) return;
        if (hoveredShape !== null) m.setFeatureState({ source: SHAPES_SOURCE, id: hoveredShape }, { hover: false });
        if (id !== null) m.setFeatureState({ source: SHAPES_SOURCE, id }, { hover: true });
        hoveredShape = id;
      };
      map.on('mousemove', (e) => {
        // A drag: the map's grabbing cursor.
        if ((e.originalEvent as MouseEvent | undefined)?.buttons) {
          hoverAt = null;
          setCursor('');
          return;
        }
        hoverAt = e.point;
        if (hoverFrame) return;
        hoverFrame = requestAnimationFrame(() => {
          hoverFrame = 0;
          if (cancelled || !hoverAt) return;
          try {
            setCursor(clickableAt(hoverAt) ? 'pointer' : '');
            setHovered(cb.current.onShapePress ? shapeAt(hoverAt) : null);
          } catch {
            // A style being replaced: the next move looks again.
          }
        });
      });
      map.on('mouseout', () => {
        hoverAt = null;
        setCursor('');
        try {
          setHovered(null);
        } catch {
          // A style being replaced: its feature states go with it.
        }
      });
      // Zones and drafts: one GeoJSON source, added again after every style change (dark mode).
      const addShapes = () => {
        const m = map!;
        hoveredShape = null;
        if (!m.getSource(SHAPES_SOURCE)) m.addSource(SHAPES_SOURCE, { type: 'geojson', data: shapesToGeoJSON(shapesRef.current), promoteId: 'id' });
        // The fill under the base map's names and places, the rest on top.
        const firstSymbol = analyzeStyle(m.getStyle() as Parameters<typeof analyzeStyle>[0]).firstSymbolId;
        for (const layer of shapeLayers(darkRef.current, true)) {
          const before = shapeBeforeId(layer.id, firstSymbol);
          if (!m.getLayer(layer.id)) m.addLayer({ ...layer, source: SHAPES_SOURCE } as Parameters<GLMap['addLayer']>[0], before && m.getLayer(before) ? before : undefined);
        }
      };
      map.on('style.load', () => {
        fallbackRef.current?.styleLoad();
        labelsFns.current.captureLabels(map!);
        applyRef.current(map!);
        addShapes();
      });
      // The style, or the base map's tiles, failed and the cache had nothing: next address.
      map.on('error', (e) => {
        // Say what failed (URL, status), so a self-hoster can tell a blocked worker or style apart.
        const err = (e as { error?: { message?: string; url?: string; status?: number } }).error;
        // Never log an access key (a custom style may carry one).
        console.warn('[map] base map error', err?.status ?? '', redactToken(err?.url ?? ''), redactToken(err?.message ?? String(e)));
        const fb = fallbackRef.current;
        if (!fb?.error(e as { sourceId?: string; tile?: unknown }, [SHAPES_SOURCE, AMENITIES_SOURCE])) return;
        setBaseStatus(fb.status());
        map!.setStyle(glStyle(fb.current()), { diff: false });
      });
      map.on('sourcedata', (e) => {
        if (e.tile && e.sourceId !== SHAPES_SOURCE && e.sourceId !== AMENITIES_SOURCE) fallbackRef.current?.tileLoad();
      });
      if (map.isStyleLoaded()) addShapes();
      const m = map;
      m.on('idle', () => dupRefresh.current(m));
      m.on('moveend', () => {
        amenitiesRef.current?.update(regionOf(m));
        cb.current.onRegionChange?.(regionOf(m));
      });
      // Only gestures carry an originalEvent (jumpTo / flyTo do not).
      m.on('movestart', (e: { originalEvent?: unknown }) => {
        if (e.originalEvent) cb.current.onUserMoveStart?.();
      });
      // `resize` (window, fold/unfold) changes the visible area too.
      m.on('resize', () => cb.current.onRegionChange?.(regionOf(m)));
      mapRef.current = map;
      // Local search (baseFeatures.ts): the places of the base map in the tiles loaded now.
      unregisterFeatures = registerBaseFeatures(() => {
        const omt = infoRef.current?.omtSource;
        return omt && m.getSource(omt) ? m.querySourceFeatures(omt, { sourceLayer: 'poi' }) : [];
      });
      // For end-to-end tests: the most recently opened map that is still mounted.
      const w = window as unknown as { __tlMap?: GLMap; __tlMaps?: GLMap[] };
      w.__tlMaps = [...(w.__tlMaps ?? []), map];
      w.__tlMap = map;
      setReady(true);
      cb.current.onRegionChange?.(regionOf(map));
    })();
    return () => {
      cancelled = true;
      unregisterFeatures?.();
      amenitiesRef.current?.dispose();
      amenitiesRef.current = null;
      markersRef.current.forEach(({ marker }) => marker.remove());
      markersRef.current.clear();
      clusterMarkersRef.current.forEach(({ marker }) => marker.remove());
      clusterMarkersRef.current.clear();
      if (map) {
        const w = window as unknown as { __tlMap?: GLMap; __tlMaps?: GLMap[] };
        w.__tlMaps = (w.__tlMaps ?? []).filter((m) => m !== map);
        if (w.__tlMap === map) w.__tlMap = w.__tlMaps[w.__tlMaps.length - 1];
      }
      map?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Style changes (e.g. dark mode): the other theme's addresses, from the one reached this session.
  const baseKey = specKey(baseMap);
  useEffect(() => {
    if (!ready || fallbackRef.current?.key === baseKey) return;
    const fb = new BaseMapFallback(baseMap);
    fallbackRef.current = fb;
    setBaseStatus(fb.status());
    mapRef.current?.setStyle(glStyle(fb.current()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, baseKey]);

  // Settings › Map: what is drawn over the base map, on or off (no style reload).
  useEffect(() => {
    const m = mapRef.current;
    if (ready && m?.isStyleLoaded()) applyRef.current(m);
  }, [ready, overlays.pois, overlays.toilets, overlays.water, overlays.transit]);

  // Settings › Map, "Show names in the Latin alphabet", and the app's language: the names follow
  // (no style reload).
  useEffect(() => {
    const m = mapRef.current;
    if (!ready || !m?.isStyleLoaded()) return;
    labelsFns.current.applyLabels(m);
    applyRef.current(m);
  }, [ready, labels.lang, labels.latin]);

  // Camera requests (cluster taps, "show on map").
  const camKey = useRef<number | null>(null);
  useEffect(() => {
    if (!ready || !camera || camKey.current === camera.key) return;
    camKey.current = camera.key;
    mapRef.current?.easeTo({ center: [camera.center.lon, camera.center.lat], zoom: camera.zoom, duration: 450 });
  }, [ready, camera]);

  // Sync pin markers (diff by id + visual key).
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!ready || !map || !lib) return;
    const markers = markersRef.current;
    const seen = new Set<string>();
    for (const pin of pins) {
      seen.add(pin.id);
      const selected = pin.id === selectedPinId;
      const key = pinKey(pin, selected, baseMap.dark);
      const existing = markers.get(pin.id);
      if (existing?.key === key) continue;
      existing?.marker.remove();
      const el = makePinElement(pin, selected, (id) => cb.current.onPinPress?.(id), baseMap.dark);
      const marker = new lib.Marker({
        element: el,
        anchor: pin.badge || pin.chip ? 'center' : 'bottom',
        offset: pinBox(pin, selected).offset,
      })
        .setLngLat([pin.lon, pin.lat])
        .addTo(map);
      markers.set(pin.id, { key, marker });
    }
    for (const [id, { marker }] of markers) {
      if (!seen.has(id)) {
        marker.remove();
        markers.delete(id);
      }
    }
    if (map.isStyleLoaded()) dupRefresh.current(map);
  }, [ready, pins, selectedPinId, baseMap.dark]);

  // Sync zone shapes.
  useEffect(() => {
    const src = mapRef.current?.getSource(SHAPES_SOURCE) as { setData?: (d: unknown) => void } | undefined;
    src?.setData?.(shapesToGeoJSON(shapes));
  }, [ready, shapes]);

  // Sync cluster bubbles.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!ready || !map || !lib) return;
    const markers = clusterMarkersRef.current;
    const seen = new Set<string>();
    for (const c of clusters) {
      seen.add(c.id);
      const key = clusterKey(c);
      const existing = markers.get(c.id);
      if (existing?.key === key) continue;
      existing?.marker.remove();
      const el = makeClusterElement(c, (id) => cb.current.onClusterPress?.(id));
      const marker = new lib.Marker({ element: el, anchor: 'center' }).setLngLat([c.lon, c.lat]).addTo(map);
      markers.set(c.id, { key, marker });
    }
    for (const [id, { marker }] of markers) {
      if (!seen.has(id)) {
        marker.remove();
        markers.delete(id);
      }
    }
  }, [ready, clusters]);

  return (
    <View style={[styles.fill, style]}>
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} data-testid="map" data-base-map={baseStatus} data-overlays={overlayIds} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: 'hidden' },
});
