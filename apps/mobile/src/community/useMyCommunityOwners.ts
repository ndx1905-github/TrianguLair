/** The owner ids that are me in the community maps I follow (places/cardComments.ts `myCommunityOwners`). */
import { useMemo } from 'react';
import { guestClaimKey } from '@triangulair/sync';

import { useData } from '../data/DataProvider';
import { useMaybeSync } from '../sync/SyncProvider';
import { myCommunityOwners } from '../places/cardComments';
import { guestState } from '../viewer/guest';

/** Claim keys of the suggestions this browser sent without an account and still keeps (web only). */
function browserClaimKeys(): Set<string> {
  const out = new Set<string>();
  try {
    for (const m of guestState()?.maps ?? []) for (const tok of [...m.approved.map((x) => x.tok), ...m.pending.map((k) => k.tok)]) out.add(guestClaimKey(tok));
  } catch {
    // no browser storage, or libsodium not ready yet: only my member key counts
  }
  return out;
}

export function useMyCommunityOwners(): ReadonlySet<string> {
  const sync = useMaybeSync();
  const { version } = useData();
  const ctl = sync?.controller() ?? null;
  return useMemo(() => {
    const svc = ctl?.communityService() ?? null;
    if (!ctl || !svc) return new Set<string>();
    const keys = browserClaimKeys();
    const maps = ctl.communities().map((m) => ({
      id: m.id,
      reviews: keys.size === 0 ? [] : (() => {
        try {
          return [...svc.view(m.id).places.values()].flatMap((p) => p.reviews);
        } catch {
          return [];
        }
      })(),
    }));
    try {
      return myCommunityOwners(ctl.owner(), maps, keys);
    } catch {
      return new Set<string>(); // libsodium not ready yet
    }
  }, [ctl, version, sync?.snapshot]); // eslint-disable-line react-hooks/exhaustive-deps
}
