/**
 * How this hosted guest is reminded of their recovery kit now (hosted/pending.ts `guestKitLevel`):
 * read by the map's banner (strong), Settings and What's new (gentle and strong).
 */
import { useMemo } from 'react';

import { useMaybeData } from '../data/DataProvider';
import { useMaybeIdentityState } from '../identity/IdentityProvider';
import { useStorage } from '../storage/StorageProvider';
import { guestKitLevel, isHosted, oneStepSince } from './pending';

export function useGuestKitLevel(): 'none' | 'gentle' | 'strong' {
  const id = useMaybeIdentityState();
  const storage = useStorage();
  const data = useMaybeData();
  const repo = data?.repo ?? null;
  const version = data?.version ?? 0;
  const myPlaces = useMemo(() => (repo ? repo.queryPlaces({ source: 'mine', limit: 5000 }).length : 0), [repo, version]);
  if (id?.kind !== 'ready') return 'none';
  return guestKitLevel({ hosted: isHosted(storage.state.current), kitPending: id.kitPending, oneStepSince: oneStepSince(), myPlaces, now: Date.now() });
}
