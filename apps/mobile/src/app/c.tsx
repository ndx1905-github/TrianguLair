import { LinkOpener } from '../contacts/LinkOpener';

/**
 * Deep link `https://example.org/c#…` (a community map link or a contribution request; also
 * `triangulair://c#…`). The fragment holds the map key: handed to the community map screen in
 * memory (never as a query parameter, never sent anywhere), where a map's preview waits for a tap.
 */
export default function CommunityLinkRoute() {
  return <LinkOpener route="c" />;
}
