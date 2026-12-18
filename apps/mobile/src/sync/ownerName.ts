/**
 * The name shown for the owner of a save in my cache: a friend (their name), a list followed by
 * link ("List “…”"), a community map ("Map “…”") or one of its contributors ("Alice · Map name",
 * their pseudonym). One rule for the card, the comments, "Whose places" and the pins' labels.
 */
import type { Repository } from '@triangulair/data';
import { communityOfOwner, isCommunityId, isCommunityMemberOwner, isFollowId } from '@triangulair/sync';

type T = (k: string, p?: Record<string, string | number>) => string;

export function ownerName(repo: Pick<Repository, 'getPerson'>, id: string, t: T): string {
  const name = repo.getPerson(id)?.displayName ?? '';
  if (isFollowId(id)) return t('sharing.asSource', { name: name || t('sharing.unnamed') });
  if (isCommunityMemberOwner(id)) {
    const map = repo.getPerson(communityOfOwner(id)!)?.displayName || t('community.unnamed');
    return t('community.memberOf', { name: name || t('community.member.noName'), map });
  }
  if (isCommunityId(id)) return t('community.asSource', { name: name || t('community.unnamed') });
  return name || t('card.aFriend');
}

/** The entry of "Whose places" an owner belongs to: a contributor of a community map counts as the map. */
export function selectionOwner(id: string): string {
  return communityOfOwner(id) ?? id;
}
