/**
 * Opening the app lands on the map (« Quand j'ouvre la webapp je veux que ça soit sur la carte »):
 * a browser or the system may reopen the last address (a reload, a restored tab, a web app launched
 * from the Home Screen or the Dock that comes back where it was left). On those launches, an app
 * screen of mine (another tab, Settings, What's new…) gives way to the map; a link that targets
 * something (an invitation, pairing, a public list or community, a place, a notification tap:
 * `?open=…`, any `#…`) is kept, and so is an address typed or followed in a browser tab.
 * `opensOnMap` is pure, unit-tested; app/_layout.tsx applies it once, from the first address.
 */
import { useEffect } from 'react';
import { useRouter } from 'expo-router';

/** App screens a relaunch leaves for the map (paths below the base, without the trailing slash). */
const SCREENS = new Set(['lists', 'settings', 'whatsnew', 'sync', 'contacts', 'devices', 'trash', 'kit', 'community', 'lists/followed', 'personal-places']);

export interface Launch {
  pathname: string;
  search: string;
  hash: string;
  /** The web base path (`EXPO_BASE_URL`, '' at the root). */
  base: string;
  /** `PerformanceNavigationTiming.type`: 'navigate', 'reload', 'back_forward', 'prerender'. */
  navType: string | null;
  /** Launched as an installed web app (display-mode standalone, iOS `navigator.standalone`). */
  standalone: boolean;
}

/** Is this launch one that opens on the map instead of the address it reopened? */
export function opensOnMap(l: Launch): boolean {
  if (!l.standalone && l.navType !== 'reload' && l.navType !== 'back_forward') return false;
  if (l.hash.replace(/^#/, '') !== '') return false;
  if (new URLSearchParams(l.search).has('open')) return false;
  const base = l.base.replace(/\/+$/, '');
  if (base && l.pathname !== base && !l.pathname.startsWith(`${base}/`)) return false;
  const rest = l.pathname.slice(base.length).replace(/^\/+|\/+$/g, '');
  if (rest === '') return false;
  return SCREENS.has(rest) || rest.startsWith('settings/');
}

/** Web: does this page load open on the map (read once, from the first address)? */
export function opensOnMapAtLaunch(base: string): boolean {
  try {
    const g = globalThis as unknown as { location?: Location; performance?: Performance; matchMedia?: (q: string) => MediaQueryList; navigator?: { standalone?: boolean } };
    if (!g.location) return false;
    const entry = g.performance?.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined;
    // The older `performance.navigation` where the timing entry is missing (1: reload, 2: back/forward).
    const legacy = (g.performance as unknown as { navigation?: { type?: number } } | undefined)?.navigation?.type;
    const navType = entry?.type ?? (legacy === 1 ? 'reload' : legacy === 2 ? 'back_forward' : legacy === 0 ? 'navigate' : null);
    const standalone = !!g.matchMedia?.('(display-mode: standalone)').matches || g.navigator?.standalone === true;
    const { pathname, search, hash } = g.location;
    return opensOnMap({ pathname, search, hash, base, navType, standalone });
  } catch {
    return false; // never in the way of opening the app
  }
}

/** Mounted once on such a launch: replaces the reopened screen with the map. */
export function LandOnMap(): null {
  const router = useRouter();
  useEffect(() => {
    router.replace('/');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
