/**
 * Derived, memoized views of the repository for the screens. Everything is
 * recomputed when the data version changes (after an edit).
 */
import { useMemo } from 'react';
import { latinForms, type BBox, type PlaceSource } from '@triangulair/data';

import { readSignals } from '../closure/glue';
import { reviewState } from '../osmLink/useReview';
import { tagsByCategory } from '../pins/build';
import { existenceOf, needsVisit } from '../places/existence';
import { placeFacts, toAppTags, type AppTag, type PlaceFacts } from '../places/model';
import { useI18n } from '../i18n';
import { useNameDisplay } from '../places/useNames';
import { buildFriendTagIndex, type FriendTagIndex } from '../tags/friendTags';
import { foldText } from '../tags/text';
import { isShown, mineShown } from '../sync/friendsSelection';
import { useShownSelection } from '../sync/shownSelection';
import { selectionOwner } from '../sync/ownerName';
import { tagPath } from '../tags/tree';
import { useData } from './DataProvider';

export interface TagIndex {
  /** Active tags (not in the trash), by name. */
  tags: AppTag[];
  byId: Map<string, AppTag>;
}

export function useTags(): TagIndex {
  const { repo, version } = useData();
  const { locale } = useI18n();
  return useMemo(() => {
    // Shown in the app language; a sub-tag without its own color or icon takes its parent's.
    const tags = toAppTags(repo.tags().filter((t) => t.active), locale);
    return { tags, byId: new Map(tags.map((t) => [t.id, t])) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, version, locale]);
}

/** Friends' tags mapped to mine (manually or by name) or kept with their author's color. */
export function useFriendTags(): FriendTagIndex {
  const { repo, version } = useData();
  const { tags } = useTags();
  const { locale } = useI18n();
  return useMemo(
    () => buildFriendTagIndex(repo.friendTags(), tags, repo.tagMappings(), (id) => repo.getPerson(id)?.displayName || id, locale),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version, tags, locale],
  );
}

/**
 * Facts of a place by id (cached for the current data version). Friends' saves count only for the
 * friends shown ("Whose places": me, all friends, none or a selection); a place of nobody shown is
 * null (not displayed). With my places hidden, one of mine stays when a friend shown has it too.
 */
export function useFactsLookup(): (placeId: string, friends?: boolean) => PlaceFacts | null {
  const { repo, version } = useData();
  const { tags, byId } = useTags();
  const friendTags = useFriendTags();
  const { selection } = useShownSelection();
  const nameDisplay = useNameDisplay();
  return useMemo(() => {
    const cache = new Map<string, PlaceFacts | null>();
    const active = new Set(byId.keys());
    const names = new Map<string, string>();
    const nameOf = (id: string) => {
      let n = names.get(id);
      if (n === undefined) {
        n = foldText(repo.getPerson(id)?.displayName ?? '');
        names.set(id, n);
      }
      return n;
    };
    const byName = (a: string, b: string) => {
      const x = nameOf(a);
      const y = nameOf(b);
      return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
    };
    return (placeId: string, friends?: boolean) => {
      if (cache.has(placeId)) return cache.get(placeId)!;
      const place = repo.getPlace(placeId);
      let facts: PlaceFacts | null = null;
      if (place) {
        const mine = repo.getMySaveForPlace(placeId);
        const live = mine && mine.deletedAt === null ? mine : null;
        const others =
          friends === false && live
            ? []
            : repo.savesForPlace(placeId).filter((s) => s.ownerId !== repo.meId && s.sharing !== 'private' && s.deletedAt === null && isShown(selection, s.ownerId));
        if ((!live || !selection.me) && others.length === 0) {
          cache.set(placeId, null);
          return null;
        }
        const hasFriends = others.length > 0;
        // My places hidden ("Whose places" without me, e.g. "See on the map" from a community map):
        // a place that is also mine shows only what its sources say, never my name, tags or comment.
        const shownMine = mineShown(selection, live);
        facts = placeFacts(place, shownMine, hasFriends, active, nameDisplay);
        facts.friendCount = new Set(others.map((s) => selectionOwner(s.ownerId))).size;
        // "To check on site" (places/existence.ts): closed or gone, or not found and not seen open.
        const friendsSeenAt = Math.max(0, ...others.map((o) => o.seenOpenAt ?? 0));
        const existence = existenceOf({ place, signals: readSignals(place), notFound: reviewState().matches[placeId]?.kind === 'none', kept: reviewState().kept.includes(placeId), friendsSeenAt });
        if (needsVisit(existence)) facts.toCheck = true;
        // Temporarily closed: still on the map, with a "×" bubble (pins/pinSvg.ts).
        if (existence?.kind === 'temporarilyClosed') facts.tempClosed = true;
        // "Read before going", mine or a friend's I see: a "⚠" bubble on the pin.
        if (shownMine?.warning || others.some((o) => o.warning)) facts.warning = true;
        // A community map's contributors count as the map: one dot, one name.
        facts.friendIds = [...new Set(others.map((s) => selectionOwner(s.ownerId)))].sort(byName);
        if (!facts.mine) {
          // A friend's place takes my tags: through their tags (mapping, name), then its OSM category
          // (spec "Others' tags"); their other tags keep their author's color.
          const ft = friendTags.byPlace.get(placeId);
          const mapped = [...(ft?.mapped ?? []), ...tagsByCategory(facts.category, tags)].filter((id, i, all) => active.has(id) && all.indexOf(id) === i);
          const prices = others.map((s) => s.priceLevel).filter((x): x is NonNullable<typeof x> => x != null);
          const avg = prices.length ? (Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) as 1 | 2 | 3 | 4) : null;
          facts = { ...facts, tagIds: mapped, friendTags: ft?.unmapped ?? [], priceLevel: avg };
        }
        const words = [
          place.name,
          // Its Latin forms too (search finds "Mirmitzeli" and "Μιρμιτζέλι").
          facts.name,
          ...latinForms(place.name, place.osmTags),
          shownMine ? place.myName ?? '' : '',
          place.address ?? '',
          shownMine?.comment ?? '',
          ...others.map((s) => (s.commentVisibility !== 'private' ? s.comment : '')),
          ...facts.tagIds.map((id) => tagPath(id, byId)),
          ...(facts.friendTags ?? []).map((t) => t.name),
          ...(facts.info?.cuisine ?? []),
        ];
        facts.searchText = foldText(words.join(' '));
      }
      cache.set(placeId, facts);
      return facts;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, version, tags, byId, friendTags, selection, nameDisplay]);
}

/** Places in a viewport (Repository.mapPins), with their facts. */
export function useViewportFacts(bbox: BBox | null, source: PlaceSource = 'all'): PlaceFacts[] {
  const { repo, version } = useData();
  const lookup = useFactsLookup();
  const key = bbox ? bbox.map((n) => n.toFixed(5)).join(',') : '';
  return useMemo(() => {
    if (!bbox) return [];
    const out: PlaceFacts[] = [];
    for (const pin of repo.mapPins(bbox, source)) {
      const f = lookup(pin.id, pin.friends);
      if (f) out.push(f);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, version, key, source, lookup]);
}
