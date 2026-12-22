/**
 * Everyone's comments, together at the top of the card (right under the name): mine first, then
 * each friend who saved the place, most recent first, each under its author ("My comment",
 * "Commentaire d'Alex", with their colour dot) and their rating ("★ 4"). The same on my places and
 * on friends' places: on mine, my friends' comments on the same place are here too.
 *
 * A long comment is folded to a few lines, with "Show more". A friend's private comment never
 * reaches me, and one they marked private on their save is not shown. A friend's comment shows in
 * my language when they wrote a version in it, and can be translated on this device otherwise
 * (`CommentText`).
 *
 * "⚠ Read before going" (the save's `warning`, mine or a friend's): that comment comes first,
 * highlighted (warning border and tint, never folded) under "⚠ Read before going".
 *
 * `friendTags` (a friend's place saved by several friends): each friend's tags under their comment,
 * in their colours and with their path ("Restaurant › Thaï"), so whose tag is whose stays clear. A
 * friend with tags or a rating but no comment still gets a block then.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ownerName } from '../sync/ownerName';

import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { friendCommentLabel, friendTagColor } from '../places/friendCard';
import { useTags } from '../data/usePlaces';
import { RatingBadge } from './RatingStars';
import { useFriendColors } from '../sync/friendColors';
import { FriendDot } from '../sync/FriendsPicker';
import { friendSavesOf } from '../sync/FriendsSection';
import { CommentText, langProps } from '../translation/CommentText';
import { friendTagPath } from '../tags/friendTags';
import { Pill } from './ui';

/** Comments longer than this are folded (to FOLDED_LINES lines) until "Show more". */
export const FOLD_CHARS = 280;
const FOLDED_LINES = 5;

export function CommentsSection({
  placeId,
  myComment,
  myLang = null,
  myWarning = false,
  friendTags = false,
}: {
  placeId: string;
  myComment: string;
  myLang?: string | null;
  /** My "Read before going". */
  myWarning?: boolean;
  friendTags?: boolean;
}) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const { repo, version } = useData();
  const colorOf = useFriendColors();
  const { tags: myTags } = useTags();
  const tagsBySave = useMemo(() => {
    const m = new Map<string, { name: string; parent?: string | null; color: string | null; personId: string }[]>();
    if (!friendTags) return m;
    for (const r of repo.friendTags()) {
      if (r.placeId !== placeId) continue;
      const list = m.get(r.saveId) ?? [];
      list.push(r);
      m.set(r.saveId, list);
    }
    return m;
  }, [repo, placeId, version, friendTags]);
  const friends = useMemo(
    () =>
      friendSavesOf(repo.savesForPlace(placeId), repo.meId)
        .map((s) => ({ s, text: s.commentVisibility !== 'private' ? s.comment.trim() : '', tags: tagsBySave.get(s.id) ?? [] }))
        .filter((x) => x.text || x.s.rating !== null || x.tags.length > 0)
        // Warnings first (a stable sort keeps the most recent first otherwise).
        .sort((a, b) => Number(!!b.s.warning && !!b.text) - Number(!!a.s.warning && !!a.text)),
    [repo, placeId, version, tagsBySave],
  );
  const mine = myComment.trim();
  if (!mine && friends.length === 0) return null;
  const nameOf = (id: string) => ownerName(repo, id, t);
  return (
    <View style={styles.root} testID="card-comments">
      {mine ? (
        <View style={[styles.quote, { borderColor: myWarning ? c.warning : c.accent }, myWarning && { backgroundColor: c.warning + '1F' }]} testID="card-my-comment" {...(myWarning && { accessibilityLabel: `${t('save.warning')}. ${mine}` })}>
          <Text style={[styles.who, { color: myWarning ? c.warning : c.textMuted }]} maxFontSizeMultiplier={2} testID={myWarning ? 'card-warning' : undefined}>
            {myWarning ? `⚠ ${t('save.warning')}` : t('card.myComment')}
          </Text>
          <Folding text={mine} never={myWarning}>
            {(lines) => (
              <Text style={[styles.text, { color: c.text }]} maxFontSizeMultiplier={2} numberOfLines={lines} {...langProps(myLang)}>
                {mine}
              </Text>
            )}
          </Folding>
        </View>
      ) : null}
      {friends.map(({ s, text, tags }) => {
        const name = nameOf(s.ownerId);
        return (
          <View key={s.id} style={[styles.quote, { borderColor: s.warning && text ? c.warning : colorOf(s.ownerId) }, !!s.warning && !!text && { backgroundColor: c.warning + '1F' }]} testID="card-friend-comment-top">
            {s.warning && text ? (
              <Text style={[styles.who, { color: c.warning }]} maxFontSizeMultiplier={2} testID="card-friend-warning">
                {`⚠ ${t('save.warning')}`}
              </Text>
            ) : null}
            <View style={styles.whoRow}>
              <FriendDot color={colorOf(s.ownerId)} size={8} />
              <Text style={[styles.who, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="card-friend-comment-label">
                {text ? friendCommentLabel(name, t, locale) : name}
              </Text>
              {s.rating !== null ? <RatingBadge value={s.rating} testID="card-friend-rating" /> : null}
            </View>
            {text ? (
              <Folding text={text}>
                {(lines) => (
                  <CommentText
                    text={text}
                    lang={s.commentLang}
                    versions={s.commentTr}
                    autoVersions={s.commentTrAuto ?? null}
                    author={s.ownerId}
                    placeId={placeId}
                    style={[styles.text, { color: c.text }]}
                    {...(lines !== undefined && { numberOfLines: lines })}
                    testID="card-friend-comment-body"
                  />
                )}
              </Folding>
            ) : null}
            {tags.length > 0 && (
              <View style={styles.tags} accessibilityLabel={t('card.friendTagsA11y', { name })} testID="card-friend-tags">
                {tags.map((tag) => (
                  <Pill key={friendTagPath(tag)} label={friendTagPath(tag)} color={friendTagColor(tag, tag.personId, myTags, repo.tagMappings())} testID={`card-friend-tag-${tag.name}`} />
                ))}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

/** A long text folded to a few lines, with "Show more" / "Show less" under it. */
function Folding({ text, children, never = false }: { text: string; children: (lines: number | undefined) => ReactNode; never?: boolean }) {
  const c = useUiColors();
  const { t } = useI18n();
  const long = !never && (text.length > FOLD_CHARS || text.split('\n').length > FOLDED_LINES);
  const [open, setOpen] = useState(false);
  return (
    <>
      {children(long && !open ? FOLDED_LINES : undefined)}
      {long && (
        <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" aria-expanded={open} hitSlop={8} testID="card-comment-more">
          <Text style={{ color: c.accent, fontSize: 14, fontWeight: '600' }} maxFontSizeMultiplier={2}>
            {open ? t('card.commentLess') : t('card.commentMore')}
          </Text>
        </Pressable>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  root: { gap: 10, marginTop: 12 },
  quote: { borderLeftWidth: 3, paddingLeft: 10, gap: 2 },
  whoRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  who: { fontSize: 13, fontWeight: '600' },
  text: { fontSize: 16, lineHeight: 22 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
});
