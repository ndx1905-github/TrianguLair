/**
 * What to tell the user when an OSM service call fails. Pure, unit-tested.
 */
import { OsmError } from '@triangulair/osm';

export type OsmFailure = 'aborted' | 'offline' | 'busy' | 'unavailable';

/** What tells a real loss of network from a server problem (set by the app's OSM client). */
export interface NetworkSigns {
  /** The browser's `navigator.onLine` (null where unknown: native). */
  online(): boolean | null;
  /** When an OSM service last answered at all (ms; 0 never). */
  lastAnswerAt(): number;
  now(): number;
}

const defaultSigns: NetworkSigns = {
  online: () => {
    const n = (globalThis as { navigator?: { onLine?: unknown; product?: string } }).navigator;
    return n && n.product !== 'ReactNative' && typeof n.onLine === 'boolean' ? n.onLine : null;
  },
  lastAnswerAt: () => 0,
  now: () => Date.now(),
};
let signs: NetworkSigns = defaultSigns;

/** The app's OSM client tells when a service last answered (osm/client.ts). */
export function setNetworkSigns(s: Partial<NetworkSigns>): void {
  signs = { ...defaultSigns, ...s };
}

/** A service answered within this long: the network works, a failure is the server's. */
const RECENT_ANSWER_MS = 5 * 60_000;

/**
 * What a failure means for the user. "Offline" only for a real loss of network: a network error
 * while the browser says it is offline, or (where it cannot say) when no OSM service answered
 * lately. A 429, a 5xx, a timeout or a race given up is "busy"; a network error while the network
 * works (a server refusing the browser's CORS check, a server gone) is "unavailable".
 */
export function classifyOsmError(e: unknown, s: NetworkSigns = signs): OsmFailure {
  const code = e instanceof OsmError ? e.code : (e as { code?: string } | null)?.code;
  const name = (e as { name?: string } | null)?.name;
  if (code === 'aborted' || name === 'AbortError') return 'aborted';
  if (code === 'rate_limited' || code === 'timeout' || name === 'TimeoutError') return 'busy';
  const status = (e as { status?: unknown } | null)?.status;
  if (code === 'http' && typeof status === 'number' && status >= 500) return 'busy';
  if (code === 'network' || e instanceof TypeError) {
    const online = s.online();
    if (online === false) return 'offline';
    const answered = s.lastAnswerAt();
    if (online === true || (answered > 0 && s.now() - answered < RECENT_ANSWER_MS)) return 'unavailable';
    return 'offline';
  }
  return 'unavailable';
}

/**
 * The message for a failure (i18n key). A failed search (Photon, then Nominatim as the fallback)
 * says so and points to the way that needs no service (spec "Error cases": "Search unavailable,
 * place the place on the map"); the nearby list falls back to the places saved on this device.
 */
export function osmFailureKey(f: OsmFailure, during: 'search' | 'nearby'): string {
  if (f === 'busy') return 'osm.busy';
  if (during === 'search') return 'osm.searchUnavailable';
  return f === 'offline' ? 'osm.offline' : 'osm.unavailable';
}
