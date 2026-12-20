/**
 * "Whose places" as the screens apply it: the remembered selection (friendsSelection.ts), made
 * effective for the people in my cache now. A selection that would show nobody shows everyone, and
 * is forgotten (`effectiveSelection`): an empty selection is no filter.
 */
import { useEffect, useMemo } from 'react';

import { useData } from '../data/DataProvider';
import { effectiveSelection, sameSelection, setSelection, useFriendsSelection, type FriendsSelection } from './friendsSelection';

export interface FollowedPerson {
  id: string;
  name: string;
  avatar: string | null;
  places: number;
}

/** People whose places are in my cache or whom I follow, with their number of places. */
export function useFollowed(): FollowedPerson[] {
  const { repo, version } = useData();
  return useMemo(() => {
    try {
      return repo.db
        .all<{ id: string; name: string; avatar: string | null; n: number }>(
          `SELECT p.id, p.display_name AS name, p.avatar, count(s.id) AS n FROM people p
             LEFT JOIN saves s ON s.owner_id = p.id AND s.deleted_at IS NULL AND s.sharing <> 'private'
            WHERE p.is_me = 0 AND p.id NOT LIKE 'community:%~%' GROUP BY p.id HAVING max(p.i_follow) = 1 OR count(s.id) > 0 ORDER BY p.display_name, p.id`,
        )
        .map((r) => ({ id: r.id, name: r.name, avatar: r.avatar, places: r.n }));
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, version]);
}

/** The selection the map and the list apply (see the module comment), with the people it is about. */
export function useShownSelection(): { selection: FriendsSelection; people: FollowedPerson[]; everyone: string[] } {
  const people = useFollowed();
  const stored = useFriendsSelection();
  const everyone = useMemo(() => people.map((p) => p.id), [people]);
  const selection = useMemo(() => {
    const e = effectiveSelection(stored, everyone);
    return sameSelection(e, stored) ? stored : e;
  }, [stored, everyone]);
  useEffect(() => {
    // Forget a selection that shows nobody: it would come back by itself when its people get places again.
    if (selection !== stored) setSelection(selection);
  }, [selection, stored]);
  return { selection, people, everyone };
}
