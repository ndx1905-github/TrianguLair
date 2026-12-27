/**
 * What waits for me in What's new, for the map's bell and the What's new row of Friends & lists
 * (whatsNew.ts `attentionCount`): entries to handle (seen or not), unseen friends' news, friend
 * requests, proposed translations of my comments, suggestions without an account and join requests
 * on the maps I created or moderate (read by sync passes in the background).
 */
import { useContacts } from '../contacts/ContactsProvider';
import { useMaybeData } from '../data/DataProvider';
import { guestTodoCount } from '../community/guestTodo';
import { pendingProposals, refusedProposals } from '../translation/suggestions';
import { useMaybeSync } from './SyncProvider';
import { useWaitingOffers } from '../hosted/HostOffers';
import { attentionCount } from './whatsNew';

export function useWhatsNewCount(): number {
  const sync = useMaybeSync();
  const svc = useContacts();
  const repo = useMaybeData()?.repo ?? null;
  const ctl = sync?.controller() ?? null;
  const proposals = ctl && repo ? pendingProposals(ctl.trSuggestions(), (place) => repo.getMySaveForPlace(place), refusedProposals()).length : 0;
  const guest = ctl ? guestTodoCount(ctl.communities(), (m) => ctl.pendingGuestSuggestions(m), (m) => ctl.pendingGuestJoins(m)) : 0;
  // A space a friend offers me (hosted/hostOffers.ts) waits there too.
  const offers = Object.keys(useWaitingOffers()).length;
  return attentionCount({ log: sync?.snapshot?.unseen ?? 0, friendRequests: (svc?.friendRequests().length ?? 0) + offers, proposals, guestSuggestions: guest });
}
