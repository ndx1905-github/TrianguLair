/**
 * A friend's place, shown like mine and added to mine (spec "Friends' places"). Pure, unit-tested.
 *
 * - Labels: "Lieu · Chez Alex" under the name, "Commentaire d'Alex" over their comment (French
 *   elides "de" before a vowel or a mute h).
 * - "Add to my places" copies what the friend shared, as mine:
 *   - the place itself (name as they published it: their own name for it, if they gave one;
 *     position; its OpenStreetMap link), by saving the cached place;
 *   - their comment, quoted and signed (“…” — Alex; several friends: one paragraph each), and kept
 *     "Only me": they are their words, which I did not write and they shared with me only; I can
 *     edit it, and make it visible, like any comment of mine;
 *   - their tags, as mine: a tag of mine with the same name (and the same parent when their tree
 *     says one, or the tag I already mapped theirs to) is used; a missing one is created with
 *     their colour and icon, under a parent of mine of the same name (created too when missing);
 *   - their rating and price level (the most recent friend who gave one);
 *   - their shared photos, copied as mine and "Only me" (`copyFriendPhotos`, after the save: they
 *     are downloaded, then stored like a photo I add); their private photos never reached me.
 *   Their status ("Tried", "Favourite") is theirs, not copied. Website, phone and opening hours are
 *   the place's OpenStreetMap data: already the same for both of us.
 */
import type { FriendTagRow, PriceLevel, Rating, SaveRecord, TagMappingRecord } from '@triangulair/data';

import type { AppTag } from './model';
import { friendTagGroupKey, normalizeTagName, resolveFriendTag } from '../tags/friendTags';
import { isIconName, UNTAGGED_COLOR } from '../theme/tags';

type T = (key: string, params?: Record<string, string | number>) => string;

const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

/** Whether French elides "de" before this name ("d'Alex", "d'Hugo", but "de Sam"). */
export function elidesDe(name: string): boolean {
  return /^[aeiouyhàâäéèêëîïôöûüœæ]/i.test(name.trim());
}

/** "Commentaire d'Alex" / "Commentaire de Sam" / "Alex's comment". */
export function friendCommentLabel(name: string, t: T, locale: string): string {
  return t(locale.startsWith('fr') && elidesDe(name) ? 'card.friendCommentElided' : 'card.friendComment', { name });
}

/**
 * The colour of a friend's tag chip: the one its author gave it, else that of the tag of mine it maps
 * to (same name, or my mapping), else the untagged grey.
 */
export function friendTagColor(
  tag: { name: string; color?: string | null; parent?: string | null },
  personId: string,
  myTags: readonly AppTag[],
  mappings: readonly TagMappingRecord[],
): string {
  if (tag.color && COLOR_RE.test(tag.color)) return tag.color;
  const hit = resolveFriendTag(personId, tag.name, myTags, mappings, tag.parent ?? null);
  return (hit && myTags.find((t) => t.id === hit.tagId)?.color) || UNTAGGED_COLOR;
}

/** One friend's save of the place, with their tags as received. */
export interface FriendSaveInput {
  save: SaveRecord;
  /** Display name ("Alex"). */
  name: string;
  tags: readonly Pick<FriendTagRow, 'name' | 'color' | 'icon' | 'parent'>[];
}

/** A tag to create (its parent first when that is missing too). */
export interface TagToCreate {
  /** Local reference, for children created in the same plan. */
  ref: string;
  name: string;
  /** One of my tags, or `ref` of a tag created before it in the plan. */
  parent: { tagId: string } | { ref: string } | null;
  color: string | null;
  icon: string | null;
}

export interface AddFromFriendsPlan {
  comment: string;
  commentVisibility: 'private';
  /** The language of the comment, when it is one friend's, in one language. */
  commentLang: string | null;
  rating: Rating | null;
  priceLevel: PriceLevel | null;
  /** In order: tags of mine (`tagId`) and tags to create (`ref`); the first is the main tag. */
  tags: ({ tagId: string } | { ref: string })[];
  create: TagToCreate[];
}

/**
 * What "Add to my places" copies from these friends' saves (most recent first). `categoryTagIds`:
 * my tags linked to the place's OpenStreetMap category (what a plain add gives it), added after
 * theirs.
 */
export function planAddFromFriends(
  friends: readonly FriendSaveInput[],
  myTags: readonly AppTag[],
  mappings: readonly TagMappingRecord[],
  categoryTagIds: readonly string[] = [],
): AddFromFriendsPlan {
  const sorted = [...friends].sort((a, b) => b.save.updatedAt - a.save.updatedAt);
  const quoted = sorted
    .map((f) => ({ f, text: f.save.commentVisibility !== 'private' ? f.save.comment.trim() : '' }))
    .filter((x) => x.text);
  const comment = quoted.map(({ f, text }) => `“${text}” — ${f.name}`).join('\n\n');
  const rating = sorted.find((f) => f.save.rating !== null)?.save.rating ?? null;
  const priceLevel = sorted.find((f) => f.save.priceLevel !== null)?.save.priceLevel ?? null;

  const out: AddFromFriendsPlan['tags'] = [];
  const create: TagToCreate[] = [];
  const seen = new Set<string>();
  const push = (x: { tagId: string } | { ref: string }) => {
    const k = 'tagId' in x ? `t:${x.tagId}` : `r:${x.ref}`;
    if (!seen.has(k)) out.push(x);
    seen.add(k);
  };
  // Created in this plan, by normalized name under a normalized parent (so two friends' "Thai" make one).
  const created = new Map<string, string>();
  const newTag = (name: string, parent: TagToCreate['parent'], color: string | null, icon: string | null): { ref: string } => {
    const pk = parent ? ('tagId' in parent ? parent.tagId : parent.ref) : '';
    const key = `${pk}\n${normalizeTagName(name)}`;
    const had = created.get(key);
    if (had) return { ref: had };
    const ref = `new${create.length + 1}`;
    create.push({ ref, name: name.trim(), parent, color: color && COLOR_RE.test(color) ? color : null, icon: isIconName(icon) ? icon : null });
    created.set(key, ref);
    return { ref };
  };
  // The most recent friend's spelling; the first colour and icon any friend gave the same tag.
  const look = new Map<string, { color: string | null; icon: string | null }>();
  for (const f of sorted) {
    for (const tag of f.tags) {
      const g = friendTagGroupKey(tag.name, tag.parent ?? null);
      const l = look.get(g) ?? { color: null, icon: null };
      look.set(g, { color: l.color ?? (tag.color && COLOR_RE.test(tag.color) ? tag.color : null), icon: l.icon ?? (isIconName(tag.icon) ? tag.icon : null) });
    }
  }
  const done = new Set<string>();
  for (const f of sorted) {
    for (const tag of f.tags) {
      const g = friendTagGroupKey(tag.name, tag.parent ?? null);
      if (done.has(g) || !tag.name.trim()) continue;
      done.add(g);
      const { color, icon } = look.get(g)!;
      const hit = resolveFriendTag(f.save.ownerId, tag.name, myTags, mappings, tag.parent ?? null);
      if (hit) {
        push({ tagId: hit.tagId });
        continue;
      }
      let parent: TagToCreate['parent'] = null;
      if (tag.parent?.trim()) {
        const up = resolveFriendTag(f.save.ownerId, tag.parent, myTags, mappings);
        // A missing parent takes the colour and icon of its first sub-tag.
        parent = up ? { tagId: up.tagId } : newTag(tag.parent, null, color, icon);
      }
      push(newTag(tag.name, parent, color, icon));
    }
  }
  for (const id of categoryTagIds) push({ tagId: id });
  const lang = quoted.length === 1 ? (quoted[0]!.f.save.commentLang ?? null) : null;
  return { comment, commentVisibility: 'private', commentLang: lang, rating, priceLevel, tags: out, create };
}

/** Creates the plan's missing tags (`createTag` of the store) and returns the place's tag ids, in order. */
export function createPlannedTags(
  plan: Pick<AddFromFriendsPlan, 'tags' | 'create'>,
  createTag: (input: { name: string; parentId?: string | null; color?: string | null; icon?: string | null }) => string,
): string[] {
  const ids = new Map<string, string>();
  for (const c of plan.create) {
    const parentId = c.parent ? ('tagId' in c.parent ? c.parent.tagId : (ids.get(c.parent.ref) ?? null)) : null;
    ids.set(c.ref, createTag({ name: c.name, parentId, ...(c.color ? { color: c.color } : {}), ...(c.icon ? { icon: c.icon } : {}) }));
  }
  return plan.tags.map((x) => ('tagId' in x ? x.tagId : ids.get(x.ref)!)).filter(Boolean);
}

/** The photo service calls `copyFriendPhotos` needs. */
export interface PhotoCopier {
  full(mediaId: string): Promise<{ bytes: Uint8Array } | null>;
  thumbnail(mediaId: string): Promise<{ bytes: Uint8Array } | null>;
  add(placeId: string, input: { full: Uint8Array; thumb: Uint8Array; width: number; height: number }, opts: { private?: boolean; createdAt?: number }): string;
}

/**
 * Copies friends' shared photos to my save of the place, "Only me" (downloaded, then stored like a
 * photo I add). Returns how many were copied and how many could not be (offline, gone, refused).
 */
export async function copyFriendPhotos(
  svc: PhotoCopier,
  placeId: string,
  photos: readonly { id: string; width: number | null; height: number | null; createdAt: number }[],
  run: <R>(fn: () => R) => R = (fn) => fn(),
): Promise<{ copied: number; failed: number }> {
  let copied = 0;
  let failed = 0;
  for (const p of photos) {
    try {
      const [full, thumb] = await Promise.all([svc.full(p.id), svc.thumbnail(p.id)]);
      if (!full || !thumb || !p.width || !p.height) throw new Error('not available');
      run(() => svc.add(placeId, { full: full.bytes, thumb: thumb.bytes, width: p.width!, height: p.height! }, { private: true, createdAt: p.createdAt }));
      copied++;
    } catch {
      failed++;
    }
  }
  return { copied, failed };
}
