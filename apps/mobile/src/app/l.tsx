import { LinkOpener } from '../contacts/LinkOpener';

/**
 * Deep link `https://example.org/l#…` (a list link, T-212; also `triangulair://l#…`). The
 * fragment holds the list key of a link-only list: handed to "Follow a list" in memory (never as
 * a query parameter, never sent anywhere), where the preview waits for a tap (review L-07).
 */
export default function ListLinkRoute() {
  return <LinkOpener route="l" />;
}
