/**
 * Places not linked to OpenStreetMap: review them in bulk (a list with checkboxes: link to the
 * suggestion, skip, keep as my point) or one by one (my place and its candidates on a small map,
 * with distance and name similarity: Link, Another candidate, Keep as my point, Next). What I
 * decide and the candidates found are kept on this device (osmLink/review.ts).
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import type { PlaceRecord } from '@triangulair/data';

import { DataGate } from '../components/DataGate';
import Map from '../components/map/Map';
import { useBaseMap } from '../components/map/useBaseMap';
import type { MapPin } from '../components/map/types';
import { MapAttribution } from '../components/MapAttribution';
import { Banner, Button, Segmented } from '../components/ui';
import { Card, Strong } from '../contacts/ui';
import { useData } from '../data/DataProvider';
import { useIsDark, useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { formatDistance } from '../places/card';
import { fitCamera } from '../places/camera';
import { applyLinks, linkRecordsOf, placesInScope, undoLinks, type LinkBatch, type LinkCandidate } from '../osmLink/match';
import { currentOf, forget, forgetLinks, keep, nextOf, progressOf, reconsider, recordLinks, reviewQueue, skip, type StoredMatch } from '../osmLink/review';
import { networkKey, useBulkMatch } from '../osmLink/useBulkMatch';
import { updateReview, useReview } from '../osmLink/useReview';
import { Muted, StorageScreen } from '../storage/components';
import { iconPath } from '../theme/tags';
import { shownOsmName, withOriginal, type NameDisplay } from '../places/names';
import { useNameDisplay } from '../places/useNames';

type Mode = 'list' | 'queue';

const MINE_COLOR = '#2563EB';
const CANDIDATE_COLOR = '#9CA3AF';
const CHOSEN_COLOR = '#16A34A';

/** A candidate: its name (in the Latin alphabet, with the original: places/names.ts), distance, similarity and the words in common; or only a place nearby. */
function candidateLine(c: LinkCandidate | Omit<LinkCandidate, 'tags'>, tr: ReturnType<typeof useI18n>, d: NameDisplay): string {
  const name = withOriginal(shownOsmName(c.name, 'tags' in c ? c.tags : null, d));
  const distance = formatDistance(c.distanceM, tr) ?? '';
  if (c.nearby) return tr.t('osmReview.nearbyCandidate', { name, distance });
  const line = tr.t('osmReview.candidate', { name, distance, similarity: Math.round(c.similarity * 100) });
  return c.shared && c.shared.length > 0 ? `${line} · ${tr.t('osmLink.shared', { words: c.shared.join(', ') })}` : line;
}

/** The suggestion of a stored match: its first candidate, unless it is only a place nearby. */
const suggestionOf = (m: StoredMatch | undefined) => (m?.candidates[0] && !m.candidates[0].nearby ? m.candidates[0] : undefined);

/** My place and its candidates, the chosen one highlighted. */
function CandidatesMap({ place, candidates, chosen }: { place: PlaceRecord; candidates: readonly Omit<LinkCandidate, 'tags'>[]; chosen: number }) {
  const c = useUiColors();
  const dark = useIsDark();
  const baseMap = useBaseMap(dark);
  const nameDisplay = useNameDisplay();
  const [width, setWidth] = useState(0);
  const pins = useMemo<MapPin[]>(
    () => [
      { id: place.id, lat: place.lat, lon: place.lon, label: place.name, colors: [MINE_COLOR], iconPath: iconPath('fallback'), faded: false, greyed: false },
      ...candidates.map((x, i) => ({
        id: `cand-${i}`,
        lat: x.lat,
        lon: x.lon,
        label: shownOsmName(x.name, null, nameDisplay).name,
        colors: [i === chosen ? CHOSEN_COLOR : CANDIDATE_COLOR],
        iconPath: iconPath('fallback'),
        faded: i !== chosen,
        greyed: false,
      })),
    ],
    [place, candidates, chosen, nameDisplay],
  );
  const camera = useMemo(() => {
    if (width === 0) return null;
    const cam = fitCamera(pins, { width: Math.max(80, width - 60), height: 140, maxZoom: 18, fallback: { center: { lat: place.lat, lon: place.lon }, zoom: 17 } });
    return { ...cam, key: Math.round(width) + chosen };
  }, [pins, width, place, chosen]);
  return (
    <View style={[styles.map, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} testID="osm-review-map">
      {camera && <Map baseMap={baseMap} center={camera.center} zoom={camera.zoom} camera={camera} pins={pins} selectedPinId={`cand-${chosen}`} />}
      <MapAttribution bottom={4} right={6} />
    </View>
  );
}

function ReviewList({
  queue,
  placeOf,
  matches,
  onLink,
  onSkip,
  onKeep,
}: {
  queue: string[];
  placeOf: (id: string) => PlaceRecord | null;
  matches: Record<string, StoredMatch>;
  onLink: (ids: string[]) => void;
  onSkip: (ids: string[]) => void;
  onKeep: (ids: string[]) => void;
}) {
  const c = useUiColors();
  const tr = useI18n();
  const nameDisplay = useNameDisplay();
  const { t } = tr;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const ids = queue.filter((id) => picked.has(id));
  const linkable = ids.filter((id) => suggestionOf(matches[id]) && !suggestionOf(matches[id])!.alreadyMine);
  const all = queue.length > 0 && queue.every((id) => picked.has(id));
  const done = (fn: (ids: string[]) => void, list: string[]) => {
    fn(list);
    setPicked(new Set());
  };
  return (
    <View style={{ gap: 8 }} testID="osm-review-list">
      <View style={styles.wrap}>
        <Button kind="secondary" label={all ? t('osmReview.selectNone') : t('osmReview.selectAll')} onPress={() => setPicked(all ? new Set() : new Set(queue))} testID="osm-review-select-all" />
      </View>
      {queue.map((id) => {
        const p = placeOf(id);
        if (!p) return null;
        const m = matches[id];
        const best = suggestionOf(m);
        const nearby = m?.candidates.filter((x) => x.nearby) ?? [];
        const ticked = picked.has(id);
        return (
          <Pressable
            key={id}
            onPress={() =>
              setPicked((cur) => {
                const next = new Set(cur);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            accessibilityRole="checkbox"
            aria-checked={ticked}
            accessibilityLabel={p.name}
            style={[styles.row, { borderColor: c.border, backgroundColor: c.surface }]}
            testID={`osm-review-row-${p.name}`}
          >
            <View style={[styles.check, { borderColor: ticked ? c.accent : c.textMuted, backgroundColor: ticked ? c.accent : 'transparent' }]}>
              {ticked && (
                <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }} maxFontSizeMultiplier={1.4}>
                  ✓
                </Text>
              )}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                {p.name}
              </Text>
              <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                {best ? candidateLine(best, tr, nameDisplay) : m ? t('osmReview.noCandidate') : t('osmReview.notSearched')}
                {best?.alreadyMine ? ` · ${t('osmReview.alreadyMine')}` : ''}
              </Text>
              {!best && nearby.length > 0 && (
                <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2} testID={`osm-review-nearby-${p.name}`}>
                  {t('osmReview.nearby', { names: nearby.map((x) => `${withOriginal(shownOsmName(x.name, null, nameDisplay))} (${formatDistance(x.distanceM, tr) ?? ''})`).join(', ') })}
                </Text>
              )}
            </View>
          </Pressable>
        );
      })}
      {ids.length > 0 && (
        <View style={[styles.wrap, styles.bar, { borderColor: c.border, backgroundColor: c.surface }]} testID="osm-review-bulk">
          <Button label={t('osmReview.linkSuggested', { count: linkable.length })} onPress={() => done(onLink, linkable)} disabled={linkable.length === 0} testID="osm-review-bulk-link" />
          <Button kind="secondary" label={t('osmReview.skip', { count: ids.length })} onPress={() => done(onSkip, ids)} testID="osm-review-bulk-skip" />
          <Button kind="secondary" label={t('osmReview.keepMany', { count: ids.length })} onPress={() => done(onKeep, ids)} testID="osm-review-bulk-keep" />
        </View>
      )}
    </View>
  );
}

function ReviewQueue({
  queue,
  current,
  placeOf,
  matches,
  onLink,
  onKeep,
  onNext,
}: {
  queue: string[];
  current: string | null;
  placeOf: (id: string) => PlaceRecord | null;
  matches: Record<string, StoredMatch>;
  onLink: (id: string, candidate: Omit<LinkCandidate, 'tags'>) => void;
  onKeep: (id: string) => void;
  onNext: (id: string) => void;
}) {
  const c = useUiColors();
  const tr = useI18n();
  const nameDisplay = useNameDisplay();
  const { t } = tr;
  const [chosen, setChosen] = useState<{ id: string | null; i: number }>({ id: null, i: 0 });
  const place = current ? placeOf(current) : null;
  if (!current || !place) return <Muted testID="osm-review-empty">{t('osmReview.empty')}</Muted>;
  const candidates = matches[current]?.candidates ?? [];
  const i = chosen.id === current ? Math.min(chosen.i, Math.max(0, candidates.length - 1)) : 0;
  const cand = candidates[i];
  return (
    <Card testID="osm-review-card">
      <Muted testID="osm-review-position">{t('osmReview.position', { n: queue.indexOf(current) + 1, total: queue.length })}</Muted>
      <Strong testID="osm-review-name">{place.name}</Strong>
      {candidates.length > 0 ? (
        <>
          <CandidatesMap place={place} candidates={candidates} chosen={i} />
          {candidates.map((x, k) => (
            <Text
              key={`${x.ref.type}/${x.ref.id}`}
              style={{ color: k === i ? c.text : c.textMuted, fontSize: 14, fontWeight: k === i ? '700' : '400' }}
              maxFontSizeMultiplier={2}
              testID={k === i ? 'osm-review-chosen' : undefined}
            >
              {`${k === i ? '● ' : '○ '}${candidateLine(x, tr, nameDisplay)}${x.alreadyMine ? ` · ${t('osmReview.alreadyMine')}` : ''}`}
            </Text>
          ))}
        </>
      ) : (
        <Muted testID="osm-review-no-candidate">{matches[current] ? t('osmReview.noCandidate') : t('osmReview.notSearched')}</Muted>
      )}
      <View style={styles.wrap}>
        {cand && <Button label={t('osmReview.link', { name: shownOsmName(cand.name, null, nameDisplay).name })} onPress={() => onLink(current, cand)} testID="osm-review-link" />}
        {candidates.length > 1 && (
          <Button kind="secondary" label={t('osmReview.another')} onPress={() => setChosen({ id: current, i: (i + 1) % candidates.length })} testID="osm-review-another" />
        )}
        <Button kind="secondary" label={t('osmReview.keep')} onPress={() => onKeep(current)} testID="osm-review-keep" />
        <Button kind="secondary" label={t('osmReview.next')} onPress={() => onNext(current)} testID="osm-review-next" />
      </View>
    </Card>
  );
}

function OsmReviewScreen() {
  const tr = useI18n();
  const { t } = tr;
  const { repo, version, mutate } = useData();
  const review = useReview();
  const [mode, setMode] = useState<Mode>('list');
  const [batch, setBatch] = useState<LinkBatch | null>(null);
  const { run, start } = useBulkMatch();
  // Every place of mine not linked to OpenStreetMap (kept ones included: the queue leaves them out).
  const places = useMemo(
    () => placesInScope(repo, null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version],
  );
  const byId = useMemo(() => new globalThis.Map(places.map((p) => [p.id, p])), [places]);
  const placeOf = (id: string) => byId.get(id) ?? null;
  const ids = useMemo(() => places.map((p) => p.id), [places]);
  const queue = useMemo(() => reviewQueue(review, ids), [review, ids]);
  const current = currentOf(review, queue);
  const progress = progressOf(review, ids);
  const notSearched = queue.filter((id) => !review.matches[id]);

  const link = (pairs: { id: string; candidate: Omit<LinkCandidate, 'tags'> }[]) => {
    const choices = pairs.map((p) => ({ from: placeOf(p.id), to: p.candidate })).filter((x): x is { from: PlaceRecord; to: LinkCandidate } => !!x.from);
    if (choices.length === 0) return;
    const after = current ? nextOf(queue, current) : null;
    const b = mutate((s) => applyLinks(s, choices));
    updateReview((s) => {
      const next = recordLinks(forget(s, b.links.map((l) => l.from.id)), linkRecordsOf(b, { auto: false, via: 'review', at: Date.now() }));
      return pairs.some((p) => p.id === current) ? { ...next, current: after } : next;
    });
    setBatch(b);
  };
  const undo = () => {
    if (!batch) return;
    mutate((s) => undoLinks(s, batch));
    updateReview((s) => forgetLinks(s, batch.links.map((l) => l.to)));
    setBatch(null);
  };

  return (
    <StorageScreen title={t('osmReview.title')} testID="osm-review-screen">
      <Muted>{t('osmReview.help')}</Muted>
      <Muted testID="osm-review-progress">{t('osmReview.progress', { open: queue.length, kept: progress.kept })}</Muted>
      {batch && (
        <View style={styles.wrap} testID="osm-review-done">
          <View style={{ flexShrink: 1 }}>
            <Banner>{t('osmLink.linked', { count: batch.links.length })}</Banner>
          </View>
          <Button kind="secondary" label={t('card.undo')} onPress={undo} testID="osm-review-undo" />
        </View>
      )}
      {notSearched.length > 0 && (
        <View style={styles.wrap}>
          {run.status === 'running' ? (
            <Muted testID="osm-review-searching">{t('osmLink.progress', { done: run.done, total: run.total })}</Muted>
          ) : (
            <Button
              kind="secondary"
              label={t('osmReview.search', { count: notSearched.length })}
              onPress={() => void start(notSearched.map((id) => byId.get(id)!).filter(Boolean))}
              testID="osm-review-search"
            />
          )}
        </View>
      )}
      {run.status === 'running' && notSearched.length === 0 && (
        <Muted testID="osm-review-searching">{t('osmLink.progress', { done: run.done, total: run.total })}</Muted>
      )}
      {run.status === 'running' && networkKey(run.network, true) && (
        <Banner tone="warning" testID="osm-review-network">
          {t(networkKey(run.network, true)!)}
        </Banner>
      )}
      {run.status === 'error' && <Banner tone="warning">{t('osmLink.error')}</Banner>}
      {review.kept.length > 0 && (
        <View style={styles.wrap}>
          <Button kind="secondary" label={t('osmReview.reconsider', { count: progress.kept })} onPress={() => updateReview((s) => reconsider(s, s.kept))} testID="osm-review-reconsider" />
        </View>
      )}
      <Segmented
        options={[
          { value: 'list' as Mode, label: t('osmReview.modeList') },
          { value: 'queue' as Mode, label: t('osmReview.modeQueue') },
        ]}
        value={mode}
        onChange={setMode}
        testID="osm-review-mode"
      />
      {mode === 'list' ? (
        <ReviewList
          queue={queue}
          placeOf={placeOf}
          matches={review.matches}
          onLink={(list) => link(list.map((id) => ({ id, candidate: suggestionOf(review.matches[id])! })).filter((x) => !!x.candidate))}
          onSkip={(list) => updateReview((s) => skip(s, list))}
          onKeep={(list) => updateReview((s) => keep(s, list))}
        />
      ) : (
        <ReviewQueue
          queue={queue}
          current={current}
          placeOf={placeOf}
          matches={review.matches}
          onLink={(id, candidate) => link([{ id, candidate }])}
          onKeep={(id) => {
            const after = nextOf(queue, id);
            updateReview((s) => ({ ...keep(s, [id]), current: after }));
          }}
          onNext={(id) => {
            const after = nextOf(queue, id);
            updateReview((s) => ({ ...skip(s, [id]), current: after }));
          }}
        />
      )}
    </StorageScreen>
  );
}

export default function OsmReviewRoute() {
  return (
    <DataGate>
      <OsmReviewScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, minHeight: 56 },
  check: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  bar: { padding: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  map: { height: 200, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
});
