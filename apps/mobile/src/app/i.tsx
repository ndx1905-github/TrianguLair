import { LinkOpener } from '../contacts/LinkOpener';

/** Deep link https://example.org/i#… (an invitation; any other kind of link goes where it belongs). */
export default function InvitationLinkRoute() {
  return <LinkOpener route="i" />;
}
