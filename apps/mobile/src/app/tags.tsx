import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DataGate } from '../components/DataGate';
import { ScreenHeader } from '../components/ScreenHeader';
import { SuggestColors, type StyleChange } from '../components/SuggestColors';
import { TagEditor, type TagDraft } from '../components/TagEditor';
import { TagIcon } from '../components/TagIcon';
import { Banner, Button, Pill, SectionTitle } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useFriendTags, useTags } from '../data/usePlaces';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import type { FriendTagEntry } from '../tags/friendTags';
import { getSetting, setSetting } from '../data/deviceSettings';
import { applyCuisineCleanup, cuisineCleanup, undoCuisineCleanup, type CleanupUndo } from '../tags/cuisine';
import { parentName, restaurantLook } from '../tags/restaurantLook';
import { autoLabels, storedName } from '../tags/concepts';
import { buildTagTree, placeCounts, tagDeletionPreview } from '../tags/tree';
import type { IconName } from '../theme/icons';
import { isIconName, UNTAGGED_COLOR } from '../theme/tags';

type Editing = { kind: 'edit'; id: string } | { kind: 'new'; parentId: string | null } | { kind: 'suggest' } | null;

/**
 * Tag management (T-108): my tags as a tree with their color, icon, number of
 * places, linked OSM categories and linked friends' tags; create / edit /
 * delete (to the trash, with undo). Then "My friends' tags": each one keeps
 * its author's color until I link it to one of mine or adopt it.
 *
 * Once: the cuisine sub-tags an earlier version put under another tag than my restaurant one
 * ("Café › Espagnole") are listed, to move under it (merged with the same one there), undoable.
 */
const CUISINE_CLEANUP_DISMISSED = 'tags:cuisineCleanupDismissed';

function TagsScreen() {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const router = useRouter();
  const params = useLocalSearchParams<{ edit?: string }>();
  const insets = useSafeAreaInsets();
  const { wide, gutter, width } = useLayout();
  const { repo, mutate, version } = useData();
  const { tags, byId } = useTags();
  const friend = useFriendTags();
  const [editing, setEditing] = useState<Editing>(() => (params.edit && byId.has(params.edit) ? { kind: 'edit', id: params.edit } : null));
  const [deleted, setDeleted] = useState<{ id: string; name: string; parent: string | null } | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  /** The last "Suggest colors" applied: the previous styles, for its undo. */
  const [restyled, setRestyled] = useState<{ id: string; color: string; icon: IconName }[] | null>(null);

  const tree = useMemo(() => buildTagTree(tags), [tags]);
  const [cleanupHidden, setCleanupHidden] = useState(() => getSetting(CUISINE_CLEANUP_DISMISSED) === '1');
  const [cleaned, setCleaned] = useState<{ undo: CleanupUndo; count: number } | null>(null);
  const cleanup = useMemo(() => (cleanupHidden ? null : cuisineCleanup(tags)), [tags, cleanupHidden]);
  const runCleanup = () => {
    if (!cleanup) return;
    const saves = repo
      .queryPlaces({ source: 'mine', limit: 100_000 })
      .map((h) => repo.getMySaveForPlace(h.id))
      .filter((x): x is NonNullable<typeof x> => !!x && x.deletedAt === null)
      .map((x) => ({ placeId: x.placeId, tagIds: x.tagIds, mainTagId: x.mainTagId }));
    const undo = mutate((st) => st.change((tx) => applyCuisineCleanup(tx, cleanup, saves, restaurantLook(t)), 'cuisine sub-tags under the restaurant tag'));
    setCleaned({ undo, count: cleanup.moves.length });
  };
  const placeTagIds = useMemo(
    () => repo.queryPlaces({ source: 'mine', limit: 100_000 }).map((h) => h.mine?.tagIds ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version],
  );
  const counts = useMemo(() => placeCounts(tags, placeTagIds), [tags, placeTagIds]);
  const linkedCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of friend.entries) if (e.match?.via === 'manual') m.set(e.match.tagId, (m.get(e.match.tagId) ?? 0) + 1);
    return m;
  }, [friend]);

  const save = (draft: TagDraft) => {
    mutate((s) => {
      if (editing?.kind === 'edit') {
        const cur = byId.get(editing.id)!;
        const stored = { name: cur.storedName ?? cur.name, ...(cur.labels && { labels: cur.labels }) };
        s.updateTag(editing.id, {
          // The name stays the label of the language it was written in (concepts.ts `storedName`).
          name: storedName(stored, draft.labels, tr.locale),
          labels: Object.fromEntries(Object.entries(draft.labels).map(([k, v]) => [k, v.trim() || null])),
          color: draft.color,
          icon: draft.icon,
          osmCategories: draft.osmCategories,
          ...(draft.parentId !== cur.parentId ? { parentId: draft.parentId } : {}),
        });
      } else {
        const labels = Object.fromEntries(Object.entries(draft.labels).filter(([, v]) => v.trim()));
        // The name as typed: the label in the language it was written in.
        s.createTag({ name: draft.name, labels, parentId: draft.parentId, color: draft.color, icon: draft.icon, osmCategories: draft.osmCategories });
      }
    });
    setEditing(null);
  };
  const deleteConfirmText = (id: string): string => {
    const name = byId.get(id)?.name ?? '';
    const p = tagDeletionPreview(id, tags, placeTagIds);
    if (p.kind === 'inherited') {
      const parent = p.parent.name;
      const main = t('tags.confirmDeleteSub', { name, parent, count: p.places });
      return p.subTags ? `${main} ${t('tags.confirmDeleteSubSubs', { parent, count: p.subTags })}` : main;
    }
    const main = t('tags.confirmDeleteTop', { name, count: p.places });
    return p.subTags ? `${main} ${t('tags.confirmDeleteTopSubs', { count: p.subTags })}` : main;
  };
  const remove = (id: string) => {
    const name = byId.get(id)?.name ?? '';
    // One transaction: a sub-tag's places inherit its parent, its sub-tags move up (data package).
    const r = mutate((s) => s.deleteTag(id));
    setRestyled(null);
    setDeleted({ id, name, parent: r.kind === 'inherited' ? (byId.get(r.parentId)?.name ?? null) : null });
    setEditing(null);
  };
  const adopt = (e: FriendTagEntry) => {
    mutate((s) =>
      s.change((tx) => {
        const id = tx.createTag({ name: e.name, labels: { ...autoLabels(e.name, tr.locale), ...e.labels }, color: e.color ?? UNTAGGED_COLOR, icon: isIconName(e.icon) ? e.icon : 'fallback' });
        tx.setTagMapping(e.personId, e.name, id);
      }),
    );
  };
  const applySuggestion = (changes: StyleChange[]) => {
    const before = changes.map((ch) => byId.get(ch.id)).filter((x): x is NonNullable<typeof x> => !!x).map((x) => ({ id: x.id, color: x.color, icon: x.icon }));
    // One change: one undo puts every tag back.
    mutate((s) => s.change((tx) => changes.forEach((ch) => tx.updateTag(ch.id, { color: ch.color, ...(ch.icon && { icon: ch.icon }) }))));
    setRestyled(before);
    setDeleted(null);
    setEditing(null);
  };
  const undoSuggestion = () => {
    if (!restyled) return;
    const live = restyled.filter((x) => byId.has(x.id));
    mutate((s) => s.change((tx) => live.forEach((x) => tx.updateTag(x.id, { color: x.color, icon: x.icon }))));
    setRestyled(null);
  };
  const link = (e: FriendTagEntry, myTagId: string | null) => {
    mutate((s) => s.setTagMapping(e.personId, e.name, myTagId));
    setLinking(null);
  };

  const editor =
    editing?.kind === 'suggest' ? (
      <SuggestColors tags={tags} placeTagIds={placeTagIds} onApply={applySuggestion} onCancel={() => setEditing(null)} />
    ) : editing !== null ? (
      <TagEditor
        key={editing.kind === 'edit' ? editing.id : `new-${editing.parentId ?? ''}`}
        tag={editing.kind === 'edit' ? (byId.get(editing.id) ?? null) : null}
        initialParentId={editing.kind === 'new' ? editing.parentId : null}
        tags={tags}
        onSave={save}
        onCancel={() => setEditing(null)}
        {...(editing.kind === 'edit' ? { onDelete: () => remove(editing.id), deleteConfirmText: deleteConfirmText(editing.id) } : {})}
      />
    ) : null;

  const list = (
    <View>
      {deleted && (
        <View style={styles.undo}>
          <Banner>{deleted.parent ? t('tags.deletedInherited', { name: deleted.name, parent: deleted.parent }) : t('tags.deleted', { name: deleted.name })}</Banner>
          <Button
            kind="secondary"
            label={t('tags.undo')}
            onPress={() => {
              mutate((s) => s.restoreTag(deleted.id));
              setDeleted(null);
            }}
            testID="tag-undo"
          />
        </View>
      )}
      {restyled && (
        <View style={styles.undo}>
          <Banner testID="suggest-applied">{t('tags.suggestApplied', { count: restyled.length })}</Banner>
          <Button kind="secondary" label={t('tags.undo')} onPress={undoSuggestion} testID="suggest-undo" />
        </View>
      )}
      {cleaned && (
        <View style={styles.undo} testID="cuisine-cleanup-done">
          <Banner>{t('cuisineTags.cleanupDone', { count: cleaned.count })}</Banner>
          <Button
            kind="secondary"
            label={t('tags.undo')}
            onPress={() => {
              const u = cleaned.undo;
              mutate((st) => st.change((tx) => undoCuisineCleanup(tx, u), 'undo cuisine sub-tags move'));
              setCleaned(null);
            }}
            testID="cuisine-cleanup-undo"
          />
        </View>
      )}
      {cleanup && !cleaned && (
        <View style={[styles.cleanup, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} testID="cuisine-cleanup">
          <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
            {t('cuisineTags.cleanupOffer', { count: cleanup.moves.length, parent: parentName(cleanup.restaurant, t) })}
          </Text>
          {cleanup.moves.map((m) => (
            <Text key={m.tag.id} style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID={`cuisine-cleanup-${m.from.name}-${m.tag.name}`}>
              {t(m.into ? 'cuisineTags.cleanupMerge' : 'cuisineTags.cleanupMove', { from: m.from.name, name: m.tag.name, parent: parentName(cleanup.restaurant, t) })}
            </Text>
          ))}
          <View style={styles.cleanupRow}>
            <Button label={t('cuisineTags.cleanupApply')} onPress={runCleanup} testID="cuisine-cleanup-apply" />
            <Button
              kind="secondary"
              label={t('cuisineTags.cleanupDismiss')}
              onPress={() => {
                setSetting(CUISINE_CLEANUP_DISMISSED, '1');
                setCleanupHidden(true);
              }}
              testID="cuisine-cleanup-dismiss"
            />
          </View>
        </View>
      )}
      <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
        {t('tags.mainHint')}
      </Text>
      {tree.length > 0 && (
        <View style={[styles.wrap, { paddingHorizontal: 0, marginBottom: 10 }]}>
          <Button kind="secondary" label={t('tags.suggest')} onPress={() => setEditing({ kind: 'suggest' })} testID="tag-suggest" />
          <Button kind="secondary" label={t('tags.tidy')} onPress={() => router.push('/tags-tidy')} testID="tag-tidy" />
        </View>
      )}
      {tree.length === 0 && (
        <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('tags.empty')}
        </Text>
      )}
      {tree.map(({ tag, depth }) => {
        const count = counts.get(tag.id) ?? 0;
        const meta = [
          tag.osmCategories.length ? t('tags.osmCount', { count: tag.osmCategories.length }) : null,
          linkedCount.get(tag.id) ? t('tags.linkedCount', { count: linkedCount.get(tag.id)! }) : null,
        ].filter(Boolean);
        const selected = editing?.kind === 'edit' && editing.id === tag.id;
        return (
          <View key={tag.id} style={[styles.row, { marginLeft: depth * 22, borderColor: c.border, backgroundColor: selected ? c.selectedBg : c.surface }]}>
            <Pressable
              onPress={() => setEditing({ kind: 'edit', id: tag.id })}
              style={styles.rowMain}
              accessibilityRole="button"
              accessibilityLabel={`${t('tags.edit')}: ${tag.name}`}
              testID={`tag-row-${tag.name}`}
            >
              <TagIcon icon={tag.icon} color={tag.color} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: c.text }]} maxFontSizeMultiplier={2}>
                  {depth > 0 ? '› ' : ''}
                  {tag.name}
                </Text>
                <View style={styles.metaRow}>
                  {count > 0 ? (
                    // Opens the tag's places (its own tap target inside the row, which edits the tag).
                    <Pressable
                      onPress={() => router.push({ pathname: '/tag-places', params: { id: tag.id } })}
                      accessibilityRole="link"
                      accessibilityLabel={t('tagPlaces.openA11y', { name: tag.name, count })}
                      hitSlop={6}
                      testID={`tag-places-open-${tag.name}`}
                    >
                      <Text style={[styles.meta, { color: c.accent, textDecorationLine: 'underline' }]} maxFontSizeMultiplier={2}>
                        {t('filters.places', { count })}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                      {t('filters.places', { count })}
                    </Text>
                  )}
                  {meta.length > 0 && (
                    <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                      {' · '}
                      {meta.join(' · ')}
                    </Text>
                  )}
                </View>
              </View>
            </Pressable>
            <Pressable
              onPress={() => setEditing({ kind: 'new', parentId: tag.id })}
              style={[styles.addSub, { borderColor: c.border }]}
              accessibilityRole="button"
              accessibilityLabel={`${t('tags.newSub')}: ${tag.name}`}
              hitSlop={4}
              testID={`tag-addsub-${tag.name}`}
            >
              <Text style={{ color: c.accent, fontSize: 20, fontWeight: '600' }} maxFontSizeMultiplier={1.5}>
                +
              </Text>
            </Pressable>
          </View>
        );
      })}

      <SectionTitle>{t('tags.friends')}</SectionTitle>
      <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
        {friend.entries.length ? t('tags.friendsHint') : t('tags.friendsEmpty')}
      </Text>
      {friend.entries.map((e) => {
        const mine = e.match ? byId.get(e.match.tagId) : undefined;
        const status = mine ? (e.match!.via === 'manual' ? t('tags.linkedTo', { name: mine.name }) : t('tags.linkedByName', { name: mine.name })) : t('tags.unlinked');
        const clash = e.clashWith ? byId.get(e.clashWith) : undefined;
        return (
          <View key={e.key} style={[styles.friendRow, { borderColor: c.border, backgroundColor: c.surface }]} testID={`friendtag-${e.name}`}>
            <View style={styles.rowMain}>
              <TagIcon icon={mine ? mine.icon : e.icon} color={mine ? mine.color : (e.color ?? UNTAGGED_COLOR)} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: c.text }]} maxFontSizeMultiplier={2}>
                  {e.label}
                </Text>
                <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                  {t('tags.friendMeta', { person: e.personName, count: e.count })} · {status}
                </Text>
                {clash && (
                  <Text style={[styles.meta, { color: c.warning }]} maxFontSizeMultiplier={2} testID="friendtag-clash">
                    ⚠ {t('tags.clash', { name: clash.name })}
                  </Text>
                )}
              </View>
            </View>
            <View style={styles.actions}>
              <Button kind="secondary" label={t('tags.link')} onPress={() => setLinking(linking === e.key ? null : e.key)} testID={`friendtag-link-${e.name}`} />
              {!mine && (
                <Button kind="secondary" label={t('tags.adopt')} onPress={() => adopt(e)} accessibilityLabel={t('tags.adoptA11y', { name: e.label })} testID={`friendtag-adopt-${e.name}`} />
              )}
              {e.match?.via === 'manual' && <Button kind="secondary" label={t('tags.unlink')} onPress={() => link(e, null)} testID={`friendtag-unlink-${e.name}`} />}
            </View>
            {linking === e.key && (
              <View style={{ gap: 6, marginTop: 8 }}>
                <Text style={{ color: c.text }} maxFontSizeMultiplier={2}>
                  {t('tags.pickTag', { person: e.personName, name: e.label })}
                </Text>
                <View style={styles.wrap}>
                  {tree.map(({ tag, path }) => (
                    <Pill key={tag.id} label={path.join(' › ')} color={tag.color} selected={e.match?.tagId === tag.id} onPress={() => link(e, tag.id)} testID={`friendtag-pick-${tag.name}`} />
                  ))}
                </View>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: c.background }]}>
      <ScreenHeader
        title={t('tags.title')}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        right={
          <Pressable onPress={() => setEditing({ kind: 'new', parentId: null })} accessibilityRole="button" hitSlop={8} testID="tag-new">
            <Text style={{ color: c.accent, fontWeight: '700', fontSize: 16 }} maxFontSizeMultiplier={2}>
              + {t('tags.new')}
            </Text>
          </Pressable>
        }
      />
      {wide ? (
        <View style={styles.split}>
          <ScrollView style={{ width: Math.min(520, width * 0.48), flexGrow: 0, borderRightWidth: StyleSheet.hairlineWidth, borderColor: c.border }} contentContainerStyle={{ padding: gutter, paddingBottom: insets.bottom + 24 }}>
            {list}
          </ScrollView>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: gutter + 4, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
            {editor ?? (
              <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                {t('tags.mainHint')}
              </Text>
            )}
          </ScrollView>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: gutter, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
          {editor ?? list}
        </ScrollView>
      )}
    </View>
  );
}

export default function TagsRoute() {
  return (
    <DataGate>
      <TagsScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  cleanup: { gap: 6, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, marginBottom: 10 },
  cleanupRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  root: { flex: 1 },
  split: { flex: 1, flexDirection: 'row' },
  hint: { fontSize: 14, marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingRight: 8, marginBottom: 8 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, minHeight: 52 },
  name: { fontSize: 16, fontWeight: '700' },
  meta: { fontSize: 13, marginTop: 2 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline' },
  addSub: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  friendRow: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 4, paddingBottom: 10, marginBottom: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 10 },
  undo: { gap: 8, marginBottom: 12 },
});
