/**
 * The places of mine a filter shows, over all of them (not only the visible area), and
 * the filter summary over them: the own filters of Settings › Advanced › "Edit several places"
 * (bulk actions) and of the list editor ("Add the places these filters show"). The map's Filters
 * panel only filters what the map displays.
 */
import { useMemo } from 'react';

import { useData } from '../data/DataProvider';
import { useFactsLookup, useTags } from '../data/usePlaces';
import type { PlaceFacts } from './model';
import { useI18n } from '../i18n';
import { expandTagSelection, isFilterActive, matchPlace, summarize, type FilterState, type FilterSummary } from './filters';
import { shownIds, splitSelection, type SelectableRow } from './selection';

/** At most this many places are taken (as the map's own queries). */
export const SHOWN_LIMIT = 5000;

export interface ShownPlaces {
  /** Every place shown (mine only: friends' places are never edited), most recent first. */
  ids: string[];
  /** My saves among them: what a list, a community map or a bulk edit takes. */
  mine: string[];
  /** Friends' places among them (skipped by every action). */
  friends: number;
  nameOf: (placeId: string) => string;
  /** The filter summary over all those places (the FilterBar's chips and counts). */
  summary: FilterSummary;
}

export function useShownPlaces(filter: FilterState): ShownPlaces {
  const tr = useI18n();
  const { repo, version } = useData();
  const { tags } = useTags();
  const lookup = useFactsLookup();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hits = useMemo(() => repo.queryPlaces({ source: 'mine', sort: 'recent', limit: SHOWN_LIMIT }), [repo, version]);
  return useMemo(() => {
    const now = new Date();
    const ctx = { tagSet: expandTagSelection(filter.tagIds, tags), now, ...(tr.region ? { country: tr.region } : {}) };
    const rows: SelectableRow[] = [];
    const names = new Map<string, string>();
    const all: PlaceFacts[] = [];
    for (const hit of hits) {
      const facts = lookup(hit.id, hit.friendsCount > 0);
      if (!facts) continue;
      all.push(facts);
      rows.push({ id: hit.id, mine: !!hit.mine, match: matchPlace(facts, filter, ctx) });
      names.set(hit.id, hit.name);
    }
    const ids = shownIds(rows, isFilterActive(filter));
    const split = splitSelection(new Set(ids), rows);
    return { ids, mine: split.mine, friends: split.friends, nameOf: (id: string) => names.get(id) ?? '', summary: summarize(all, filter, tags, now, tr.region) };
  }, [hits, lookup, filter, tags, tr.region]);
}
