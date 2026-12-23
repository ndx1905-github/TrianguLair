/**
 * On a community map I contribute to: "Add places to this map" (the list editor, output fixed to
 * this map: by a filter or a selection), and when the map was made from a saved filter (remembered
 * on this device, community/fromFilter.ts) the places matching it now that are not in the map yet:
 * "Add N new places to the map", after their preview. Never added by themselves.
 */
import { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { CommunityPlace } from '@triangulair/sync';

import { Banner, Button } from '../components/ui';
import { Card, Strong } from '../contacts/ui';
import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { Muted } from '../storage/components';
import { useSync } from '../sync/SyncProvider';
import { communityDelta, rememberFilter, rememberedFilter } from './fromFilter';
import { bulkAddToMap, type MinePlace } from './fromMine';

/** Names shown in the preview before "and N more". */
const PREVIEW = 30;

export function CommunityAddPlaces({ mapId, places }: { mapId: string; places: ReadonlyMap<string, CommunityPlace> | null }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const { repo, version } = useData();
  const { tags } = useTags();
  const sync = useSync();
  const ctl = sync.controller();
  const svc = ctl?.communityService() ?? null;
  // Read again each time the screen shows (back from the editor) and after "Forget the filter".
  const [reread, setReread] = useState(0);
  useFocusEffect(useCallback(() => setReread((n) => n + 1), []));
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filter = useMemo(() => rememberedFilter(mapId), [mapId, reread]);
  const delta = useMemo<MinePlace[]>(() => {
    if (!filter || !svc || !places) return [];
    try {
      const items = repo.evaluateList({ kind: 'filter', visibility: 'link', filter, manualItems: [] }).flatMap((sid) => {
        const placeId = repo.getSave(sid)?.placeId;
        const place = placeId ? repo.getPlace(placeId) : null;
        const save = placeId ? repo.getMySaveForPlace(placeId) : null;
        return place && save && save.deletedAt === null ? [{ place, save }] : [];
      });
      return communityDelta(mapId, items, places, (id) => svc.linksOf(id));
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, svc, places, repo, version, mapId, sync.snapshot]);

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

  return (
    <Card testID="community-add-places">
      <Button kind="secondary" label={t('community.addPlaces')} onPress={() => router.push({ pathname: '/lists/edit', params: { output: 'community', map: mapId } })} testID="community-add-places-open" />
      {filter && delta.length === 0 && <Muted testID="community-delta-none">{t('community.delta.none')}</Muted>}
      {delta.length > 0 && (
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
      {filter && (
        <Button
          kind="secondary"
          label={t('community.delta.forget')}
          onPress={() => {
            rememberFilter(mapId, null);
            setReread((n) => n + 1);
          }}
          testID="community-delta-forget"
        />
      )}
      {notice && <Banner testID="community-delta-notice">{notice}</Banner>}
      {failed && <Banner tone="warning">{t('community.mine.failed')}</Banner>}
    </Card>
  );
}
