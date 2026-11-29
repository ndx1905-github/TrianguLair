/**
 * One-finger zoom on the web map (tap, then put the finger back down, hold and slide): slide UP to
 * zoom IN, DOWN to zoom OUT, as the user asked (iOS Home Screen web app; maplibre-gl's default is
 * the other way round, as in Google Maps).
 *
 * maplibre-gl 6 has no option for the direction: its TapDragZoomHandler turns the slide into
 * `zoomDelta = dy / 128 × zoomRate`, and the public `touchZoomRotate.setZoomRate` changes the pinch
 * too. So the handler's own rate is set to a negative value. The handler itself is kept (rather
 * than a gesture of our own): maplibre's handler manager already keeps it apart from the one-finger
 * pan, the pinch, the double-tap zoom and the long press (longPress.ts cancels on movement). The
 * handler is internal: if a maplibre-gl update renames it, this returns false and the e2e test of
 * the direction fails (add-at-point.spec.ts).
 */
interface TapDragZoomLike {
  setZoomRate(rate?: number): void;
}

/** The rate of maplibre-gl's TapDragZoomHandler (its default, 1), reversed. */
export const ONE_FINGER_ZOOM_RATE = -1;

/** Sets the one-finger zoom direction of a maplibre-gl map: slide up zooms in. */
export function slideUpZoomsIn(map: { touchZoomRotate?: unknown }): boolean {
  const h = (map.touchZoomRotate as { _tapDragZoom?: Partial<TapDragZoomLike> } | undefined)?._tapDragZoom;
  if (!h || typeof h.setZoomRate !== 'function') return false;
  h.setZoomRate(ONE_FINGER_ZOOM_RATE);
  return true;
}
