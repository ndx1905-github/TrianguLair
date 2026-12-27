/**
 * What's new's « N lieux marqués personnels à vérifier » (osmLink/personal.ts): how many of my
 * places marked "Not on OpenStreetMap" in a review before 0.9.0-beta.64 are still undecided, 0
 * once the item is ignored (a setting that follows the account) or none is left.
 */
import { useMemo, useState } from 'react';

import { useMaybeData } from '../data/DataProvider';
import { getSetting, setSetting } from '../data/deviceSettings';
import { PERSONAL_REVIEW_DISMISSED, personalRows, personalTodoCount } from './personal';

export function usePersonalTodo(): { count: number; dismiss: () => void } {
  const data = useMaybeData();
  const [dismissed, setDismissed] = useState(() => getSetting(PERSONAL_REVIEW_DISMISSED) === '1');
  const rows = useMemo(() => (data ? personalRows(data.repo, () => null) : []), [data?.repo, data?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    count: personalTodoCount(rows, dismissed || getSetting(PERSONAL_REVIEW_DISMISSED) === '1'),
    dismiss: () => {
      setSetting(PERSONAL_REVIEW_DISMISSED, '1');
      setDismissed(true);
    },
  };
}
