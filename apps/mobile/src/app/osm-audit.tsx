/**
 * Check my OpenStreetMap links (osmLink/audit.ts): every place of mine linked to OpenStreetMap,
 * checked again with today's matching rules, suspicious ones first: my name → the OSM name, the
 * distance from my former point, the reason. "Unlink" (back to my own point, at its former
 * position when this device remembers it; my tags, comment, status, rating, photos and lists stay)
 * or "Keep"; several at once with the checkboxes; the last unlinking can be undone.
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DataGate } from '../components/DataGate';
import { Banner, Button, Segmented } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { formatDistance } from '../places/card';
import { shownOsmName, withOriginal } from '../places/names';
import { useNameDisplay } from '../places/useNames';
import { auditLinks, linkedPlaces, type AuditRow } from '../osmLink/audit';
import { undoUnlinks, unlinkPlaces, type UnlinkBatch } from '../osmLink/match';
import { forgetLinks, keepLinks, recordLinks, type LinkRecord } from '../osmLink/review';
import { updateReview, useReview } from '../osmLink/useReview';
import { Muted, StorageScreen } from '../storage/components';

type Filter = 'all' | 'auto';

function rowDetail(r: AuditRow, tr: ReturnType<typeof useI18n>): string {
  const { t } = tr;
  const parts: string[] = [];
  if (r.distanceM !== null) parts.push(t('osmAudit.distance', { distance: formatDistance(r.distanceM, tr) ?? '' }));
  if (r.verdict === 'unknown') parts.push(t('osmAudit.unknown'));
  else if (r.verdict === 'ok') parts.push(t('osmAudit.ok'));
  else parts.push(...r.concerns.map((x) => t(`osmAudit.reason.${x}`)));
  if (r.shared.length > 0) parts.push(t('osmLink.shared', { words: r.shared.join(', ') }));
  if (r.kept) parts.push(t('osmAudit.kept'));
  return parts.join(' · ');
}

function AuditScreen() {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const { repo, version, mutate } = useData();
  const review = useReview();
  const nameDisplay = useNameDisplay();
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [last, setLast] = useState<{ batch: UnlinkBatch; records: (LinkRecord & { to: string })[] } | null>(null);
  const places = useMemo(
    () => linkedPlaces(repo),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version],
  );
  const rows = useMemo(() => auditLinks(places, review, { autoOnly: filter === 'auto' }), [places, review, filter]);
  const count = (v: AuditRow['verdict']) => rows.filter((r) => r.verdict === v && !(v === 'suspicious' && r.kept)).length;
  const suspicious = rows.filter((r) => r.verdict === 'suspicious' && !r.kept);
  const ids = rows.filter((r) => picked.has(r.placeId)).map((r) => r.placeId);

  const unlink = (list: string[]) => {
    const byId = new Map(rows.map((r) => [r.placeId, r]));
    const records = list.flatMap((id) => (review.links[id] ? [{ ...review.links[id]!, to: id }] : []));
    const batch = mutate((s) => unlinkPlaces(s, list.map((id) => ({ placeId: id, ...(byId.get(id)?.before && { before: byId.get(id)!.before }) }))));
    updateReview((s) => forgetLinks(s, batch.unlinks.map((u) => u.from.id)));
    setLast({ batch, records });
    setPicked(new Set());
  };
  const undo = () => {
    if (!last) return;
    mutate((s) => undoUnlinks(s, last.batch));
    updateReview((s) => recordLinks(s, last.records));
    setLast(null);
  };
  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <StorageScreen title={t('osmAudit.title')} testID="osm-audit-screen">
      <Muted>{t('osmAudit.help')}</Muted>
      {last && (
        <View style={styles.wrap} testID="osm-audit-done">
          <View style={{ flexShrink: 1 }}>
            <Banner>{t('osmAudit.unlinked', { count: last.batch.unlinks.length })}</Banner>
          </View>
          <Button kind="secondary" label={t('card.undo')} onPress={undo} testID="osm-audit-undo" />
        </View>
      )}
      <Segmented
        options={[
          { value: 'all' as Filter, label: t('osmAudit.all') },
          { value: 'auto' as Filter, label: t('osmAudit.autoOnly') },
        ]}
        value={filter}
        onChange={setFilter}
        testID="osm-audit-filter"
      />
      {places.length === 0 ? (
        <Muted testID="osm-audit-empty">{t('osmAudit.empty')}</Muted>
      ) : (
        <Muted testID="osm-audit-counts">{t('osmAudit.counts', { suspicious: count('suspicious'), unknown: count('unknown'), ok: rows.length - count('suspicious') - count('unknown') })}</Muted>
      )}
      {count('unknown') > 0 && <Muted>{t('osmAudit.unknownNote')}</Muted>}
      <View style={styles.wrap}>
        {suspicious.length > 0 && (
          <Button kind="secondary" label={t('osmAudit.selectSuspicious')} onPress={() => setPicked(new Set(suspicious.map((r) => r.placeId)))} testID="osm-audit-select-suspicious" />
        )}
        {ids.length > 0 && <Button label={t('osmAudit.unlinkSelected', { count: ids.length })} onPress={() => unlink(ids)} testID="osm-audit-unlink-selected" />}
      </View>
      <View style={{ gap: 8 }} testID="osm-audit-list">
        {rows.map((r) => {
          const ticked = picked.has(r.placeId);
          // The OSM name in the Latin alphabet, with the original (places/names.ts).
          const osm = withOriginal(shownOsmName(r.osmName, repo.getPlace(r.placeId)?.osmTags, nameDisplay));
          const tone = r.verdict === 'suspicious' && !r.kept ? c.closed : c.textMuted;
          return (
            <View key={r.placeId} style={[styles.row, { borderColor: c.border, backgroundColor: c.surface }]} testID={`osm-audit-row-${r.mine ?? r.osmName}`}>
              <Pressable onPress={() => toggle(r.placeId)} accessibilityRole="checkbox" aria-checked={ticked} accessibilityLabel={r.mine ?? r.osmName} style={styles.rowMain}>
                <View style={[styles.check, { borderColor: ticked ? c.accent : c.textMuted, backgroundColor: ticked ? c.accent : 'transparent' }]}>
                  {ticked && (
                    <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }} maxFontSizeMultiplier={1.4}>
                      ✓
                    </Text>
                  )}
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                    {r.mine ? t('osmAudit.row', { mine: r.mine, osm }) : osm}
                  </Text>
                  <Text style={{ color: tone, fontSize: 13 }} maxFontSizeMultiplier={2} testID={`osm-audit-reason-${r.mine ?? r.osmName}`}>
                    {rowDetail(r, tr)}
                  </Text>
                </View>
              </Pressable>
              <View style={styles.wrap}>
                <Button kind="secondary" label={t('osmAudit.unlink')} onPress={() => unlink([r.placeId])} testID={`osm-audit-unlink-${r.mine ?? r.osmName}`} />
                {r.verdict === 'suspicious' && !r.kept && (
                  <Button kind="secondary" label={t('osmAudit.keep')} onPress={() => updateReview((s) => keepLinks(s, [r.placeId]))} testID={`osm-audit-keep-${r.mine ?? r.osmName}`} />
                )}
              </View>
            </View>
          );
        })}
      </View>
    </StorageScreen>
  );
}

export default function OsmAuditRoute() {
  return (
    <DataGate>
      <AuditScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  row: { gap: 6, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
