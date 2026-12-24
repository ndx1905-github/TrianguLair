/** The empty-account decision (emptyOffer.ts) from the app's state. */
import { useEffect, useMemo, useState } from 'react';

import { useMaybeData } from '../data/DataProvider';
import { useIdentity } from '../identity/IdentityProvider';
import { useStorage } from '../storage/StorageProvider';
import { useMaybeSync } from '../sync/SyncProvider';
import { emptyOffer, joinedAccount, passSettled, type EmptyOffer } from './emptyOffer';

/** Past this, a first pass that has not finished no longer holds the decision back. */
const WAIT_CAP_MS = 45_000;

export function useEmptyOffer(): EmptyOffer {
  const data = useMaybeData();
  const { state } = useIdentity();
  const storage = useStorage();
  const sync = useMaybeSync();
  const owner = state.kind === 'ready' ? state.record.owner : null;
  const myPlaces = useMemo(() => (data ? data.repo.queryPlaces({ source: 'mine', limit: 1 }).length : 0), [data, data?.version]);
  const [capped, setCapped] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setCapped(true), WAIT_CAP_MS);
    return () => clearTimeout(id);
  }, []);
  if (!data) return 'none';
  const snap = sync?.snapshot ?? null;
  return emptyOffer({
    myPlaces,
    joined: joinedAccount(owner),
    accountExisting: !!snap?.accountExisting,
    storageConnected: !!storage.state.current,
    firstPassDone: capped || passSettled(snap),
  });
}
