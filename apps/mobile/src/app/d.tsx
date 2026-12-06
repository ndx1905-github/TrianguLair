import { LinkOpener } from '../contacts/LinkOpener';

/**
 * Deep link `https://example.org/d#…` (adding a device, devices/channel.ts): the link to a new
 * device opens its "link + code" screen; the new device's answer goes to the "Add a device" screen
 * waiting for it. Neither carries a secret (the 6-word code never travels with the link).
 */
export default function DeviceLinkRoute() {
  return <LinkOpener route="d" />;
}
