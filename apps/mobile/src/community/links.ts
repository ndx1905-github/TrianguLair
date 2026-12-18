/** Community map links in the app: `https://<app>/c#<fragment>` (a map link or a join request). */
import { communityPrefix } from '../contacts/links';
import { classifyLink } from '../links/classify';

/** The fragment of the first community link in a text (a whole message is fine), or null. */
export function communityFragmentOf(text: string): string | null {
  const f = classifyLink(text);
  return f && f.kind === 'community' ? f.fragment : null;
}

/** The full link at this device's address. */
export function communityLink(fragment: string): string {
  return communityPrefix() + fragment;
}
