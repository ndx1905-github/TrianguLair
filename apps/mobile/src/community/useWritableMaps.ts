/** The community maps I can add places to (I created them, moderate them or contribute to them). */
import { useMemo } from 'react';

import { WRITER_ROLES } from '../components/MyPlaceInMaps';
import { useData } from '../data/DataProvider';
import { useMaybeSync } from '../sync/SyncProvider';

export function useWritableMaps() {
  const sync = useMaybeSync();
  const { version } = useData();
  const ctl = sync?.controller() ?? null;
  return useMemo(() => (ctl ? ctl.communities().filter((m) => !m.hidden && !m.gone && WRITER_ROLES.has(m.role)) : []), [ctl, version, sync?.snapshot]); // eslint-disable-line react-hooks/exhaustive-deps
}
