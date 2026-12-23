/**
 * Runs the take-over of suggestions sent without an account from this browser (carryOver.ts) once
 * the account is usable for contributing: identity ready, recovery kit saved (contributions need
 * it), a storage. Web only (the suggestions were kept by this browser). Nothing to show: the
 * suggestions then appear as mine on the map's screen.
 */
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { ready } from '@triangulair/crypto';
import { communityReady, newGuestTicket } from '@triangulair/sync';

import { useIdentity } from '../identity/IdentityProvider';
import { linkOrigin } from '../links/origin';
import { useStorage } from '../storage/StorageProvider';
import { useMaybeSync } from '../sync/SyncProvider';
import { deliver } from '../viewer/guest';
import { carryOver, hasGuestState } from './carryOver';

export function GuestCarryOver() {
  const identity = useIdentity();
  const storage = useStorage();
  const sync = useMaybeSync();
  const busy = useRef(false);
  const st = identity.state;
  const usable = Platform.OS === 'web' && st.kind === 'ready' && !st.kitPending && !!storage.state.current;
  const name = st.kind === 'ready' ? st.profile.name : '';
  const ctl = sync?.controller() ?? null;
  useEffect(() => {
    if (!usable || !ctl || busy.current || !hasGuestState()) return;
    busy.current = true;
    void (async () => {
      await ready();
      await communityReady();
      await carryOver(
        {
          subscribe: async (fragment) => {
            const r = await ctl.subscribeCommunity(fragment);
            if (r.status === 'error') throw new Error('community: not read');
            return r.status === 'gone' ? null : r.id;
          },
          info: (id) => {
            const svc = ctl.communityService()!;
            const l = svc.local(id)!;
            const s = svc.view(id);
            return { role: svc.roleIn(s, l), guests: s.guests, uuid: l.uuid, places: new Set(s.places.keys()) };
          },
          join: (id, pseudo) => ctl.joinCommunity(id, pseudo),
          joinRequestOf: (id) => ctl.communityService()!.joinRequestOf(id),
          claim: (id, toks) => ctl.communityEdit((svc) => svc.claimGuest(id, toks)),
          addPlace: (id, input) => void ctl.communityEdit((svc) => svc.addPlace(id, input)),
          review: (id, p, comment) => ctl.communityEdit((svc) => svc.review(id, p, { comment })),
          deliver: (guests, m) => deliver(guests, m, linkOrigin(), {}),
          newTicket: newGuestTicket,
        },
        { profileName: name },
      );
      await ctl.publishNow().catch(() => undefined);
    })()
      .catch((e: unknown) => console.warn('Could not take over the suggestions sent without an account', e))
      .finally(() => {
        busy.current = false;
      });
  }, [usable, ctl, name]);
  return null;
}
