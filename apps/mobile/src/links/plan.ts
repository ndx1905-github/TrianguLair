/**
 * Where a link goes (pure, unit-tested): the decision of `useOpenLink`, without React. The hook
 * then does it (navigation, the secret store, the contacts service).
 */
import { communityPrefix, invitePrefix, linkName, listPrefix, returnPrefix, withName } from '../contacts/links';
import { classifyLink, type ClassifiedLink } from './classify';
import type { OpenNotice } from './notice';

/** Where my identity is: none yet (first launch), made but the first launch is not over, or ready. */
export type Setup = { kind: 'none' } | { kind: 'onboarding'; step: string } | { kind: 'ready' };

export type OpenPlan =
  /** Hand `pending` over in memory, then open `href`. */
  | { do: 'go'; href: string; pending?: string }
  /** First launch: keep the invitation in the secret store (PendingInvitation opens it later), then open `href`. */
  | { do: 'keep-invitation'; link: string; href: string }
  /** Open the answer with the contacts service, then its answers screen. */
  | { do: 'answer'; link: string }
  /** Give the new device's answer to the "Add a device" screen waiting for it. */
  | { do: 'device-request'; text: string }
  /** Show the public page of this file. */
  | { do: 'viewer'; fileUrl: string }
  | { do: 'notice'; notice: OpenNotice };

/** The canonical link at this device's address (the crypto package reads the fragment). */
export function canonicalLink(c: Extract<ClassifiedLink, { fragment: string }>): string {
  const prefix = c.kind === 'invitation' ? invitePrefix() : c.kind === 'return' ? returnPrefix() : c.kind === 'community' ? communityPrefix() : listPrefix();
  return prefix + c.fragment;
}

export function planOpen(text: string, setup: Setup): OpenPlan {
  const c = classifyLink(text);
  if (!c) return { do: 'notice', notice: { kind: 'no-link' } };
  const ready = setup.kind === 'ready';
  const setupFirst = (): OpenPlan => ({ do: 'notice', notice: { kind: 'setup-first', link: c.kind } });
  switch (c.kind) {
    case 'viewer':
    case 'public-file':
      return { do: 'viewer', fileUrl: c.fileUrl };
    case 'invitation': {
      // The sender's name hint travels with the link (contacts/links.ts `withName`).
      const link = withName(canonicalLink(c), linkName(text));
      if (ready) return { do: 'go', href: '/invite/received', pending: link };
      return { do: 'keep-invitation', link, href: setup.kind === 'onboarding' ? `/welcome/${setup.step}` : '/welcome/invitation' };
    }
    case 'return':
      return ready ? { do: 'answer', link: withName(canonicalLink(c), linkName(text)) } : setupFirst();
    case 'list':
      // Follow a list shows the link and waits for a tap before downloading anything (review L-07).
      return ready ? { do: 'go', href: '/lists/follow', pending: canonicalLink(c) } : setupFirst();
    case 'community':
      // A map link shows its preview after a tap; a join request opens on the creator's screen.
      return ready ? { do: 'go', href: '/community/open', pending: canonicalLink(c) } : setupFirst();
    case 'device':
      // Only a device without an identity can join; this one already has it.
      return setup.kind === 'none' ? { do: 'go', href: '/welcome/device?way=link', pending: c.text } : { do: 'notice', notice: { kind: 'device-here' } };
    case 'device-request':
      return ready ? { do: 'device-request', text: c.text } : { do: 'notice', notice: { kind: 'device-request-lost' } };
    case 'device-offer':
      return ready ? { do: 'go', href: '/devices/add?way=qr', pending: c.text } : { do: 'notice', notice: { kind: 'device-offer-here' } };
    case 'device-reply':
      return { do: 'notice', notice: { kind: 'device-reply' } };
  }
}
