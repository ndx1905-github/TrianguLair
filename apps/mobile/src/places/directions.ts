/**
 * "Directions" from the place card (T-116): one action that hands the destination to the system's
 * default navigation app. Pure, unit-tested.
 *
 * - Android: the `geo:` intent, so the user's default app (or the system chooser) applies:
 *   Google Maps, Organic Maps, OsmAnd, Citymapper…
 * - iOS: Apple Maps, through Apple's unified Maps URL (`https://maps.apple.com/directions?destination=…`,
 *   a universal link that opens the Maps app), with the legacy `maps://` scheme as a fallback.
 * - Web: Apple Maps (the same unified URL) on iOS and on macOS Safari, the `geo:` intent on Android browsers (with Google
 *   Maps as Chrome's fallback), OpenStreetMap's directions on desktops.
 */
export type Os = 'ios' | 'android' | 'web' | 'other';
/** The device a web page runs on, as far as directions are concerned. */
export type WebDevice = 'apple' | 'android' | 'desktop';

export interface LinkPlace {
  name: string;
  lat: number;
  lon: number;
}

const coord = (n: number) => String(Math.round(n * 1e6) / 1e6);
const ll = (p: LinkPlace) => `${coord(p.lat)},${coord(p.lon)}`;
const q = (s: string) => encodeURIComponent(s);

/**
 * Apple Maps directions, as Apple's unified Maps URL (iOS 18.4+, macOS 15.4+): the `/directions`
 * path with the destination as a coordinate, from the current location, in the user's preferred
 * mode. The legacy `/?daddr=…&q=…` form no longer fills the destination in when maps.apple.com
 * hands over to the Maps app. The unified URLs have no destination label (only `destination`,
 * `destination-place-id`, `source`, `waypoint`, `mode`…), so the coordinate is the destination.
 */
export function appleMapsUrl(p: LinkPlace): string {
  return `https://maps.apple.com/directions?destination=${ll(p)}`;
}

/** The legacy Apple Maps scheme (before iOS 18.4), tried only when the https address cannot open. */
export function legacyAppleMapsUri(p: LinkPlace): string {
  return `maps://?daddr=${ll(p)}&q=${q(p.name)}`;
}

/** Android's `geo:` URI with a labelled point: the default navigation app, or the chooser. */
export function geoUri(p: LinkPlace): string {
  return `geo:${ll(p)}?q=${ll(p)}(${q(p.name)})`;
}

/** Google Maps' web directions (the fallback when no app takes `geo:`). */
export function googleDirectionsUrl(p: LinkPlace): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${ll(p)}`;
}

/** OpenStreetMap's directions, the destination filled in (desktop browsers). */
export function osmDirectionsUrl(p: LinkPlace): string {
  return `https://www.openstreetmap.org/directions?route=%3B${ll(p)}`;
}

/** Which device a browser runs on, from its user agent (and touch support, for iPadOS). */
export function webDevice(userAgent: string, maxTouchPoints = 0): WebDevice {
  if (/android/i.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'apple';
  // iPadOS reports itself as a Mac, but has a touch screen.
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return 'apple';
  // macOS Safari (Chrome, Firefox and Edge also say "Safari").
  if (/Macintosh/.test(userAgent) && /Safari\//.test(userAgent) && !/Chrome|Chromium|CriOS|Firefox|FxiOS|Edg\//.test(userAgent)) return 'apple';
  return 'desktop';
}

export interface DirectionsLink {
  /** The address to open. */
  url: string;
  /** Tried when `url` cannot be opened (native only). */
  fallback?: string;
  /** Web: open in the current tab (an app link), not a new one. */
  sameTab?: boolean;
}

/** The one "Directions" link for this platform. */
export function directionsLink(os: Os, p: LinkPlace, device: WebDevice = 'desktop'): DirectionsLink {
  if (os === 'android') return { url: geoUri(p), fallback: googleDirectionsUrl(p) };
  if (os === 'ios') return { url: appleMapsUrl(p), fallback: legacyAppleMapsUri(p) };
  if (os === 'web' && device === 'apple') return { url: appleMapsUrl(p) };
  if (os === 'web' && device === 'android') {
    // Chrome's intent URL: the `geo:` intent, Google Maps on the web when no app takes it.
    return {
      url: `intent:${ll(p)}?q=${ll(p)}(${q(p.name)})#Intent;scheme=geo;S.browser_fallback_url=${q(googleDirectionsUrl(p))};end`,
      sameTab: true,
    };
  }
  return { url: osmDirectionsUrl(p) };
}
