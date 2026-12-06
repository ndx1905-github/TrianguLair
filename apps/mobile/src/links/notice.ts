/**
 * What "Open a link" says when a link cannot simply be opened (src/links/useOpenLink.ts). Every
 * case says what the link is and what to do with it; "no-link" is the only one that is an error
 * about the text itself.
 */
import type { LinkProblem } from '../contacts/problems';
import type { LinkKind } from './classify';

export type OpenNotice =
  /** No TrianguLair link in the text. */
  | { kind: 'no-link' }
  /** A friend's answer (or an invitation) that was recognized but did not work. */
  | { kind: 'problem'; link: LinkKind; problem: LinkProblem }
  /** The link to add a new device, opened on a device that already has my identity. */
  | { kind: 'device-here' }
  /** The new device's answer, with no "Add a device" screen waiting for it on this device. */
  | { kind: 'device-request-lost' }
  /** The new device's answer, handed to the "Add a device" screen of another tab of this browser. */
  | { kind: 'device-request-sent' }
  /** The QR code of a new device (TLDA1), here on a device without an identity. */
  | { kind: 'device-offer-here' }
  /** The QR code of the old device (TLDB1): scanned by the new device during "Add a device". */
  | { kind: 'device-reply' }
  /** A link that needs this app set up first (an answer, a list). */
  | { kind: 'setup-first'; link: LinkKind }
  /** The app is still opening (contacts, sync): try again in a moment. */
  | { kind: 'not-ready' };
