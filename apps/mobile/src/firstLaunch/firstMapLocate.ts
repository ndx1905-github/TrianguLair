/**
 * The location, asked when it is useful (UX audit, journey A): no screen of its own in the first
 * launch any more; the first map view after it asks once (the system prompt, nothing before it)
 * and centers the map on the answer. Refused or unavailable: nothing is shown, "center on me"
 * still asks again later. The position stays on the device (`start-position`), never sent.
 */
import { useEffect } from 'react';

import { getSetting, setSetting } from '../data/deviceSettings';
import { locateMe, type Fix } from '../location';

const KEY = 'first-map-locate';

/** Called when the first launch ends: the next map view asks for the location once. */
export function rememberFirstMapLocate(): void {
  setSetting(KEY, '1');
}

/** True once: whether this map view is the first one after the first launch (and forgets it). */
export function takeFirstMapLocate(get = getSetting, set = setSetting): boolean {
  if (get(KEY) !== '1') return false;
  set(KEY, '');
  return true;
}

/** On the map screen: the one location request of the first launch, then `onFound`. */
export function useFirstMapLocate(onFound: (fix: Fix) => void): void {
  useEffect(() => {
    if (!takeFirstMapLocate()) return;
    let live = true;
    locateMe().then(
      (r) => {
        if (!r.ok) return;
        setSetting('start-position', JSON.stringify({ lat: r.fix.lat, lon: r.fix.lon }));
        if (live) onFound(r.fix);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
