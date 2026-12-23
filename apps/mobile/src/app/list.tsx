/**
 * /list: the former list of places. The map is the only view now: the address (links, bookmarks)
 * opens the map.
 */
import { Redirect } from 'expo-router';

export default function ListRedirect() {
  return <Redirect href="/" />;
}
