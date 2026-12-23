/**
 * Runs the revert of the beta.46 "Lire commentaire" migration (warningRevert.ts) when my data
 * loads and after each change (a device still on beta.46 may sync its migration later). Read-only
 * unless there is something to undo. The device that did it shows one line, "The tag … was restored".
 */
import { useEffect, useState } from 'react';
import { planWarningRevert } from '@triangulair/data';

import { useData } from '../data/DataProvider';
import { MIGRATION_SINCE, isWarningTagName, runWarningRevert } from './warningRevert';

export function useWarningRevert(): { restored: string | null; dismiss: () => void } {
  const { store, version, mutate } = useData();
  const [restored, setRestored] = useState<string | null>(null);
  useEffect(() => {
    try {
      if (planWarningRevert(store.doc, isWarningTagName, MIGRATION_SINCE).tags.length === 0) return;
      const r = mutate((s) => runWarningRevert(s));
      if (r?.tags[0]) setRestored(r.tags[0]);
    } catch {
      // Tried again at the next change or launch.
    }
  }, [store, version, mutate]);
  return { restored, dismiss: () => setRestored(null) };
}
