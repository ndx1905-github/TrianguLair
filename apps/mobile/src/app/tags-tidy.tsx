/**
 * "Tidy my tags" (Settings › Tags, tags/tidy.ts): proposals for my tag tree (merge duplicates,
 * move a tag to where it usually sits, rename, translate), each with a preview, to accept, reject
 * or edit (another kept tag, another parent, another label); applied in one batch whose undo is
 * kept on this device until the next batch. Manual tools: merge a tag into another, move a tag.
 */
import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { DataGate } from '../components/DataGate';
import { Banner, Button, Pill, SectionTitle } from '../components/ui';
import { useData } from '../data/DataProvider';
import { getSetting, removeSetting, setSetting } from '../data/deviceSettings';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { Muted, StorageScreen } from '../storage/components';
import { buildTagTree } from '../tags/tree';
import { analyseTags, applyTidy, describeProposal, editProposal, mergeProposal, moveProposal, undoTidy, type TidyProposal, type TidySave, type TidyUndo } from '../tags/tidy';

const UNDO_KEY = 'tags:tidyUndo';

function readUndo(): TidyUndo | null {
  try {
    const v = getSetting(UNDO_KEY);
    return v ? (JSON.parse(v) as TidyUndo) : null;
  } catch {
    return null;
  }
}

function TidyScreen() {
  const c = useUiColors();
  const tr = useI18n();
  const { t, locale } = tr;
  const { repo, mutate, version } = useData();
  const { tags: appTags } = useTags();
  const tree = useMemo(() => buildTagTree(appTags), [appTags]);
  const raw = useMemo(
    () => repo.tags().filter((x) => x.active),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version],
  );
  const saves = (): TidySave[] =>
    repo
      .queryPlaces({ source: 'mine', limit: 100_000 })
      .map((h) => repo.getMySaveForPlace(h.id))
      .filter((x): x is NonNullable<typeof x> => !!x && x.deletedAt === null)
      .map((x) => ({ placeId: x.placeId, tagIds: x.tagIds, mainTagId: x.mainTagId }));
  const proposals = useMemo(
    () => analyseTags(raw, saves(), locale),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw, locale],
  );
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of saves()) for (const id of new Set(s.tagIds)) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, version]);
  const [rejected, setRejected] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Map<string, TidyProposal>>(new Map());
  const [editing, setEditing] = useState<string | null>(null);
  const [undo, setUndo] = useState<TidyUndo | null>(readUndo);
  const [done, setDone] = useState<number | null>(null);
  const [mergeFrom, setMergeFrom] = useState<string | null>(null);
  const [mergeInto, setMergeInto] = useState<string | null>(null);
  const [moveId, setMoveId] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState<string | null | undefined>(undefined);

  const shown = proposals.map((p) => edits.get(p.id) ?? p);
  const accepted = shown.filter((p) => !rejected.has(p.id));
  const nameOf = (id: string) => appTags.find((x) => x.id === id)?.name ?? '';

  const run = (batch: TidyProposal[]) => {
    if (batch.length === 0) return;
    const u = mutate((st) => st.change((tx) => applyTidy(tx, batch, { tags: raw, saves: saves(), mappings: repo.tagMappings(), locale }), 'tidy my tags'));
    setSetting(UNDO_KEY, JSON.stringify(u));
    setUndo(u);
    setDone(u.count);
    setRejected(new Set());
    setEdits(new Map());
    setEditing(null);
  };
  const runUndo = () => {
    if (!undo) return;
    mutate((st) => st.change((tx) => undoTidy(tx, undo, saves()), 'undo tidy my tags'));
    removeSetting(UNDO_KEY);
    setUndo(null);
    setDone(null);
  };
  const edit = (p: TidyProposal, e: Parameters<typeof editProposal>[1]) => setEdits(new Map(edits).set(p.id, editProposal(p, e, raw, locale)));

  const tagPills = (selected: string | null | undefined, onPick: (id: string) => void, prefix: string, exclude?: string | null) => (
    <View style={styles.wrap}>
      {tree
        .filter((n) => n.tag.id !== exclude)
        .map((n) => (
          <Pill key={n.tag.id} label={n.path.join(' › ')} color={n.tag.color} selected={selected === n.tag.id} onPress={() => onPick(n.tag.id)} testID={`${prefix}-${n.path.join('-')}`} />
        ))}
    </View>
  );

  return (
    <StorageScreen title={t('tidy.title')} testID="tidy-screen">
      <Muted>{t('tidy.intro')}</Muted>
      {undo && (
        <View style={styles.block} testID="tidy-done">
          <Banner>{done !== null ? t('tidy.applied', { count: done }) : t('tidy.lastBatch', { count: undo.count })}</Banner>
          <Button kind="secondary" label={t('tidy.undo')} onPress={runUndo} testID="tidy-undo" />
        </View>
      )}

      <SectionTitle>{t('tidy.proposals')}</SectionTitle>
      {shown.length === 0 && <Muted testID="tidy-empty">{t('tidy.empty')}</Muted>}
      {shown.map((p) => {
        const d = describeProposal(p, raw, locale);
        const off = rejected.has(p.id);
        const places = p.mergeIds.reduce((n, id) => n + (counts.get(id) ?? 0), 0);
        const group = [p.keepId, ...p.mergeIds];
        return (
          <View key={p.id} style={[styles.card, { borderColor: c.border, backgroundColor: off ? c.surfaceAlt : c.surface, opacity: off ? 0.6 : 1 }]} testID={`tidy-${p.id}`}>
            <Text style={{ color: c.textMuted, fontSize: 13, fontWeight: '700' }} maxFontSizeMultiplier={2}>
              {t(`tidy.kind.${p.kind}`)}
            </Text>
            {d.from.map((f, i) => (
              <Text key={i} style={{ color: c.text }} maxFontSizeMultiplier={2}>
                {f}
              </Text>
            ))}
            <Text style={{ color: c.text, fontWeight: '700' }} maxFontSizeMultiplier={2} testID={`tidy-to-${p.id}`}>
              → {d.to}
            </Text>
            {p.kind === 'merge' && (
              <Muted>{t('tidy.places', { count: places })}</Muted>
            )}
            <View style={styles.row}>
              <Button
                kind="secondary"
                label={off ? t('tidy.accept') : t('tidy.reject')}
                onPress={() => {
                  const next = new Set(rejected);
                  if (off) next.delete(p.id);
                  else next.add(p.id);
                  setRejected(next);
                }}
                testID={`tidy-toggle-${p.id}`}
              />
              <Button kind="secondary" label={t('tidy.edit')} onPress={() => setEditing(editing === p.id ? null : p.id)} testID={`tidy-edit-${p.id}`} />
            </View>
            {editing === p.id && (
              <View style={styles.block}>
                {p.kind === 'merge' && (
                  <>
                    <Muted>{t('tidy.keep')}</Muted>
                    <View style={styles.wrap}>
                      {group.map((id) => (
                        <Pill key={id} label={describeProposal({ ...p, kind: 'move', keepId: id, mergeIds: [] }, raw, locale).from[0]!} selected={p.keepId === id} onPress={() => edit(p, { keepId: id })} testID={`tidy-keep-${id}`} />
                      ))}
                    </View>
                  </>
                )}
                {p.kind === 'move' && (
                  <>
                    <Muted>{t('tidy.parent')}</Muted>
                    {tagPills(p.parentId, (id) => edit(p, { parentId: id }), 'tidy-parent', p.keepId)}
                  </>
                )}
                <Muted>{t('tidy.label', { lang: t(`tags.lang.${locale}`) })}</Muted>
                <TextInput
                  value={p.labels[locale] ?? ''}
                  onChangeText={(v) => edit(p, { label: v })}
                  style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
                  accessibilityLabel={t('tidy.label', { lang: t(`tags.lang.${locale}`) })}
                  testID={`tidy-label-${p.id}`}
                />
              </View>
            )}
          </View>
        );
      })}
      {shown.length > 0 && (
        <Button label={t('tidy.apply', { count: accepted.length })} onPress={() => run(accepted)} disabled={accepted.length === 0} testID="tidy-apply" />
      )}

      <SectionTitle>{t('tidy.manual')}</SectionTitle>
      <Muted>{t('tidy.mergeHint')}</Muted>
      {tagPills(mergeFrom, setMergeFrom, 'tidy-merge-from')}
      {mergeFrom && (
        <>
          <Muted>{t('tidy.mergeInto', { name: nameOf(mergeFrom) })}</Muted>
          {tagPills(mergeInto, setMergeInto, 'tidy-merge-into', mergeFrom)}
        </>
      )}
      <Button
        kind="secondary"
        label={t('tidy.merge')}
        disabled={!mergeFrom || !mergeInto}
        onPress={() => {
          const p = mergeFrom && mergeInto ? mergeProposal(mergeFrom, mergeInto, raw) : null;
          if (p) run([p]);
          setMergeFrom(null);
          setMergeInto(null);
        }}
        testID="tidy-merge"
      />
      <Muted>{t('tidy.moveHint')}</Muted>
      {tagPills(moveId, setMoveId, 'tidy-move-tag')}
      {moveId && (
        <>
          <Muted>{t('tidy.moveUnder', { name: nameOf(moveId) })}</Muted>
          <View style={styles.wrap}>
            <Pill label={t('tags.noParent')} selected={moveTo === null} onPress={() => setMoveTo(null)} testID="tidy-move-top" />
          </View>
          {tagPills(moveTo, setMoveTo, 'tidy-move-to', moveId)}
        </>
      )}
      <Button
        kind="secondary"
        label={t('tidy.move')}
        disabled={!moveId || moveTo === undefined}
        onPress={() => {
          const p = moveId && moveTo !== undefined ? moveProposal(moveId, moveTo, raw) : null;
          if (p) run([p]);
          setMoveId(null);
          setMoveTo(undefined);
        }}
        testID="tidy-move"
      />
      <Muted>{t('tidy.renameHint')}</Muted>
    </StorageScreen>
  );
}

export default function TidyRoute() {
  return (
    <DataGate>
      <TidyScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  card: { gap: 4, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  block: { gap: 8, marginTop: 6 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 },
});
