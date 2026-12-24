/**
 * Who says what on a place card (user report on 0.9.0-beta.57: "I want the comments one after the
 * other at the top, together; and I see my comment twice"). Pure, unit-tested (cardComments.test.ts).
 *
 * - Everyone's comments together at the top (`CommentsSection`): mine first, then each friend's,
 *   then the community maps' contributors' (accepted suggestions without an account included), each
 *   under its author. The "N friends" block (`FriendsSection`) only says who saved it.
 * - **My own contributions to a community map are mine, never another person** (`myCommunityOwners`):
 *   my reviews there (my member key is my owner id, the same on all my devices), the suggestions I
 *   sent without an account and claimed since (guest.ts claims: they carry my key), and accepted
 *   suggestions this browser still holds the token of. Identical to my comment: shown once. Different
 *   (I changed my review in the map): one discreet line under my comment, "In the map “M”: …".
 * - **A community map is not a person**: its own save (name, tags) belongs to "Also in the map …" /
 *   the community section, never to the comments nor to "N friends".
 * - One entry per owner id: two contributors with the same (even one-letter) pseudonym stay two
 *   people only when their keys differ; one key is always one person.
 */
import type { SaveRecord } from '@triangulair/data';
import { communityMemberOwner, communityOfOwner, isCommunityId, type CommunityReview } from '@triangulair/sync';

export type CardSave = Pick<SaveRecord, 'id' | 'ownerId' | 'comment' | 'commentVisibility' | 'sharing' | 'deletedAt' | 'updatedAt'> & Partial<Pick<SaveRecord, 'warning'>>;

/** The owner id a review of map `mapId` gets in my cache (the same rule as `Communities.project`). */
export function reviewOwner(mapId: string, r: Pick<CommunityReview, 'member' | 'name' | 'guest' | 'claimedBy'>): string {
  return communityMemberOwner(mapId, r.claimedBy ?? (r.guest ? `${r.member}\nguest\n${r.name}` : r.member));
}

/**
 * The owner ids that are me in the community maps: my member key in each map (my reviews and my
 * claimed suggestions), and the accepted suggestions whose claim key this browser holds the token of.
 */
export function myCommunityOwners(
  me: string | null,
  maps: readonly { id: string; reviews: Iterable<Pick<CommunityReview, 'member' | 'name' | 'guest' | 'claimedBy' | 'gk'>> }[],
  browserClaimKeys: ReadonlySet<string> = new Set(),
): Set<string> {
  const out = new Set<string>();
  if (!me) return out;
  for (const m of maps) {
    out.add(communityMemberOwner(m.id, me));
    if (browserClaimKeys.size === 0) continue;
    for (const r of m.reviews) {
      if (r.guest && !r.claimedBy && r.gk && browserClaimKeys.has(r.gk)) out.add(reviewOwner(m.id, r));
    }
  }
  return out;
}

/** Others' saves of the place that I can see (not mine, not deleted, not private), most recent first. */
export function visibleForeignSaves<S extends CardSave>(saves: readonly S[], meId: string): S[] {
  return saves.filter((s) => s.ownerId !== meId && s.deletedAt === null && s.sharing !== 'private').sort((a, b) => b.updatedAt - a.updatedAt);
}

/** "N friends": real people other than me (friends, community contributors), one per owner; no map itself, none of my own contributions. */
export function cardPeople<S extends CardSave>(saves: readonly S[], meId: string, mine: ReadonlySet<string>): S[] {
  const seen = new Set<string>();
  return visibleForeignSaves(saves, meId).filter((s) => {
    if (isCommunityId(s.ownerId) || mine.has(s.ownerId) || seen.has(s.ownerId)) return false;
    seen.add(s.ownerId);
    return true;
  });
}

const visibleText = (s: CardSave) => (s.commentVisibility !== 'private' ? s.comment.trim() : '');
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

export interface CardComments<S extends CardSave> {
  /** My review in a map that differs from my comment (map id, save, text), one per map and text. */
  mineInMaps: { map: string; save: S; text: string }[];
  /** Friends', then community contributors' comments (a warning first), each once. */
  others: { save: S; text: string; community: boolean }[];
}

/**
 * The comments at the top of the card. `keep` (optional) keeps a save without a comment (a friend's
 * tags on a friend's place still get a block).
 */
export function cardComments<S extends CardSave>(input: { saves: readonly S[]; meId: string; mine: ReadonlySet<string>; myComment: string; keep?: (s: S) => boolean }): CardComments<S> {
  const { saves, meId, mine, myComment } = input;
  const mineInMaps: CardComments<S>['mineInMaps'] = [];
  const others: CardComments<S>['others'] = [];
  const seen = new Set<string>();
  for (const s of visibleForeignSaves(saves, meId)) {
    if (isCommunityId(s.ownerId)) continue; // the map itself: not a person
    const text = visibleText(s);
    if (mine.has(s.ownerId)) {
      const map = communityOfOwner(s.ownerId)!;
      if (text && !same(text, myComment) && !mineInMaps.some((x) => x.map === map && same(x.text, text))) mineInMaps.push({ map, save: s, text });
      continue;
    }
    if (seen.has(s.ownerId)) continue;
    seen.add(s.ownerId);
    if (!text && !input.keep?.(s)) continue;
    others.push({ save: s, text, community: !!communityOfOwner(s.ownerId) });
  }
  // Warnings first, then friends before community contributors (a stable sort keeps the most recent first otherwise).
  others.sort((a, b) => Number(!!b.save.warning && !!b.text) - Number(!!a.save.warning && !!a.text) || Number(a.community) - Number(b.community));
  return { mineInMaps, others };
}
