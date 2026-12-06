/**
 * Link to OpenStreetMap (bulk): my selected places (the list's "Select" mode) or all of them, those
 * not linked to an OSM object, matched with the import's engine. The summary (confident, doubtful,
 * not found) fills in as the batches answer; "Link the N confident matches" (in one change, with
 * "Undo") works meanwhile, and so does the review of the others. A status line says when the
 * servers are busy (retrying) rather than offline. Then the cuisine sub-tags of the restaurants.
 */
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { DataGate } from '../components/DataGate';
import { Banner, Button } from '../components/ui';
import { Card, Strong } from '../contacts/ui';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { formatDistance } from '../places/card';
import { shownOsmName, withOriginal } from '../places/names';
import { useNameDisplay } from '../places/useNames';
import { CuisineBulk } from '../osmLink/CuisineBulk';
import { applyLinks, confidentChoices, placesInScope, summarize, undoLinks, type LinkBatch, type PlaceMatch } from '../osmLink/match';
import { forget } from '../osmLink/review';
import { dropFromRun, networkKey, useBulkMatch } from '../osmLink/useBulkMatch';
import { updateReview, useReview } from '../osmLink/useReview';
import { Muted, StorageScreen } from '../storage/components';

function MatchRow({ m }: { m: PlaceMatch }) {
  const c = useUiColors();
  const tr = useI18n();
  const nameDisplay = useNameDisplay();
  const best = m.candidates[0];
  // In the Latin alphabet, with the original (places/names.ts).
  const osm = best ? withOriginal(shownOsmName(best.name, best.tags, nameDisplay)) : '';
  return (
    <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} testID={`osm-link-match-${m.name}`}>
      {best ? tr.t('osmLink.matchRow', { mine: m.name, osm, distance: formatDistance(best.distanceM, tr) ?? '' }) : m.name}
    </Text>
  );
}

function OsmLinkScreen() {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const router = useRouter();
  const params = useLocalSearchParams<{ ids?: string }>();
  const { repo, version, mutate } = useData();
  const review = useReview();
  const ids = useMemo(() => (params.ids ? params.ids.split(',').filter(Boolean) : null), [params.ids]);
  const kept = useMemo(() => new Set(review.kept), [review.kept]);
  const places = useMemo(
    () => placesInScope(repo, ids, kept),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version, ids, kept],
  );
  const { run, start, cancel, reset } = useBulkMatch();
  const [batch, setBatch] = useState<LinkBatch | null>(null);
  const [undone, setUndone] = useState<number | null>(null);

  const running = run.status === 'running';
  const matches = run.status === 'done' || run.status === 'running' ? run.matches : [];
  const network = run.status === 'idle' ? 'ok' : run.network;
  const summary = summarize(matches);
  const netKey = running || summary.failed > 0 ? networkKey(network, running) : null;
  const choices = useMemo(() => confidentChoices(matches, (id) => repo.getPlace(id)), [matches, repo]);
  const confident = matches.filter((m) => m.kind === 'confident');
  // The cuisines: of the places linked here, or of the selection, or of all my places.
  const cuisineScope = useMemo(
    () => (batch ? batch.links.map((l) => l.to) : ids ?? repo.queryPlaces({ source: 'mine' }).map((h) => h.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [batch, ids, repo, version],
  );

  const link = () => {
    const b = mutate((s) => applyLinks(s, choices));
    updateReview((s) => forget(s, b.links.map((l) => l.from.id)));
    setBatch(b);
    setUndone(null);
    // While matching goes on, only the linked places leave its list.
    if (running) dropFromRun(b.links.map((l) => l.from.id));
    else reset();
  };
  const undo = () => {
    if (!batch) return;
    const n = mutate((s) => undoLinks(s, batch));
    setBatch(null);
    setUndone(n);
  };

  return (
    <StorageScreen title={t('osmLink.title')} testID="osm-link-screen">
      <Muted>{t('osmLink.help')}</Muted>
      {batch && (
        <View style={styles.wrap} testID="osm-link-done">
          <View style={{ flexShrink: 1 }}>
            <Banner>{t('osmLink.linked', { count: batch.links.length })}</Banner>
          </View>
          <Button kind="secondary" label={t('card.undo')} onPress={undo} testID="osm-link-undo" />
        </View>
      )}
      {undone !== null && <Banner testID="osm-link-undone">{t('osmLink.undone', { count: undone })}</Banner>}

      <Card testID="osm-link-scope">
        <Strong testID="osm-link-count">{t(ids ? 'osmLink.scopeSelected' : 'osmLink.scopeAll', { count: places.length })}</Strong>
        {kept.size > 0 && <Muted>{t('osmLink.keptNote', { count: kept.size })}</Muted>}
        {run.status === 'running' ? (
          <>
            <Muted testID="osm-link-progress">{t('osmLink.progress', { done: run.done, total: run.total })}</Muted>
            <View style={styles.wrap}>
              <Button kind="secondary" label={t('common.cancel')} onPress={cancel} testID="osm-link-cancel" />
            </View>
          </>
        ) : (
          places.length > 0 &&
          run.status !== 'done' && (
            <View style={styles.wrap}>
              <Button label={t('osmLink.start')} onPress={() => void start(places)} testID="osm-link-start" />
            </View>
          )
        )}
        {netKey && (
          <Banner tone="warning" testID="osm-link-network">
            {t(netKey)}
          </Banner>
        )}
        {run.status === 'error' && <Banner tone="warning">{t('osmLink.error')}</Banner>}
      </Card>

      {(run.status === 'done' || (running && matches.length > 0)) && (
        <Card testID="osm-link-summary">
          <Strong>{t(running ? 'osmLink.summarySoFar' : 'osmLink.summaryTitle', { count: summary.total })}</Strong>
          <Text style={[styles.line, { color: c.text }]} maxFontSizeMultiplier={2} testID="osm-link-confident">
            {t('osmLink.confident', { count: summary.confident })}
          </Text>
          {confident.map((m) => (
            <MatchRow key={m.placeId} m={m} />
          ))}
          <Text style={[styles.line, { color: c.text }]} maxFontSizeMultiplier={2} testID="osm-link-doubtful">
            {t('osmLink.doubtful', { count: summary.doubtful })}
          </Text>
          <Text style={[styles.line, { color: c.text }]} maxFontSizeMultiplier={2} testID="osm-link-none">
            {t('osmLink.none', { count: summary.none })}
          </Text>
          {summary.failed > 0 && (
            <Text style={[styles.line, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="osm-link-failed">
              {t('osmLink.failed', { count: summary.failed })}
            </Text>
          )}
          <View style={styles.wrap}>
            {choices.length > 0 && <Button label={t('osmLink.linkConfident', { count: choices.length })} onPress={link} testID="osm-link-confirm" />}
            {!running && <Button kind="secondary" label={t('osmLink.again')} onPress={() => void start(places)} testID="osm-link-again" />}
          </View>
          <Muted>{t('osmLink.keeps')}</Muted>
        </Card>
      )}

      <View style={styles.wrap}>
        <Button kind="secondary" label={t('osmLink.review')} onPress={() => router.push('/osm-review')} testID="osm-link-review" />
      </View>

      <CuisineBulk placeIds={cuisineScope} />
    </StorageScreen>
  );
}

export default function OsmLinkRoute() {
  return (
    <DataGate>
      <OsmLinkScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  line: { fontSize: 15, fontWeight: '600', marginTop: 4 },
});
