/**
 * Link to OpenStreetMap (bulk): my selected places (the list's "Select" mode) or all of them, those
 * not linked to an OSM object, matched with the import's engine. The summary (confident, doubtful,
 * not found) fills in as the batches answer. The confident matches are listed to check before
 * linking: my name → the OSM name, the distance and the words in common, each ticked (untick a
 * wrong one), "Not this one" (that candidate is never proposed again for that place) or "Keep as
 * my point"; "Link the N selected" (in one change) works meanwhile, and so does the review of the
 * others. The links just made are listed, each with "Undo", and "Undo all". A status line says
 * when the servers are busy (retrying) rather than offline. Then the cuisine sub-tags of the
 * restaurants.
 *
 * The results are kept on this device (osmLink/lastRun.ts): opened again, the tool shows the last
 * search's summary, and "Retry the N not checked" asks only for the places that could not be
 * checked (or that moved, were renamed, or are new since); "Search again the N not found" adds
 * those; "Re-check everything" asks for all. Each line of the summary opens its places in the
 * review (osm-review.tsx, filtered).
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { haversineM } from '@triangulair/data';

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
import { applyLinks, confidentChoices, linkRecordsOf, markNotOnOsm, placesInScope, summarize, undoLinks, withoutCandidate, type LinkBatch, type PlaceMatch } from '../osmLink/match';
import { planResume, resumedMatches } from '../osmLink/lastRun';
import { forget, forgetLinks, keep, recordLinks, refuse } from '../osmLink/review';
import { dropFromRun, networkKey, updateInRun, useBulkMatch } from '../osmLink/useBulkMatch';
import { useLastRun } from '../osmLink/useLastRun';
import { updateReview, useReview } from '../osmLink/useReview';
import { Muted, StorageScreen } from '../storage/components';

/** A confident match to check: ticked or not, "Not this one", "Keep as my point". */
function MatchRow({ m, ticked, onToggle, onRefuse, onKeep }: { m: PlaceMatch; ticked: boolean; onToggle: () => void; onRefuse: () => void; onKeep: () => void }) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const nameDisplay = useNameDisplay();
  const best = m.candidates[0];
  // In the Latin alphabet, with the original (places/names.ts).
  const osm = best ? withOriginal(shownOsmName(best.name, best.tags, nameDisplay)) : '';
  return (
    <View style={[styles.row, { borderColor: c.border }]} testID={`osm-link-row-${m.name}`}>
      <Pressable onPress={onToggle} accessibilityRole="checkbox" aria-checked={ticked} accessibilityLabel={m.name} style={styles.rowMain} testID={`osm-link-check-${m.name}`}>
        <View style={[styles.check, { borderColor: ticked ? c.accent : c.textMuted, backgroundColor: ticked ? c.accent : 'transparent' }]}>
          {ticked && (
            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }} maxFontSizeMultiplier={1.4}>
              ✓
            </Text>
          )}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} testID={`osm-link-match-${m.name}`}>
            {best ? t('osmLink.matchRow', { mine: m.name, osm, distance: formatDistance(best.distanceM, tr) ?? '' }) : m.name}
          </Text>
          {best?.shared && best.shared.length > 0 && (
            <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID={`osm-link-shared-${m.name}`}>
              {t('osmLink.shared', { words: best.shared.join(', ') })}
            </Text>
          )}
        </View>
      </Pressable>
      <View style={styles.wrap}>
        <Button kind="secondary" label={t('osmLink.notThis')} onPress={onRefuse} testID={`osm-link-refuse-${m.name}`} />
        <Button kind="secondary" label={t('osmLink.keepMine')} onPress={onKeep} testID={`osm-link-keep-${m.name}`} />
      </View>
    </View>
  );
}

/** A line of the summary: opens its places in the review. */
function SummaryLine({ label, onPress, testID, muted = false, show }: { label: string; onPress: () => void; testID: string; muted?: boolean; show: boolean }) {
  const c = useUiColors();
  const { t } = useI18n();
  if (!show) {
    return (
      <Text style={[styles.line, { color: muted ? c.textMuted : c.text }]} maxFontSizeMultiplier={2} testID={testID}>
        {label}
      </Text>
    );
  }
  return (
    <Pressable onPress={onPress} accessibilityRole="link" accessibilityHint={t('osmLink.openListHint')} style={styles.lineRow} testID={`${testID}-open`}>
      <Text style={[styles.line, { color: muted ? c.textMuted : c.text, flexShrink: 1 }]} maxFontSizeMultiplier={2} testID={testID}>
        {label}
      </Text>
      <Text style={[styles.line, { color: c.accent }]} maxFontSizeMultiplier={2}>
        {t('osmLink.seeList')}
      </Text>
    </Pressable>
  );
}

function OsmLinkScreen() {
  const c = useUiColors();
  const tr = useI18n();
  const nameDisplay = useNameDisplay();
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
  const lastRun = useLastRun();
  // What the last search leaves: the results kept, the places to ask again (not checked, new, changed).
  const plan = useMemo(() => planResume(places, lastRun, review, Date.now()), [places, lastRun, review]);
  const resumed = run.status === 'idle' && plan.kept.length > 0;
  const notFound = useMemo(() => {
    const none = new Set(plan.kept.filter((m) => m.kind === 'none').map((m) => m.placeId));
    return places.filter((p) => none.has(p.id));
  }, [plan, places]);
  const order = useMemo(() => places.map((p) => p.id), [places]);
  const retry = () => void start(plan.recheck, { previous: plan.kept, order });
  const retryWithNone = () => {
    const none = new Set(notFound.map((p) => p.id));
    void start([...plan.recheck, ...notFound], { previous: plan.kept.filter((m) => !none.has(m.placeId)), order });
  };
  /** The review, showing only the places of one line of the summary. */
  const openList = (show: 'confident' | 'doubtful' | 'none' | 'failed') =>
    router.push({ pathname: '/osm-review', params: { show, ...(params.ids && { ids: params.ids }) } });
  const [batch, setBatch] = useState<LinkBatch | null>(null);
  const [undone, setUndone] = useState<number | null>(null);

  const running = run.status === 'running';
  const matches = useMemo(
    () => (run.status === 'done' || run.status === 'running' ? run.matches : resumed ? resumedMatches(plan, places) : []),
    [run, resumed, plan, places],
  );
  const network = run.status === 'idle' ? 'ok' : run.network;
  const summary = summarize(matches);
  const netKey = running || summary.failed > 0 ? networkKey(network, running) : null;
  // The confident matches I untick are not linked.
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const confident = matches.filter((m) => m.kind === 'confident');
  const ticked = useMemo(() => new Set(confident.map((m) => m.placeId).filter((id) => !unticked.has(id))), [confident, unticked]);
  const choices = useMemo(() => confidentChoices(matches, (id) => repo.getPlace(id), ticked), [matches, repo, ticked]);
  const toggle = (id: string) =>
    setUnticked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const refuseMatch = (m: PlaceMatch) => {
    const best = m.candidates[0];
    if (!best) return;
    updateReview((s) => refuse(s, m.placeId, best.ref));
    updateInRun(m.placeId, (x) => withoutCandidate(x, best.ref));
  };
  const keepMine = (m: PlaceMatch) => {
    updateReview((s) => keep(s, [m.placeId]));
    mutate((s) => markNotOnOsm(s, [m.placeId], true));
    dropFromRun([m.placeId]);
  };
  // The cuisines: of the places linked here, or of the selection, or of all my places.
  const cuisineScope = useMemo(
    () => (batch ? batch.links.map((l) => l.to) : ids ?? repo.queryPlaces({ source: 'mine' }).map((h) => h.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [batch, ids, repo, version],
  );

  const link = () => {
    const b = mutate((s) => applyLinks(s, choices));
    updateReview((s) => recordLinks(forget(s, b.links.map((l) => l.from.id)), linkRecordsOf(b, { auto: true, via: 'bulk', at: Date.now() })));
    setBatch(b);
    setUndone(null);
    // While matching goes on, only the linked places leave its list.
    if (running) dropFromRun(b.links.map((l) => l.from.id));
    else reset();
  };
  const undo = () => {
    if (!batch) return;
    const n = mutate((s) => undoLinks(s, batch));
    updateReview((s) => forgetLinks(s, batch.links.map((l) => l.to)));
    setBatch(null);
    setUndone(n);
  };
  /** Undoes one link of the batch: the others stay. */
  const undoOne = (to: string) => {
    if (!batch) return;
    const one = batch.links.filter((l) => l.to === to);
    const n = mutate((s) => undoLinks(s, { links: one }));
    updateReview((s) => forgetLinks(s, [to]));
    const rest = batch.links.filter((l) => l.to !== to);
    setBatch(rest.length > 0 ? { links: rest } : null);
    setUndone(n);
  };

  return (
    <StorageScreen title={t('osmLink.title')} testID="osm-link-screen">
      <Muted>{t('osmLink.help')}</Muted>
      {batch && (
        <Card testID="osm-link-history">
          <View style={styles.wrap} testID="osm-link-done">
            <View style={{ flexShrink: 1 }}>
              <Banner>{t('osmLink.linked', { count: batch.links.length })}</Banner>
            </View>
            <Button kind="secondary" label={t('osmLink.undoAll')} onPress={undo} testID="osm-link-undo" />
          </View>
          <Muted>{t('osmLink.lastBatch')}</Muted>
          {batch.links.map((l) => (
            <View key={l.to} style={styles.wrap} testID={`osm-link-linked-${l.from.name}`}>
              <Text style={{ color: c.text, fontSize: 14, flexShrink: 1 }} maxFontSizeMultiplier={2}>
                {t('osmLink.matchRow', { mine: l.from.name, osm: withOriginal(shownOsmName(l.name, repo.getPlace(l.to)?.osmTags, nameDisplay)), distance: formatDistance(Math.round(haversineM(l.from, repo.getPlace(l.to) ?? l.from)), tr) ?? '' })}
              </Text>
              <Button kind="secondary" label={t('osmLink.undoRow')} onPress={() => undoOne(l.to)} testID={`osm-link-undo-${l.from.name}`} />
            </View>
          ))}
        </Card>
      )}
      {undone !== null && <Banner testID="osm-link-undone">{t('osmLink.undone', { count: undone })}</Banner>}

      <Card testID="osm-link-scope">
        <Strong testID="osm-link-count">{t(ids ? 'osmLink.scopeSelected' : 'osmLink.scopeAll', { count: places.length })}</Strong>
        {kept.size > 0 && <Muted>{t('osmLink.keptNote', { count: kept.size })}</Muted>}
        {run.status === 'running' ? (
          <>
            <Muted testID="osm-link-progress">
              {t(run.phase === 'patient' ? 'osmLink.progressPatient' : 'osmLink.progress', { done: run.done, total: run.total })}
            </Muted>
            <View style={styles.wrap}>
              <Button kind="secondary" label={t('common.cancel')} onPress={cancel} testID="osm-link-cancel" />
            </View>
          </>
        ) : (
          places.length > 0 &&
          run.status !== 'done' &&
          !resumed && (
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

      {(run.status === 'done' || resumed || (running && matches.length > 0)) && (
        <Card testID="osm-link-summary">
          <Strong>{t(running ? 'osmLink.summarySoFar' : 'osmLink.summaryTitle', { count: summary.total })}</Strong>
          {resumed && <Muted testID="osm-link-last-run">{t('osmLink.lastRun', { date: new Date(plan.at).toLocaleString(tr.locale) })}</Muted>}
          <SummaryLine label={t('osmLink.confident', { count: summary.confident })} show={summary.confident > 0} onPress={() => openList('confident')} testID="osm-link-confident" />
          {confident.length > 0 && <Muted>{t('osmLink.confidentHelp')}</Muted>}
          {confident.map((m) => (
            <MatchRow key={m.placeId} m={m} ticked={ticked.has(m.placeId)} onToggle={() => toggle(m.placeId)} onRefuse={() => refuseMatch(m)} onKeep={() => keepMine(m)} />
          ))}
          <SummaryLine label={t('osmLink.doubtful', { count: summary.doubtful })} show={summary.doubtful > 0} onPress={() => openList('doubtful')} testID="osm-link-doubtful" />
          <SummaryLine label={t('osmLink.none', { count: summary.none })} show={summary.none > 0} onPress={() => openList('none')} testID="osm-link-none" />
          {summary.failed > 0 && (
            <SummaryLine
              label={t(resumed ? 'osmLink.notChecked' : 'osmLink.failed', { count: summary.failed })}
              show
              muted
              onPress={() => openList('failed')}
              testID="osm-link-failed"
            />
          )}
          <View style={styles.wrap}>
            {confident.length > 0 && <Button label={t('osmLink.linkSelected', { count: choices.length })} onPress={link} disabled={choices.length === 0} testID="osm-link-confirm" />}
          </View>
          {!running && (
            <View style={styles.wrap}>
              {plan.recheck.length > 0 && <Button label={t('osmLink.retryFailed', { count: plan.recheck.length })} onPress={retry} testID="osm-link-retry" />}
              {notFound.length > 0 && <Button kind="secondary" label={t('osmLink.retryNone', { count: notFound.length })} onPress={retryWithNone} testID="osm-link-retry-none" />}
              <Button kind="secondary" label={t('osmLink.again')} onPress={() => void start(places)} testID="osm-link-again" />
            </View>
          )}
          <Muted>{t('osmLink.keeps')}</Muted>
        </Card>
      )}

      <View style={styles.wrap}>
        <Button kind="secondary" label={t('osmLink.review')} onPress={() => router.push('/osm-review')} testID="osm-link-review" />
        <Button kind="secondary" label={t('osmLink.audit')} onPress={() => router.push('/osm-audit')} testID="osm-link-audit" />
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
  lineRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: 44 },
  row: { gap: 6, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
