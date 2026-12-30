/**
 * Checking an invitation link before any identity exists (first launch, "I received an invitation
 * link"): parse it, read the inviter's index only at the link's address, and check that it lists
 * the link. No key of mine is needed, so the welcome screen can say right away whether the link
 * works; the answer is made once my keys exist (ContactsService.openInvitation runs the same checks
 * again, then answerInvitation).
 *
 * It also reads what the link carries next to the inviter's index (`invites/<id>.host.bin`): a
 * space on the inviter's server, pre-accepted (one-step hosted invitations), the first name the
 * inviter typed for me, or that the link was already used.
 */
import { HttpsReadOnlyAdapter, type StorageAdapter } from '@triangulair/storage';
import { checkInvitationIndex, parseInvitationLink } from '@triangulair/crypto';
import { inviteHostPath, listsReady, openInviteHostFile, type InviteHostFile } from '@triangulair/sync';

import { findLink, LinkKindError } from './links';
import { fetchVerifiedIndex } from './port';

export const defaultReadAdapter = (location: string): StorageAdapter => new HttpsReadOnlyAdapter({ baseUrl: location });

export interface CheckedLink {
  link: string;
  owner: string;
  expires: number;
  /** What the link carries on the inviter's server (none: today's invitation). */
  host?: InviteHostFile;
}

export async function checkInvitationText(text: string, opts: { readAdapter?: (location: string) => StorageAdapter; now?: Date } = {}): Promise<CheckedLink> {
  const f = findLink(text);
  if (!f || f.kind !== 'invitation') throw new LinkKindError(f?.kind ?? null, 'invitation');
  const received = parseInvitationLink(f.link, opts.now ? { now: opts.now } : {});
  const index = await fetchVerifiedIndex(opts.readAdapter ?? defaultReadAdapter, received.location, received.owner);
  checkInvitationIndex(received, index, opts.now ? { now: opts.now } : {});
  let host: InviteHostFile | undefined;
  try {
    const file = await (opts.readAdapter ?? defaultReadAdapter)(received.location).get(inviteHostPath(received.id), { maxBytes: 4096 });
    if (file) {
      await listsReady();
      host = openInviteHostFile(file.data, received.keyPair);
    }
  } catch {
    // None, or unreadable: today's invitation.
  }
  return { link: f.link, owner: received.owner, expires: Date.parse(received.expires), ...(host && { host }) };
}
