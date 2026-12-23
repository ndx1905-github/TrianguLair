/**
 * What waits for me in What's new, for the map's bell and the What's new row of Friends & lists
 * (whatsNew.ts `attentionCount`): entries to handle (seen or not), unseen friends' news, friend
 * requests, proposed translations of my comments, suggestions without an account on my maps.
 */
import { useContacts } from '../contacts/ContactsProvider';
import { useMaybeData } from '../data/DataProvider';
import { pendingProposals, refusedProposals } from '../translation/suggestions';
import { useMaybeSync } from './SyncProvider';
import { attentionCount } from './whatsNew';

export function useWhatsNewCount(): number {
  const sync = useMaybeSync();
  const svc = useContacts();
  const repo = useMaybeData()?.repo ?? null;
  const ctl = sync?.controller() ?? null;
  const proposals = ctl && repo ? pendingProposals(ctl.trSuggestions(), (place) => repo.getMySaveForPlace(place), refusedProposals()).length : 0;
  const guest = ctl ? ctl.communities().reduce((sum, m) => sum + ctl.pendingGuestSuggestions(m.id).length, 0) : 0;
  return attentionCount({ log: sync?.snapshot?.unseen ?? 0, friendRequests: svc?.friendRequests().length ?? 0, proposals, guestSuggestions: guest });
}
