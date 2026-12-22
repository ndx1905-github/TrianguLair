/** Runs the "Lire commentaire" → "⚠ Read before going" migration once on this device (warningMigration.ts). */
import { useEffect, useState } from 'react';

import { useData } from '../data/DataProvider';
import { getSetting, setSetting } from '../data/deviceSettings';
import { migrateWarningTags, type WarningMigration } from './warningMigration';

const KEY = 'warning-tag-migration';

export function useWarningMigration(): { done: WarningMigration | null; dismiss: () => void } {
  const { mutate } = useData();
  const [done, setDone] = useState<WarningMigration | null>(null);
  useEffect(() => {
    if (getSetting(KEY) === '1') return;
    try {
      const r = mutate((s) => migrateWarningTags(s));
      setSetting(KEY, '1');
      if (r.places > 0) setDone(r);
    } catch {
      // Tried again at the next launch.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { done, dismiss: () => setDone(null) };
}
