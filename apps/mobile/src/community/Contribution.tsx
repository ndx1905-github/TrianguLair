/**
 * "What I contribute" on a community map I contribute to (whoever created it; community/fromFilter.ts):
 * "My places matching a filter" (choose one of my saved filters, or edit it) or "Selected by hand".
 * With a filter, the places of mine matching it now and not in the map yet are offered with their
 * preview ("N of your places match and are not in the map yet — Add"), never added by themselves.
 * By hand, I pick the places to add (the list editor, output fixed to this map). My choice is kept
 * in my document: the same on all my devices, never published.
 */
import { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { canonicalJson, type ListFilter } from '@triangulair/data';
import type { CommunityPlace } from '@triangulair/sync';

import { Banner, Button, Pill, Segmented } from '../components/ui';
import { Card, Strong } from '../contacts/ui';
import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { Muted } from '../storage/components';
import { useSync } from '../sync/SyncProvider';
import { communityDelta, matchingMine, myContribution, setMyContribution } from './fromFilter';
import { bulkAddToMap, type MinePlace } from './fromMine';

/** Names shown in the preview before "and N more". */
const PREVIEW = 30;

export function MyContribution({ mapId, places }: { mapId: string; places: ReadonlyMap<string, CommunityPlace> | null }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const { repo, store, version, mutate } = useData();
  const { tags } = useTags();
  const sync = useSync();
  const ctl = sync.controller();
  const svc = ctl?.communityService() ?? null;
  // Read again when the screen shows again (back from the filter editor).
  const [reread, setReread] = useState(0);
  useFocusEffect(useCallback(() => setReread((n) => n + 1), []));
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const mine = useMemo(() => myContribution(store, mapId), [store, mapId, version, reread]);
  const mode = mine?.mode ?? 'manual';
  const filter = mine?.mode === 'filter' ? mine.filter : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const saved = useMemo(() => repo.lists().filter((l) => l.kind === 'filter' && l.deletedAt === null), [repo, version]);
  const matching = useMemo<MinePlace[]>(() => {
    if (!filter) return [];
    try {
      return matchingMine(repo, filter);
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, repo, version]);
  const delta = useMemo<MinePlace[]>(() => {
    if (!svc || !places) return [];
    try {
      return communityDelta(mapId, matching, places, (id) => svc.linksOf(id));
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matching, svc, places, mapId, sync.snapshot]);

  const choose = (next: 'filter' | 'manual') => {
    setNotice(null);
    if (next === mode) return;
    const kept = mine?.filter;
    if (next === 'manual') mutate((s) => setMyContribution(s, mapId, kept ? { mode: 'manual', filter: kept } : { mode: 'manual' }));
    else if (kept) mutate((s) => setMyContribution(s, mapId, { mode: 'filter', filter: kept }));
    // No filter yet: chosen once saved in the editor (or from a saved filter below).
    else router.push({ pathname: '/lists/edit', params: { map: mapId, contrib: '1' } });
  };
  const pickSaved = (f: ListFilter) => {
    setNotice(null);
    mutate((s) => setMyContribution(s, mapId, { mode: 'filter', filter: f }));
  };
  const add = () => {
    if (!ctl) return;
    setFailed(false);
    try {
      const s = ctl.communityEdit((x) => bulkAddToMap(x, mapId, delta, tags, { withComments: true, includePrivate: false }, new Date()));
      setNotice(t('community.bulk.summary', { added: s.added.length, merged: s.merged.length, skipped: s.skipped.length }));
    } catch {
      setFailed(true);
    }
  };
  const name = (m: MinePlace) => (m.save.customName || m.place.name).trim();
  const current = filter ? canonicalJson(filter) : null;

  return (
    <Card testID="community-contribution">
      <Strong>{t('community.contrib.title')}</Strong>
      <Muted>{t('community.contrib.lead')}</Muted>
      <Segmented
        options={[
          { value: 'filter' as const, label: t('community.contrib.byFilter') },
          { value: 'manual' as const, label: t('community.contrib.byHand') },
        ]}
        value={mode}
        onChange={choose}
        testID="community-contrib-mode"
      />
      {mode === 'filter' && filter && (
        <View style={{ gap: 8 }} testID="community-contrib-filter">
          <Muted testID="community-contrib-matching">{t('community.contrib.matching', { count: matching.length })}</Muted>
          <Button kind="secondary" label={t('community.contrib.editFilter')} onPress={() => router.push({ pathname: '/lists/edit', params: { map: mapId, contrib: '1' } })} testID="community-contrib-edit" />
        </View>
      )}
      {mode === 'filter' && saved.length > 0 && (
        <View style={{ gap: 6 }} testID="community-contrib-saved">
          <Muted>{t('community.contrib.pickSaved')}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {saved.map((l) => (
              <Pill key={l.id} label={l.name} selected={current === canonicalJson(l.filter)} onPress={() => pickSaved(l.filter)} testID={`community-contrib-saved-${l.name}`} />
            ))}
          </View>
        </View>
      )}
      {mode === 'filter' && filter && delta.length === 0 && <Muted testID="community-delta-none">{t('community.delta.none')}</Muted>}
      {mode === 'filter' && delta.length > 0 && (
        <View style={{ gap: 6 }} testID="community-delta">
          <Strong>{t('community.delta.found', { count: delta.length })}</Strong>
          <View style={{ gap: 2 }} testID="community-delta-preview">
            {delta.slice(0, PREVIEW).map((m) => (
              <Text key={m.place.id} style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
                {`• ${name(m)}`}
              </Text>
            ))}
            {delta.length > PREVIEW && <Muted>{t('shown.more', { count: delta.length - PREVIEW })}</Muted>}
          </View>
          <Button label={t('community.delta.add', { count: delta.length })} onPress={add} testID="community-delta-add" />
        </View>
      )}
      {mode === 'manual' && (
        <View style={{ gap: 8 }} testID="community-contrib-manual">
          <Muted>{t('community.contrib.byHandHint')}</Muted>
          <Button kind="secondary" label={t('community.addPlaces')} onPress={() => router.push({ pathname: '/lists/edit', params: { output: 'community', map: mapId, kind: 'manual' } })} testID="community-add-places-open" />
        </View>
      )}
      {notice && <Banner testID="community-delta-notice">{notice}</Banner>}
      {failed && <Banner tone="warning">{t('community.mine.failed')}</Banner>}
    </Card>
  );
}
