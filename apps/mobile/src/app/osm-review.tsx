/**
 * Places not linked to OpenStreetMap: review them in bulk (a list with checkboxes: link to the
 * suggestion, skip, keep as my point; "Review" opens one in the one-by-one view) or one by one:
 * my place ("Mine", my pin) and its numbered candidates on a small map that fits them again for
 * each place, the details of my place and of the candidate shown side by side (stacked on a
 * phone); Link, Another candidate (or tap a number), Keep as my point, Next (osmLink/reviewMap.ts).
 * What I decide and the candidates found are kept on this device (osmLink/review.ts).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import type { PlaceRecord } from '@triangulair/data';

import { DataGate } from '../components/DataGate';
import Map from '../components/map/Map';
import { useBaseMap } from '../components/map/useBaseMap';
import type { MapRegion } from '../components/map/types';
import { MapAttribution } from '../components/MapAttribution';
import { Banner, Button, Segmented } from '../components/ui';
import { Card, Strong } from '../contacts/ui';
import { useData } from '../data/DataProvider';
import { getSetting } from '../data/deviceSettings';
import { useFactsLookup, useTags } from '../data/usePlaces';
import { useIsDark, useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { LAST_IMPORT_KEY } from '../importExport/logic';
import { buildPin } from '../pins/build';
import { categoryLabel, formatDistance } from '../places/card';
import { categoryOf, EMPTY_FILTER } from '../places/filters';
import { applyLinks, linkRecordsOf, placesInScope, undoLinks, type LinkBatch, type LinkCandidate } from '../osmLink/match';
import { currentOf, forget, forgetLinks, keep, nextOf, progressOf, reconsider, recordLinks, reviewQueue, skip, type StoredCandidate, type StoredMatch } from '../osmLink/review';
import { CANDIDATE_COLOR, MIN_LABELLED_LINE_PX, SHOWN_COLOR, candidateDetails, candidatePinId, mineDetails, pixelsApart, reviewCamera, reviewMapModel } from '../osmLink/reviewMap';
import { networkKey, useBulkMatch } from '../osmLink/useBulkMatch';
import { updateReview, useReview } from '../osmLink/useReview';
import { Muted, StorageScreen } from '../storage/components';
import { iconPath } from '../theme/tags';
import { shownOsmName, withOriginal, type NameDisplay } from '../places/names';
import { useNameDisplay } from '../places/useNames';

type Mode = 'list' | 'queue';

/** A candidate: its name (in the Latin alphabet, with the original: places/names.ts), distance, similarity and the words in common; or only a place nearby. */
function candidateLine(c: StoredCandidate, tr: ReturnType<typeof useI18n>, d: NameDisplay): string {
  const name = withOriginal(shownOsmName(c.name, c.info?.names ?? null, d));
  const distance = formatDistance(c.distanceM, tr) ?? '';
  if (c.nearby) return tr.t('osmReview.nearbyCandidate', { name, distance });
  const line = tr.t('osmReview.candidate', { name, distance, similarity: Math.round(c.similarity * 100) });
  return c.shared && c.shared.length > 0 ? `${line} · ${tr.t('osmLink.shared', { words: c.shared.join(', ') })}` : line;
}

/** The suggestion of a stored match: its first candidate, unless it is only a place nearby. */
const suggestionOf = (m: StoredMatch | undefined): StoredCandidate | undefined => (m?.candidates[0] && !m.candidates[0].nearby ? m.candidates[0] : undefined);

/** Web only: data attributes for the end-to-end tests (`data-*`). */
const dataSet = (d: Record<string, string>) => (Platform.OS === 'web' ? { dataSet: d } : {});

/** The last import's report, when kept on this device (where my place may come from). */
function lastImportOf(): { format: string; at: number; createdPlaceIds: string[] } | null {
  try {
    const r = JSON.parse(getSetting(LAST_IMPORT_KEY) ?? '') as { format?: unknown; at?: unknown; createdPlaceIds?: unknown };
    return typeof r.format === 'string' && typeof r.at === 'number' && Array.isArray(r.createdPlaceIds)
      ? { format: r.format, at: r.at, createdPlaceIds: r.createdPlaceIds.filter((x): x is string => typeof x === 'string') }
      : null;
  } catch {
    return null;
  }
}

const MAP_HEIGHT = 220;

/**
 * My place ("Mine", my pin) and its numbered candidates on a small map, the one shown highlighted
 * and joined to my place by a dashed line with the distance. The camera fits them again whenever
 * the place, its candidates, the candidate shown or the map's size change (reviewMap.ts).
 */
function CandidatesMap({ place, candidates, chosen, onChoose }: { place: PlaceRecord; candidates: readonly StoredCandidate[]; chosen: number; onChoose: (i: number) => void }) {
  const c = useUiColors();
  const tr = useI18n();
  const dark = useIsDark();
  const baseMap = useBaseMap(dark);
  const nameDisplay = useNameDisplay();
  const lookup = useFactsLookup();
  const { tags, byId } = useTags();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [region, setRegion] = useState<MapRegion | null>(null);
  const shown = candidates[chosen];
  // The camera first (it fits my place and every candidate), then whether the line is long enough
  // at that zoom to carry the distance.
  const points = useMemo(() => [{ lat: place.lat, lon: place.lon }, ...candidates.map((x) => ({ lat: x.lat, lon: x.lon }))], [place.lat, place.lon, candidates]);
  const camera = useMemo(() => reviewCamera(place.id, points, candidates, chosen, size), [place.id, points, candidates, chosen, size]);
  const roomy = !!shown && !!camera && pixelsApart(place, shown, camera.zoom) >= MIN_LABELLED_LINE_PX;
  const distance = shown && roomy ? formatDistance(shown.distanceM, tr) : null;
  const model = useMemo(() => {
    const facts = lookup(place.id);
    const look = facts ? buildPin({ facts, match: 'match' }, EMPTY_FILTER, tags, byId, false) : { colors: [], iconPath: iconPath('fallback') };
    return reviewMapModel({
      place: { id: place.id, name: place.myName || place.name, lat: place.lat, lon: place.lon },
      mine: look,
      candidates,
      chosen,
      nameDisplay,
      labels: {
        mine: tr.t('osmReview.mine'),
        minePin: (name) => tr.t('osmReview.minePin', { name }),
        candidatePin: (n, name) => tr.t('osmReview.candidatePin', { n, name }),
        distance,
      },
    });
  }, [place, candidates, chosen, nameDisplay, lookup, tags, byId, tr, distance]);
  const onPinPress = (id: string) => {
    const i = candidates.findIndex((x) => candidatePinId(x) === id);
    if (i >= 0) onChoose(i);
  };
  const fmt = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  return (
    <View
      style={[styles.map, { borderColor: c.border, backgroundColor: c.surfaceAlt }]}
      onLayout={(e: LayoutChangeEvent) => {
        const { width, height } = e.nativeEvent.layout;
        setSize((cur) => (Math.round(cur.width) === Math.round(width) && Math.round(cur.height) === Math.round(height) ? cur : { width, height }));
      }}
      testID="osm-review-map"
      {...dataSet({
        placeId: place.id,
        ...(camera && { fitCenter: fmt(camera.center), fitZoom: String(camera.zoom) }),
        ...(region && { center: fmt(region.center), zoom: region.zoom.toFixed(2) }),
      })}
    >
      {camera && (
        <Map
          baseMap={baseMap}
          center={camera.center}
          zoom={camera.zoom}
          camera={camera}
          pins={model.pins}
          shapes={model.shapes}
          selectedPinId={model.selectedPinId}
          onPinPress={onPinPress}
          onRegionChange={setRegion}
        />
      )}
      <MapAttribution bottom={4} right={6} />
    </View>
  );
}

/** What the marks on the map are. */
function Legend({ mineColor, hasCandidates }: { mineColor: string; hasCandidates: boolean }) {
  const c = useUiColors();
  const { t } = useI18n();
  const text = { color: c.textMuted, fontSize: 12 } as const;
  return (
    <View style={styles.legend} testID="osm-review-legend">
      <View style={styles.legendItem}>
        <View style={[styles.legendPin, { backgroundColor: mineColor }]} />
        <Text style={text} maxFontSizeMultiplier={1.6}>
          {t('osmReview.legendMine')}
        </Text>
      </View>
      {hasCandidates && (
        <>
          <View style={styles.legendItem}>
            <View style={[styles.legendChip, { backgroundColor: SHOWN_COLOR }]}>
              <Text style={styles.legendChipText} maxFontSizeMultiplier={1}>
                1
              </Text>
            </View>
            <View style={[styles.legendChip, { backgroundColor: CANDIDATE_COLOR }]}>
              <Text style={styles.legendChipText} maxFontSizeMultiplier={1}>
                2
              </Text>
            </View>
            <Text style={text} maxFontSizeMultiplier={1.6}>
              {t('osmReview.legendCandidates')}
            </Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDash, { borderColor: SHOWN_COLOR }]} />
            <Text style={text} maxFontSizeMultiplier={1.6}>
              {t('osmReview.legendDistance')}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}

function Line({ children, testID, strong = false }: { children: ReactNode; testID?: string; strong?: boolean }) {
  const c = useUiColors();
  return (
    <Text style={{ color: strong ? c.text : c.textMuted, fontSize: strong ? 15 : 13, fontWeight: strong ? '700' : '400' }} maxFontSizeMultiplier={2} testID={testID}>
      {children}
    </Text>
  );
}

/** My place: name, my tags, my comment, position and address, where it comes from. */
function MinePanel({ place, color }: { place: PlaceRecord; color: string }) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const { repo, version } = useData();
  const { byId } = useTags();
  const d = useMemo(
    () => mineDetails(place, repo.getMySaveForPlace(place.id), (id) => byId.get(id) ?? null, lastImportOf()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [place, repo, version, byId],
  );
  const date = (at: number) => new Date(at).toLocaleDateString(tr.locale);
  return (
    <View style={[styles.panel, { borderColor: color, backgroundColor: c.surface }]} testID="osm-review-mine">
      <View style={styles.panelHead}>
        <View style={[styles.legendPin, { backgroundColor: color }]} />
        <Text style={{ color: c.textMuted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' }} maxFontSizeMultiplier={1.6}>
          {t('osmReview.myPlace')}
        </Text>
      </View>
      <Line strong testID="osm-review-mine-name">
        {d.name}
      </Line>
      <View style={styles.wrapTight} testID="osm-review-mine-tags">
        {d.tags.length > 0 ? (
          d.tags.map((tag) => (
            <View key={tag.id} style={[styles.tag, { borderColor: tag.color }]}>
              <View style={[styles.tagDot, { backgroundColor: tag.color }]} />
              <Text style={{ color: c.text, fontSize: 12 }} maxFontSizeMultiplier={1.6}>
                {tag.name}
              </Text>
            </View>
          ))
        ) : (
          <Line>{t('osmReview.noTags')}</Line>
        )}
      </View>
      {d.comment && <Line testID="osm-review-mine-comment">{`“${d.comment}”`}</Line>}
      {d.address && <Line>{d.address}</Line>}
      <Line testID="osm-review-mine-position">{t('osmReview.at', { position: d.position })}</Line>
      {d.source && (
        <Line testID="osm-review-mine-source">
          {d.source.kind === 'import'
            ? t('osmReview.imported', { format: tr.has(`import.format.${d.source.format}`) ? t(`import.format.${d.source.format}`) : d.source.format, date: date(d.source.at) })
            : t('osmReview.added', { date: date(d.source.at) })}
        </Line>
      )}
    </View>
  );
}

/** The candidate shown: its names, category, address, hours, website, its OSM page, distance and score. */
function CandidatePanel({ candidate, index, total }: { candidate: StoredCandidate; index: number; total: number }) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const nameDisplay = useNameDisplay();
  const d = candidateDetails(candidate, index, nameDisplay);
  const cat = d.category ? categoryOf({ category: d.category, info: null }) : null;
  return (
    <View style={[styles.panel, { borderColor: SHOWN_COLOR, backgroundColor: c.surface }]} testID="osm-review-candidate" {...dataSet({ number: String(d.n), osmRef: `${candidate.ref.type}/${candidate.ref.id}` })}>
      <View style={styles.panelHead}>
        <View style={[styles.legendChip, { backgroundColor: SHOWN_COLOR }]}>
          <Text style={styles.legendChipText} maxFontSizeMultiplier={1}>
            {d.n}
          </Text>
        </View>
        <Text style={{ color: c.textMuted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' }} maxFontSizeMultiplier={1.6}>
          {t('osmReview.candidateN', { n: d.n, total })}
        </Text>
      </View>
      <Line strong testID="osm-review-candidate-name">
        {d.name}
      </Line>
      {d.original && <Line testID="osm-review-candidate-original">{d.original}</Line>}
      {(cat || d.category) && <Line>{cat ? categoryLabel(cat.id, tr) : d.category}</Line>}
      {d.address && <Line>{d.address}</Line>}
      {d.hours && <Line>{t('osmReview.hours', { hours: d.hours })}</Line>}
      {d.website && <Line>{t('osmReview.website', { domain: d.website })}</Line>}
      <Line testID="osm-review-candidate-distance">{t('osmReview.distance', { distance: formatDistance(d.distanceM, tr) ?? '' })}</Line>
      {d.nearby ? (
        <Line>{t('osmReview.noShared')}</Line>
      ) : (
        <Line testID="osm-review-candidate-score">
          {t('osmReview.score', { similarity: Math.round(d.similarity * 100) })}
          {d.shared.length > 0 ? ` · ${t('osmReview.sharedWords', { words: d.shared.join(', ') })}` : ''}
        </Line>
      )}
      {d.alreadyMine && <Line>{t('osmReview.alreadyMine')}</Line>}
      <Pressable onPress={() => void Linking.openURL(d.osmUrl)} accessibilityRole="link" testID="osm-review-candidate-osm" {...dataSet({ href: d.osmUrl })}>
        <Text style={{ color: c.accent, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
          {t('osmReview.viewOsm')}
        </Text>
      </Pressable>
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
  onOpen,
}: {
  queue: string[];
  placeOf: (id: string) => PlaceRecord | null;
  matches: Record<string, StoredMatch>;
  onLink: (ids: string[]) => void;
  onSkip: (ids: string[]) => void;
  onKeep: (ids: string[]) => void;
  /** Opens this place in the one-by-one view. */
  onOpen: (id: string) => void;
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
          <View key={id} style={[styles.row, { borderColor: c.border, backgroundColor: c.surface }]}>
          <Pressable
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
            style={styles.rowMain}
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
                  {t('osmReview.nearby', { names: nearby.map((x) => `${withOriginal(shownOsmName(x.name, x.info?.names ?? null, nameDisplay))} (${formatDistance(x.distanceM, tr) ?? ''})`).join(', ') })}
                </Text>
              )}
            </View>
          </Pressable>
          <Button kind="secondary" label={t('osmReview.open')} accessibilityLabel={t('osmReview.openHint', { name: p.name })} onPress={() => onOpen(id)} testID={`osm-review-open-${p.name}`} />
          </View>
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
  onLink: (id: string, candidate: StoredCandidate) => void;
  onKeep: (id: string) => void;
  onNext: (id: string) => void;
}) {
  const c = useUiColors();
  const tr = useI18n();
  const nameDisplay = useNameDisplay();
  const lookup = useFactsLookup();
  const { tags, byId } = useTags();
  const { t } = tr;
  const [chosen, setChosen] = useState<{ id: string | null; i: number }>({ id: null, i: 0 });
  const [width, setWidth] = useState(0);
  const place = current ? placeOf(current) : null;
  if (!current || !place) return <Muted testID="osm-review-empty">{t('osmReview.empty')}</Muted>;
  const candidates = matches[current]?.candidates ?? [];
  const i = chosen.id === current ? Math.min(chosen.i, Math.max(0, candidates.length - 1)) : 0;
  const cand = candidates[i];
  const choose = (k: number) => setChosen({ id: current, i: k });
  const facts = lookup(place.id);
  const mineColor = (facts ? buildPin({ facts, match: 'match' }, EMPTY_FILTER, tags, byId, false).colors[0] : null) ?? SHOWN_COLOR;
  // Side by side on a wide screen, stacked on a phone.
  const wide = width >= 560;
  return (
    <Card testID="osm-review-card">
      <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} style={{ gap: 8 }}>
        <Muted testID="osm-review-position">{t('osmReview.position', { n: queue.indexOf(current) + 1, total: queue.length })}</Muted>
        <Strong testID="osm-review-name">{place.name}</Strong>
        <CandidatesMap place={place} candidates={candidates} chosen={i} onChoose={choose} />
        <Legend mineColor={mineColor} hasCandidates={candidates.length > 0} />
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 8, alignItems: 'stretch' }} testID="osm-review-details">
          <View style={wide ? styles.half : undefined}>
            <MinePanel place={place} color={mineColor} />
          </View>
          {cand && (
            <View style={wide ? styles.half : undefined}>
              <CandidatePanel candidate={cand} index={i} total={candidates.length} />
            </View>
          )}
        </View>
        {candidates.length > 0 ? (
          candidates.map((x, k) => (
            <Pressable
              key={`${x.ref.type}/${x.ref.id}`}
              onPress={() => choose(k)}
              accessibilityRole="radio"
              aria-checked={k === i}
              testID={`osm-review-cand-${k + 1}`}
              style={styles.candRow}
            >
              <View style={[styles.legendChip, { backgroundColor: k === i ? SHOWN_COLOR : CANDIDATE_COLOR }]}>
                <Text style={styles.legendChipText} maxFontSizeMultiplier={1}>
                  {k + 1}
                </Text>
              </View>
              <Text
                style={{ flex: 1, color: k === i ? c.text : c.textMuted, fontSize: 14, fontWeight: k === i ? '700' : '400' }}
                maxFontSizeMultiplier={2}
                testID={k === i ? 'osm-review-chosen' : undefined}
              >
                {`${candidateLine(x, tr, nameDisplay)}${x.alreadyMine ? ` · ${t('osmReview.alreadyMine')}` : ''}`}
              </Text>
            </Pressable>
          ))
        ) : (
          <Muted testID="osm-review-no-candidate">{matches[current] ? t('osmReview.noCandidate') : t('osmReview.notSearched')}</Muted>
        )}
        <View style={styles.wrap}>
          {cand && <Button label={t('osmReview.link', { name: candidateDetails(cand, i, nameDisplay).name })} onPress={() => onLink(current, cand)} testID="osm-review-link" />}
          {candidates.length > 1 && <Button kind="secondary" label={t('osmReview.another')} onPress={() => choose((i + 1) % candidates.length)} testID="osm-review-another" />}
          <Button kind="secondary" label={t('osmReview.keep')} onPress={() => onKeep(current)} testID="osm-review-keep" />
          <Button kind="secondary" label={t('osmReview.next')} onPress={() => onNext(current)} testID="osm-review-next" />
        </View>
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
          onOpen={(id) => {
            updateReview((s) => ({ ...s, current: id }));
            setMode('queue');
          }}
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, minHeight: 56 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  check: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  bar: { padding: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  map: { height: MAP_HEIGHT, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendPin: { width: 12, height: 12, borderTopLeftRadius: 6, borderTopRightRadius: 6, borderBottomRightRadius: 6, transform: [{ rotate: '45deg' }], borderWidth: 1.5, borderColor: '#FFFFFF' },
  legendChip: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#FFFFFF' },
  legendChipText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  legendDash: { width: 22, borderTopWidth: 2, borderStyle: 'dashed' },
  panel: { gap: 4, padding: 10, borderRadius: 10, borderWidth: 1.5 },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  half: { flex: 1, flexBasis: 0 },
  wrapTight: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 10, borderWidth: 1 },
  tagDot: { width: 8, height: 8, borderRadius: 4 },
  candRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
});
