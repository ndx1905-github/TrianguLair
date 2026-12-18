/** My profile's first name, the default pseudonym offered in a community map (empty without one). */
import { useIdentity } from '../identity/IdentityProvider';

export function useProfileName(): string {
  const identity = useIdentity();
  return identity.state.kind === 'ready' ? identity.state.profile.name : '';
}
