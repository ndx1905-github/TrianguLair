/**
 * Keeps the remembered filter valid: tags deleted since (or friends' tags no
 * longer received) are dropped, so the summary never shows a filter that
 * matches nothing and cannot be explained.
 */
import { useEffect } from 'react';

import { useFriendTags, useTags } from '../data/usePlaces';
import { useAppState } from '../state/AppState';
import { pruneUnknownTags } from './storage';

export function usePrunedFilter(): void {
  const { byId } = useTags();
  const friendTags = useFriendTags();
  const { filter, setFilter } = useAppState();
  useEffect(() => {
    // The filter holds friends' tags by group (one chip across friends: friendTagGroupKey).
    const keys = new Set<string>();
    for (const slot of friendTags.byPlace.values()) for (const u of slot.unmapped) {
      keys.add(u.group ?? u.key);
      if (u.parentGroup) keys.add(u.parentGroup);
    }
    const next = pruneUnknownTags(filter, new Set(byId.keys()), keys);
    if (next !== filter) setFilter(next);
  }, [byId, friendTags, filter, setFilter]);
}
