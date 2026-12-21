/**
 * "Lists" on the place card: my manual lists (selections), each ticked on and off. Filter lists
 * (automatic, from criteria) hold no hand-picked places, so they are not offered: the ones this
 * place is in are only named, on one read-only line. Membership comes from the data package
 * (`listItems`). Adding a place that looks like a home to a public list asks first (spec
 * "Privacy", review M-02).
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { SaveRecord } from '@triangulair/data';

import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { cardListAction, cardLists, draftFromList, explain, type CardListAction } from '../lists/listLogic';
import { HomeConfirm } from '../lists/PublicWarning';
import { homesToConfirm } from '../lists/sharing';
import { useLists } from '../lists/useListData';
import { Button, SectionTitle } from './ui';

/** `onlyIfIn`: the simple form shows the section only when the place is in a list. */
export function ListsSection({ placeId, save, onlyIfIn = false }: { placeId: string; save: SaveRecord; onlyIfIn?: boolean }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const { repo, mutate, version } = useData();
  const lists = useLists();

  const { rows, automaticIn } = useMemo(() => {
    const place = repo.getPlace(placeId);
    if (!place) return { rows: [], automaticIn: [] };
    const ctx = repo.filterContext();
    const subject = { save, place };
    const isIn = (l: { id: string }) => repo.listItems(l.id).includes(save.id);
    const split = cardLists(lists, isIn);
    return {
      rows: split.manual.map((l) => ({ list: l, inList: isIn(l), action: cardListAction(l.kind, explain(subject, draftFromList(l), ctx)) })),
      automaticIn: split.automaticIn,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, version, lists, placeId, save]);

  const [confirm, setConfirm] = useState<{ listId: string; action: CardListAction } | null>(null);
  const place = useMemo(() => repo.getPlace(placeId), [repo, placeId, version]);

  const run = (listId: string, action: CardListAction, confirmed = false) => {
    const l = lists.find((x) => x.id === listId);
    if (!l || !action) return;
    if (action === 'add' && !confirmed && place && homesToConfirm(l, [place]).length > 0) {
      setConfirm({ listId, action });
      return;
    }
    setConfirm(null);
    mutate((s) => {
      if (action === 'add') s.addToList(listId, placeId);
      else if (action === 'remove') s.removeFromList(listId, placeId);
    });
  };

  if (onlyIfIn && automaticIn.length === 0 && !rows.some((r) => r.inList)) return null;

  return (
    <View testID="card-lists">
      <SectionTitle>{t('card.lists')}</SectionTitle>
      {save.sharing === 'private' && rows.length > 0 && (
        <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('card.listsPrivate')}
        </Text>
      )}
      {rows.length === 0 && (
        <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('card.listsNone')}
        </Text>
      )}
      <View style={{ gap: 8 }}>
        {rows.map(({ list, inList, action }) => {
          const body = (
            <>
              <View style={[styles.check, { borderColor: inList ? c.accent : c.border, backgroundColor: inList ? c.accent : 'transparent' }]}>
                {inList ? (
                  <Text style={styles.tick} maxFontSizeMultiplier={1.4}>
                    ✓
                  </Text>
                ) : null}
              </View>
              <Text style={{ flex: 1, color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                {list.name}
              </Text>
            </>
          );
          const label = t(inList ? 'card.listInA11y' : 'card.listOutA11y', { name: list.name });
          return (
            <View key={list.id} style={[styles.row, { borderColor: c.border }]} testID={`card-list-${list.name}`}>
              {action ? (
                <Pressable
                  onPress={() => run(list.id, action)}
                  style={styles.rowMain}
                  accessibilityRole="checkbox"
                  aria-checked={inList}
                  accessibilityLabel={label}
                  testID={`card-list-toggle-${list.name}`}
                >
                  {body}
                </Pressable>
              ) : (
                <View style={styles.rowMain} accessible accessibilityLabel={label}>
                  {body}
                </View>
              )}
              {confirm?.listId === list.id && place && (
                <HomeConfirm
                  places={[place]}
                  onConfirm={() => run(list.id, confirm.action, true)}
                  onCancel={() => setConfirm(null)}
                  testID={`card-list-home-${list.name}`}
                />
              )}
            </View>
          );
        })}
      </View>
      {automaticIn.length > 0 && (
        <Text style={[styles.note, { color: c.textMuted, marginTop: 8 }]} maxFontSizeMultiplier={2} testID="card-lists-automatic">
          {t('card.listsAutomatic', { names: automaticIn.map((l) => l.name).join(', ') })}
        </Text>
      )}
      <View style={{ flexDirection: 'row', marginTop: 8 }}>
        <Button kind="secondary" label={t('card.listsNew')} onPress={() => router.push('/lists/edit')} testID="card-list-new" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 14, marginBottom: 8 },
  row: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8, gap: 6 },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  check: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  tick: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
});
