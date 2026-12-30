/**
 * What waits for me in What's new, for the map's bell and the What's new row of Friends & lists
 * (whatsNew.ts `attentionCount`): entries to handle (seen or not), unseen friends' news, friend
 * requests, proposed translations of my comments, suggestions without an account and join requests
 * on the maps I created or moderate (read by sync passes in the background), and my places marked
 * personal to check (once), « Vérifiez votre phrase de récupération » while the kit is not checked,
 * and a hosted guest's « Enregistrez votre phrase de récupération » while it is not saved.
 */
import { useContacts } from '../contacts/ContactsProvider';
import { useMaybeData } from '../data/DataProvider';
import { guestTodoCount } from '../community/guestTodo';
import { pendingProposals, refusedProposals } from '../translation/suggestions';
import { useMaybeSync } from './SyncProvider';
import { useWaitingOffers } from '../hosted/HostOffers';
import { attentionCount } from './whatsNew';
import { usePersonalTodo } from '../osmLink/usePersonalTodo';
import { useMaybeIdentityState } from '../identity/IdentityProvider';
import { useGuestKitLevel } from '../hosted/useGuestKitLevel';

export function useWhatsNewCount(): number {
  const sync = useMaybeSync();
  const svc = useContacts();
  const repo = useMaybeData()?.repo ?? null;
  const ctl = sync?.controller() ?? null;
  const proposals = ctl && repo ? pendingProposals(ctl.trSuggestions(), (place) => repo.getMySaveForPlace(place), refusedProposals()).length : 0;
  const guest = ctl ? guestTodoCount(ctl.communities(), (m) => ctl.pendingGuestSuggestions(m), (m) => ctl.pendingGuestJoins(m)) : 0;
  // A space a friend offers me (hosted/hostOffers.ts) waits there too.
  const offers = Object.keys(useWaitingOffers()).length;
  // « N lieux marqués personnels à vérifier » (osmLink/personal.ts), once.
  const personal = usePersonalTodo().count;
  const id = useMaybeIdentityState();
  const kitCheck = id?.kind === 'ready' && id.kitUnverified;
  const kitSave = useGuestKitLevel() !== 'none';
  return attentionCount({ log: sync?.snapshot?.unseen ?? 0, friendRequests: (svc?.friendRequests().length ?? 0) + offers, proposals, guestSuggestions: guest, personal, kitCheck, kitSave });
}
