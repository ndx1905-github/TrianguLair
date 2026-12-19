/**
 * "Community map" in the list's Select mode: adds the selected places of mine (e.g. "Select all"
 * on the places shown) to a community map I contribute to, with my comments as they are (never
 * "Only me" ones) or without comments, private places only when asked; ends with a summary (added,
 * merged as my review, skipped). See community/fromMine.ts.
 */
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { WRITER_ROLES } from '../components/MyPlaceInMaps';
import { Pill, Segmented } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useMaybeSync } from '../sync/SyncProvider';
import { bulkAddToMap, type MinePlace } from './fromMine';

/** The maps I can add to (none: the bar does not offer it). */
export function useWritableMaps() {
  const sync = useMaybeSync();
  const { version } = useData();
  const ctl = sync?.controller() ?? null;
  return useMemo(() => (ctl ? ctl.communities().filter((m) => !m.hidden && !m.gone && WRITER_ROLES.has(m.role)) : []), [ctl, version, sync?.snapshot]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function BulkToMap({ placeIds, onDone }: { placeIds: string[]; onDone: (notice: string) => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const { repo } = useData();
  const { tags } = useTags();
  const sync = useMaybeSync();
  const ctl = sync?.controller() ?? null;
  const maps = useWritableMaps();
  const [comments, setComments] = useState<'with' | 'without'>('with');
  const [priv, setPriv] = useState(false);
  const go = (map: string) => {
    const svc = ctl?.communityService();
    if (!ctl || !svc) return;
    const items: MinePlace[] = placeIds.flatMap((id) => {
      const place = repo.getPlace(id);
      const save = repo.getMySaveForPlace(id);
      return place && save && save.deletedAt === null ? [{ place, save }] : [];
    });
    const s = ctl.communityEdit(() => bulkAddToMap(svc, map, items, tags, { withComments: comments === 'with', includePrivate: priv }, new Date()));
    onDone(t('community.bulk.summary', { added: s.added.length, merged: s.merged.length, skipped: s.skipped.length }));
  };
  return (
    <View style={styles.panel} testID="bulk-community-panel">
      <Text style={[styles.title, { color: c.text }]} maxFontSizeMultiplier={2}>
        {t('community.bulk.lead', { count: placeIds.length })}
      </Text>
      <Segmented
        options={[
          { value: 'with', label: t('community.bulk.withComments') },
          { value: 'without', label: t('community.bulk.noComments') },
        ]}
        value={comments}
        onChange={setComments}
        testID="bulk-community-comments"
      />
      <Pill label={t('community.bulk.includePrivate')} selected={priv} onPress={() => setPriv(!priv)} testID="bulk-community-private" />
      {maps.length === 0 ? (
        <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
          {t('community.bulk.none')}
        </Text>
      ) : (
        <View style={styles.wrap}>
          {maps.map((m) => (
            <Pill key={m.id} label={m.name || t('community.unnamed')} onPress={() => go(m.id)} testID={`bulk-community-map-${m.name}`} />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 8 },
  title: { fontSize: 15, fontWeight: '700' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
