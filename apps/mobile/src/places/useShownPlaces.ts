/**
 * The places the current filters show, over all my places and my friends' (not only the visible
 * area): what the Filters panel's "Create a list with these N places…" and "Edit these N
 * places…" take. The map is the only view of my places: this selection replaces the former list's
 * "Select" mode.
 */
import { useMemo } from 'react';

import { useData } from '../data/DataProvider';
import { useFactsLookup, useTags } from '../data/usePlaces';
import { useI18n } from '../i18n';
import { useAppState } from '../state/AppState';
import { expandTagSelection, isFilterActive, matchPlace } from './filters';
import { shownIds, splitSelection, type SelectableRow } from './selection';

/** At most this many places are taken (as the map's own queries). */
export const SHOWN_LIMIT = 5000;

export interface ShownPlaces {
  /** Every place shown (mine and friends'), most recent first. */
  ids: string[];
  /** My saves among them: what a list, a community map or a bulk edit takes. */
  mine: string[];
  /** Friends' places among them (skipped by every action). */
  friends: number;
  nameOf: (placeId: string) => string;
}

export function useShownPlaces(): ShownPlaces {
  const tr = useI18n();
  const { repo, version } = useData();
  const { tags } = useTags();
  const lookup = useFactsLookup();
  const { filter } = useAppState();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hits = useMemo(() => repo.queryPlaces({ sort: 'recent', limit: SHOWN_LIMIT }), [repo, version]);
  return useMemo(() => {
    const ctx = { tagSet: expandTagSelection(filter.tagIds, tags), now: new Date(), ...(tr.region ? { country: tr.region } : {}) };
    const rows: SelectableRow[] = [];
    const names = new Map<string, string>();
    for (const hit of hits) {
      const facts = lookup(hit.id, hit.friendsCount > 0);
      if (!facts) continue;
      rows.push({ id: hit.id, mine: !!hit.mine, match: matchPlace(facts, filter, ctx) });
      names.set(hit.id, hit.name);
    }
    const ids = shownIds(rows, isFilterActive(filter));
    const split = splitSelection(new Set(ids), rows);
    return { ids, mine: split.mine, friends: split.friends, nameOf: (id: string) => names.get(id) ?? '' };
  }, [hits, lookup, filter, tags, tr.region]);
}
