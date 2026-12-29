import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { CategoryId, SearchSession } from '@triangulair/osm';

import { DataGate } from '../components/DataGate';
import { SaveEditor } from '../components/SaveEditor';
import { ScreenHeader } from '../components/ScreenHeader';
import { Banner, Button, Pill, SectionTitle } from '../components/ui';
import { INITIAL_CENTER, OSM_FIXTURES } from '../config';
import { useData } from '../data/DataProvider';
import { newId } from '../data/identity';
import { useTags } from '../data/usePlaces';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { osmClient } from '../osm/client';
import { classifyOsmError, osmFailureKey, type OsmFailure } from '../osm/errors';
import { loadedBaseFeatures, type TileFeatureLike } from '../components/map/baseFeatures';
import {
  bboxAround,
  candidateOfPhoton,
  candidateOfPoi,
  mergeCandidates,
  nearbyCache,
  samePlace,
  searchNearby,
  tilePoisMatching,
  type NearbyState,
} from '../places/localSearch';
import {
  annotate,
  canSave,
  defaultForm,
  fromLocal,
  fromNearby,
  fromSearch,
  manualCandidate,
  nearbyRadius,
  suggestTags,
  toSaveInput,
  type Candidate,
  type SaveForm,
} from '../places/add';
import { shownCandidateName } from '../places/names';
import { useNameDisplay } from '../places/useNames';
import { basePoiCandidate, basePoiFromParams, matchPlace, sameplace, withDetails } from '../places/basePoi';
import { categoryLabel, formatDistance } from '../places/card';
import { googleMapsSearchUrl } from '../places/verifyLinks';
import { categoryCounts } from '../places/nearbyCategories';
import { useAppState } from '../state/AppState';
import { haversineM } from '@triangulair/data';
import { communityTagForCategory, communityTagsByUse, communityUrl, type CommunityPlace, type CommunityStatus, type CommunityTag } from '@triangulair/sync';
import { candidateOsmId, communityPlaceInput, favOfStatus, mergeTags } from '../community/add';
import { autoMapTags, offerFor, tagParentsOf } from '../community/addTargets';
import { myContribution } from '../community/fromFilter';
import { addMineToMap, commentOnlyMe } from '../community/fromMine';
import { MapTagPicker, MoreDetails, StatusPicker, type TagRef } from '../community/ContribFields';
import { Field } from '../storage/components';
import { useMaybeSync } from '../sync/SyncProvider';
import { knownState } from '../places/myPlace';

type Load = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ok'; list: Candidate[] } | { kind: 'error'; failure: OsmFailure };

/**
 * Add a place (T-105): known places around the map center, nearest first,
 * then search as you type (Photon), or a point dropped on the map. Long-pressing
 * the map opens the places around that spot, nearest first and filterable by
 * category, so an existing place is picked instead of a duplicate; "Create a
 * point here" is first.
 *
 * The places around come at once from the base map's tiles already on the device
 * (places/localSearch.ts), then Overpass (one small query raced on two endpoints) and Photon
 * complete them in parallel, merged as they answer ("Searching more…" meanwhile); a spot searched
 * earlier in the session is served from memory. Their errors are only shown when nothing at all was
 * found. Searching by name: my places and the base map's first (instant), then Photon around the
 * point, then more broadly. Each candidate says whether it is already in my places or saved by
 * friends. Choosing one opens the form (tags, status, price, comment and its
 * visibility, sharing).
 *
 * A place of the base map tapped on the map (`poi=1`, basePoi.ts) opens its form at once, from what
 * the map tile says (name, category, position, OSM reference); its details (hours, address,
 * website) are fetched in the background, without blocking the form.
 */
function AddScreen() {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { gutter, wide } = useLayout();
  const { repo, store, version, mutate } = useData();
  const { tags } = useTags();
  const nameDisplay = useNameDisplay();
  const { region, focusPlace } = useAppState();
  const params = useLocalSearchParams<{ lat?: string; lon?: string; manual?: string; poi?: string; name?: string; cat?: string; osm?: string; names?: string; q?: string; toList?: string; suggestion?: string }>();
  // A place of the base map tapped on the map: its form, at once.
  const basePoi = useMemo(
    () => basePoiFromParams(params),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [params.poi, params.name, params.lat, params.lon, params.cat, params.osm, params.names],
  );

  const center = useMemo(() => {
    const lat = Number(params.lat);
    const lon = Number(params.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : (region?.center ?? INITIAL_CENTER);
  }, [params.lat, params.lon, region?.center]);
  // Long-press on the map: the places around that spot (a tight radius), not around the whole view.
  const atPoint = params.manual === '1';
  const radius = useMemo(() => {
    if (atPoint) return AT_POINT_RADIUS_M;
    if (!region) return nearbyRadius(null);
    const [w, s, e, n] = region.bbox;
    return nearbyRadius(haversineM({ lat: s, lon: w }, { lat: n, lon: e }));
  }, [region, atPoint]);

  // Mine also when a point of mine is linked to the same OpenStreetMap object (places/myPlace.ts).
  const known = (placeId: string) => knownState(repo, placeId);
  const localNearby = () =>
    repo.queryPlaces({ sort: 'distance', from: center, limit: 30 }).map(fromLocal).filter((x) => (x.distance ?? 0) < 5000);

  const [nearby, setNearby] = useState<NearbyState | null>(null);
  // A suggestion added from the suggestions screen: its words searched, the place then put in the list.
  const [text, setText] = useState(() => (typeof params.q === 'string' ? params.q.slice(0, 300) : ''));
  const [search, setSearch] = useState<Load>({ kind: 'idle' });
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [form, setForm] = useState<SaveForm | null>(null);
  const [category, setCategory] = useState<CategoryId | null>(null);
  // Where the place goes: my places (checked by default) and / or the community maps I contribute
  // to, any combination (at least one). A map is listed only when the place matches what I
  // contribute to it (community/addTargets.ts); pre-checked when my filter for it matches.
  const sync = useMaybeSync();
  const ctl = sync?.controller() ?? null;
  const writable = (ctl?.communities() ?? []).filter((m) => !m.hidden && !m.gone && ['creator', 'moderator', 'member', 'pending'].includes(m.role));
  const [mineOn, setMineOn] = useState(true);
  // My own ticks and unticks (else the map's default: pre-checked or not).
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [dup, setDup] = useState<CommunityPlace | null>(null);
  // In a community map: the map's categories I pick (when none follows from the OSM category or my
  // tags), a link and the place's status.
  const [mapTagsPicked, setMapTagsPicked] = useState<Readonly<Record<string, TagRef[]>>>({});
  const [mapUrl, setMapUrl] = useState('');
  const [mapStatus, setMapStatus] = useState<CommunityStatus | null>(null);
  const tagParents = useMemo(() => tagParentsOf(tags), [tags]);
  const offers = useMemo(() => {
    if (!picked || !form) return [];
    const subject = { lat: picked.lat, lon: picked.lon, category: picked.osmCategory, tagIds: form.tagIds, status: form.status, priceLevel: form.priceLevel };
    return writable.map((m) => ({ map: m, offer: offerFor(myContribution(store, m.id), subject, tagParents) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, form?.tagIds, form?.status, form?.priceLevel, writable.map((m) => m.id).join(), store, version, tagParents]);
  const proposed = offers.filter((o) => o.offer !== 'hidden');
  const notProposed = offers.filter((o) => o.offer === 'hidden').map((o) => o.map.name || t('community.unnamed'));
  // A private place of mine never goes into a community map (as from a list).
  const privateMine = mineOn && form?.sharing === 'private';
  const checkedMaps = privateMine ? [] : proposed.filter((o) => ticks.get(o.map.id) ?? o.offer === 'prechecked').map((o) => o.map);
  const toggleMap = (id: string, on: boolean) => {
    setDup(null);
    setTicks((prev) => new Map(prev).set(id, on));
  };
  const viewOf = (id: string) => {
    try {
      return ctl?.communityService()?.view(id) ?? null;
    } catch {
      return null;
    }
  };
  const mapTagsOf = (id: string): CommunityTag[] => {
    const v = viewOf(id);
    return v ? communityTagsByUse(v.places.values()).map(({ count: _c, ...tg }) => tg) : [];
  };
  const myTagNames = form ? tags.filter((tg) => form.tagIds.includes(tg.id)).map((tg) => tg.name) : [];
  const autoOf = (id: string): CommunityTag[] => {
    const v = viewOf(id);
    return autoMapTags(mapTagsOf(id), v && picked ? communityTagForCategory(v.places.values(), picked.osmCategory) : null, myTagNames);
  };
  const extraFor = (id: string) => {
    const all = mapTagsOf(id);
    const by = new Map(all.map((tg) => [tg.name.toLowerCase(), tg]));
    const chosen = (mapTagsPicked[id] ?? []).map((r) => by.get(r.name.toLowerCase()) ?? r);
    return { tags: mergeTags(autoOf(id), chosen), url: communityUrl(mapUrl), status: mapStatus };
  };
  const mapBadUrl = !!mapUrl.trim() && !communityUrl(mapUrl);
  // A new place in a community map needs a category: one of my tags or one of the map's.
  const needsCategory = (id: string) => !!form && form.tagIds.length === 0 && autoOf(id).length === 0 && (mapTagsPicked[id] ?? []).length === 0;
  const mapNeedsCategory = checkedMaps.some((m) => needsCategory(m.id));
  // Only maps, one of them: a place already there is offered as my review instead (the dialog).
  const onlyMap = !mineOn && checkedMaps.length === 1 ? checkedMaps[0]!.id : null;
  const nothingChosen = !mineOn && checkedMaps.length === 0;
  // The base map's places already loaded on this device (instant, offline): around the spot and by name.
  const [tileFeatures, setTileFeatures] = useState<readonly TileFeatureLike[]>([]);

  // The places around: the base map's at once, then Overpass (raced on two endpoints) and Photon,
  // in parallel, merged as they answer; the list and "Create a point here" never wait for them.
  useEffect(() => {
    // A tapped place of the base map needs no list (back from its form leaves the screen).
    if (basePoi) return;
    const ctrl = new AbortController();
    setNearby(null);
    const osm = osmClient();
    const tiles = loadedBaseFeatures().then((f) => {
      if (!ctrl.signal.aborted) setTileFeatures(f);
      return f;
    });
    void searchNearby(
      center,
      radius,
      {
        tiles: () => tiles,
        network: [
          (signal) =>
            osm.overpass
              .nearbyFast(center, { radius, limit: 50, timeoutMs: NETWORK_TIMEOUT_MS, signal })
              .then((list) => list.map(fromNearby).filter((x): x is Candidate => x !== null)),
          (signal) =>
            osm.photon
              .reverseNearby(center, { radiusM: radius, limit: 20, lang: tr.locale, signal })
              .then((list) => list.map(candidateOfPhoton).filter((x): x is Candidate => x !== null)),
        ],
      },
      setNearby,
      { signal: ctrl.signal, cache: nearbyCache },
    );
    setCategory(null);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center.lat, center.lon, radius]);

  // Search as you type: Photon through a session (debounce, superseded requests aborted).
  const session = useRef<SearchSession | null>(null);
  useEffect(() => {
    // Around the point first (its neighbourhood), then more broadly, still nearest first.
    session.current = osmClient().newSearchSession({ near: center, lang: tr.locale, limit: 15, localBBox: bboxAround(center, LOCAL_SEARCH_M), minLocal: 5, zoom: 16 });
    return () => session.current?.cancel();
  }, [center, tr.locale]);
  useEffect(() => {
    const s = session.current;
    if (!s) return;
    if (text.trim().length < 3) {
      s.cancel();
      setSearch({ kind: 'idle' });
      return;
    }
    setSearch({ kind: 'loading' });
    s.update(text).then(
      (results) => {
        if (results === null) return; // superseded or too short
        setSearch({ kind: 'ok', list: annotate(results.map(fromSearch), known) });
      },
      (e: unknown) => {
        const failure = classifyOsmError(e);
        if (failure !== 'aborted') setSearch({ kind: 'error', failure });
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // Local part of the search (my places and my friends'): instant, offline.
  const localMatches = useMemo(
    () => (text.trim().length >= 2 ? repo.search(text, { from: center, limit: 10 }).map(fromLocal) : []),
    [repo, text, center],
  );
  // The base map's places by name, near the point: instant too.
  const tileMatches = useMemo(() => {
    if (text.trim().length < 2) return [];
    const mine = new Set(localMatches.map((x) => x.placeId));
    const list = tilePoisMatching(tileFeatures, text, center, { limit: 10 }).map((p) => candidateOfPoi(p, p.distance));
    return annotate(list, known).filter((x) => !x.placeId || !mine.has(x.placeId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tileFeatures, text, center, localMatches]);

  // A tapped place of the base map: its form now; its details in the background.
  useEffect(() => {
    if (!basePoi) return;
    const cand = basePoiCandidate(basePoi, known);
    if (cand.alreadyMine && cand.placeId) {
      router.replace({ pathname: '/place/[id]', params: { id: cand.placeId } });
      return;
    }
    setPicked(cand);
    setForm(defaultForm(cand, suggestTags(cand, tags)));
    const ctrl = new AbortController();
    const signal = ctrl.signal;
    void (async () => {
      const osm = osmClient().overpass;
      // The reference decoded from the tile, if it is this place; else by name, close by.
      let place = cand.ref ? await osm.getPlace(cand.ref, { signal }).catch(() => null) : null;
      if (place && !sameplace(basePoi, place)) place = null;
      if (!place && !signal.aborted) {
        const around = await osm.nearby({ lat: basePoi.lat, lon: basePoi.lon }, { radius: 80, limit: 30, signal }).catch(() => []);
        place = matchPlace(basePoi, around);
      }
      if (!place || signal.aborted) return;
      const found = place;
      setPicked((p) => (p && p.source === 'basemap' && p.lat === cand.lat && p.lon === cand.lon ? annotate([withDetails(p, found)], known)[0]! : p));
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basePoi]);

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const pick = (cand: Candidate) => {
    if (cand.alreadyMine && cand.placeId) {
      router.replace({ pathname: '/place/[id]', params: { id: cand.placeId } });
      return;
    }
    setPicked(cand);
    setForm(defaultForm(cand, suggestTags(cand, tags)));
  };

  const leaveTo = (placeId: string | null) => {
    if (placeId) focusPlace(placeId);
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  // In community maps only: a place already there (same OSM object, or close with a similar name,
  // the import's rule) gets my review instead of a duplicate; with one map, unless I add it anyway.
  const saveToMaps = (anyway = false) => {
    const svc = ctl?.communityService();
    if (!picked || !form || !svc || !canSave(picked, form) || checkedMaps.length === 0) return;
    if (onlyMap && !anyway) {
      const input = communityPlaceInput(picked, form, tags, extraFor(onlyMap));
      const d = svc.duplicate(onlyMap, { name: input.name, lat: picked.lat, lon: picked.lon, osm: candidateOsmId(picked) });
      if (d) {
        setDup(d);
        return;
      }
    }
    const done = ctl!.communityEdit((c) =>
      checkedMaps.map((m) => {
        const input = communityPlaceInput(picked, form, tags, extraFor(m.id));
        const d = anyway && onlyMap ? null : svc.duplicate(m.id, { name: input.name, lat: picked.lat, lon: picked.lon, osm: candidateOsmId(picked) });
        if (!d) return { map: m.id, p: c.addPlace(m.id, input) };
        if (input.review) c.review(m.id, d.p, input.review);
        return { map: m.id, p: d.p };
      }),
    );
    leaveTo(done[0] ? svc.placeIdOf(done[0].map, done[0].p) : null);
  };
  const addReviewToDuplicate = (map: string, d: CommunityPlace) => {
    const svc = ctl?.communityService();
    if (!svc || !form) return;
    const comment = form.comment.trim();
    const fav = favOfStatus(form.status);
    if (comment || fav) ctl!.communityEdit((c) => c.review(map, d.p, { comment, ...(fav && { fav }) }));
    leaveTo(svc.placeIdOf(map, d.p));
  };
  const save = () => {
    if (!mineOn) return saveToMaps();
    if (!picked || !form || !canSave(picked, form)) return;
    const input = toSaveInput(picked, form, newId);
    const placeId = mutate((store) => {
      const id = store.putSave(input);
      if (picked.tags) {
        store.repo.updatePlaceOsmData(id, {
          osmTags: picked.tags,
          openingHours: picked.tags.opening_hours ?? null,
          address: picked.address,
          website: picked.tags.website ?? picked.tags['contact:website'] ?? null,
          phone: picked.tags.phone ?? picked.tags['contact:phone'] ?? null,
          osmSyncedAt: Date.now(),
        });
      }
      if (typeof params.toList === 'string' && store.repo.getList(params.toList)) store.addToList(params.toList, id);
      return id;
    });
    // My place and, in one go, my contribution to each map checked, linked to my place (as a copy
    // from a list: "Also in the map …" on its card, once). An "Only me" comment stays mine.
    const place = repo.getPlace(placeId);
    const saved = repo.getMySaveForPlace(placeId);
    if (checkedMaps.length && ctl && place && saved) {
      const m = { place, save: saved };
      const review = { comment: commentOnlyMe(saved) ? '' : saved.comment, fav: favOfStatus(saved.status) };
      try {
        ctl.communityEdit((c) => checkedMaps.forEach((map) => addMineToMap(c, map.id, m, tags, review, new Date(), extraFor(map.id))));
      } catch {
        // My place is saved; the card offers nothing more (no storage yet, or the map is gone).
      }
    }
    const sug = typeof params.suggestion === 'string' ? /^([A-Za-z0-9_-]{8,32})\/([A-Za-z0-9_.-]{8,80})$/.exec(params.suggestion) : null;
    if (sug) void ctl?.dropSuggestion(sug[1]!, sug[2]!).catch(() => undefined);
    focusPlace(placeId);
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const failureText = (f: OsmFailure, during: 'search' | 'nearby') => t(osmFailureKey(f, during));

  const renderCandidate = (cand: Candidate) => {
    const dist = formatDistance(cand.distance, tr);
    const cat = cand.category ? categoryLabel(cand.category, tr) : cand.source === 'local' ? t('add.onDevice') : null;
    // In the Latin alphabet, the original first in the line under it (places/names.ts).
    const shown = shownCandidateName(cand, nameDisplay, (id) => repo.getPlace(id));
    return (
      <Pressable
        key={cand.key}
        onPress={() => pick(cand)}
        style={({ pressed }) => [styles.row, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
        accessibilityRole="button"
        testID={`candidate-${cand.name}`}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.rowName, { color: c.text }]} maxFontSizeMultiplier={2}>
            {shown.name || t('add.unnamed')}
          </Text>
          <Text style={[styles.rowMeta, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {[shown.original, cat, cand.address].filter(Boolean).join(' · ')}
          </Text>
          {(cand.alreadyMine || cand.friendsCount > 0) && (
            <View style={styles.badges}>
              {cand.alreadyMine && (
                <Text style={[styles.badge, { color: c.open, borderColor: c.open }]} maxFontSizeMultiplier={2} testID="badge-mine">
                  ✓ {t('add.alreadyMine')}
                </Text>
              )}
              {cand.friendsCount > 0 && (
                <Text style={[styles.badge, { color: c.accent, borderColor: c.accent }]} maxFontSizeMultiplier={2}>
                  {t('add.friends', { count: cand.friendsCount })}
                </Text>
              )}
            </View>
          )}
        </View>
        {dist && (
          <Text style={[styles.dist, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {dist}
          </Text>
        )}
      </Pressable>
    );
  };

  // ---- Form for the chosen candidate.
  if (picked && form) {
    // A tapped place of the base map keeps its name while its OSM reference is being matched.
    const manual = picked.source === 'manual' || (!picked.ref && picked.source !== 'basemap');
    const pickedName = shownCandidateName(picked, nameDisplay, (id) => repo.getPlace(id));
    return (
      <View style={[styles.root, { backgroundColor: c.background }]}>
        <ScreenHeader title={manual ? t('add.manualTitle') : t('add.formTitle')} onBack={() => (basePoi ? leave() : setPicked(null))} />
        <ScrollView
          contentContainerStyle={{ padding: gutter + 4, paddingBottom: insets.bottom + 40, maxWidth: wide ? 640 : undefined, width: '100%', alignSelf: 'center' }}
          keyboardShouldPersistTaps="handled"
          testID="add-form"
        >
          {manual ? (
            <>
              <SectionTitle>{t('add.name')}</SectionTitle>
              <TextInput
                value={form.name}
                onChangeText={(name) => setForm({ ...form, name })}
                placeholder={t('add.namePlaceholder')}
                placeholderTextColor={c.textMuted}
                style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
                autoFocus
                testID="manual-name"
              />
              <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                {t('add.manualAt', { lat: picked.lat.toFixed(5), lon: picked.lon.toFixed(5) })}
              </Text>
            </>
          ) : (
            <>
              <Text style={[styles.title, { color: c.text }]} maxFontSizeMultiplier={2} testID="add-picked-name">
                {pickedName.name}
              </Text>
              {pickedName.original ? (
                <Text style={[styles.rowMeta, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="add-picked-original">
                  {pickedName.original}
                </Text>
              ) : null}
              <Text style={[styles.rowMeta, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                {[picked.category ? categoryLabel(picked.category, tr) : null, picked.address].filter(Boolean).join(' · ')}
              </Text>
              {/* A place of the base map or of the search: "OpenStreetMap – Google Maps", small, to check or
                  update it (the OpenStreetMap link only when the place comes from OpenStreetMap). */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                {picked.ref ? (
                  <>
                    <Pressable
                      onPress={() => void Linking.openURL(`https://www.openstreetmap.org/${picked.ref!.type}/${picked.ref!.id}`)}
                      accessibilityRole="link"
                      hitSlop={8}
                      style={styles.check}
                      testID="add-osm-link"
                    >
                      <Text style={{ color: c.textMuted, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
                        {t('existence.osm')}
                      </Text>
                    </Pressable>
                    <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                      {t('existence.linkSep')}
                    </Text>
                  </>
                ) : null}
                <Pressable
                  onPress={() => void Linking.openURL(googleMapsSearchUrl({ name: picked.name, address: picked.address ?? null, lat: picked.lat, lon: picked.lon }))}
                  accessibilityRole="link"
                  hitSlop={8}
                  style={styles.check}
                  testID="card-google-discreet"
                >
                  <Text style={{ color: c.textMuted, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
                    {t(picked.ref ? 'existence.googleMaps' : 'existence.checkGoogle')}
                  </Text>
                </Pressable>
              </View>
              {picked.friendsCount > 0 && (
                <Text style={[styles.hint, { color: c.accent }]} maxFontSizeMultiplier={2}>
                  {t('add.friends', { count: picked.friendsCount })}
                </Text>
              )}
            </>
          )}
          {writable.length > 0 && (
            <View testID="add-where">
              <SectionTitle>{t('community.add.where')}</SectionTitle>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Pill label={t('community.add.mine')} selected={mineOn} onPress={() => (setDup(null), setMineOn(!mineOn))} testID="add-where-mine" />
                {proposed.map(({ map: m }) => (
                  <Pill
                    key={m.id}
                    label={t('community.add.inMap', { name: m.name || t('community.unnamed') })}
                    selected={checkedMaps.some((x) => x.id === m.id)}
                    {...(!privateMine && { onPress: () => toggleMap(m.id, !checkedMaps.some((x) => x.id === m.id)) })}
                    muted={privateMine}
                    testID={`add-where-${m.name}`}
                  />
                ))}
              </View>
              {privateMine && proposed.length > 0 && (
                <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="add-where-private">
                  {t('community.add.privateHint')}
                </Text>
              )}
              {checkedMaps.length > 0 && (
                <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                  {t(mineOn ? 'community.add.bothHint' : 'community.add.mapHint', { pseudo: checkedMaps.map((m) => m.pseudo).filter(Boolean).join(', ') })}
                </Text>
              )}
              {notProposed.length > 0 && (
                <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="add-where-not-proposed">
                  {t('community.add.notProposed', { maps: notProposed.map((n) => `“${n}”`).join(', ') })}
                </Text>
              )}
            </View>
          )}
          <SaveEditor value={form} tags={tags} community={!mineOn && checkedMaps.length > 0} onChange={(patch) => setForm({ ...form, ...patch })} />
          {checkedMaps.length > 0 && (
            <View style={{ marginTop: 14, gap: 10 }} testID="add-map-extra">
              {checkedMaps.map((m) => {
                const mt = mapTagsOf(m.id);
                // Ask for the map's category only when none follows from the place or my tags.
                return mt.length > 0 && autoOf(m.id).length === 0 ? (
                  <View key={m.id} style={{ gap: 4 }}>
                    {checkedMaps.length > 1 && (
                      <Text style={{ color: c.text, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                        {m.name || t('community.unnamed')}
                      </Text>
                    )}
                    <MapTagPicker
                      tags={mt}
                      selected={mapTagsPicked[m.id] ?? []}
                      onChange={(next) => setMapTagsPicked((prev) => ({ ...prev, [m.id]: next }))}
                      required={form.tagIds.length === 0}
                      testID={checkedMaps.length > 1 ? `add-map-tags-${m.name}` : 'add-map-tags'}
                    />
                  </View>
                ) : null;
              })}
              <MoreDetails testID="add-map-more">
                <Field label={t('contrib.link')} value={mapUrl} onChange={setMapUrl} {...(mapBadUrl && { help: t('contrib.badLink') })} testID="add-map-url" />
                <StatusPicker value={mapStatus} onChange={setMapStatus} testID="add-map-status" />
              </MoreDetails>
              {mapNeedsCategory && (
                <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="add-map-need-category">
                  {t('contrib.needCategoryApp')}
                </Text>
              )}
            </View>
          )}
          {onlyMap && dup ? (
            <View style={{ marginTop: 24, gap: 8 }} testID="add-duplicate">
              <Banner tone="warning">{t('community.add.duplicate', { name: dup.name, map: writable.find((m) => m.id === onlyMap)?.name ?? '' })}</Banner>
              <Button label={t('community.add.addReview')} onPress={() => addReviewToDuplicate(onlyMap, dup)} testID="add-duplicate-review" />
              <Button kind="secondary" label={t('community.add.addAnyway')} onPress={() => saveToMaps(true)} testID="add-duplicate-anyway" />
            </View>
          ) : (
            <View style={{ marginTop: 24 }}>
              <Button label={t('add.save')} onPress={save} disabled={!canSave(picked, form) || nothingChosen || (checkedMaps.length > 0 && (mapNeedsCategory || mapBadUrl))} testID="save-place" />
            </View>
          )}
        </ScrollView>
      </View>
    );
  }

  // ---- Candidate lists.
  const searching = text.trim().length >= 3;
  const sections: { title: string; items: Candidate[] }[] = [];
  if (localMatches.length) sections.push({ title: t('add.onDeviceSection'), items: localMatches });
  if (tileMatches.length) sections.push({ title: t('add.onMapSection'), items: tileMatches });
  if (searching && search.kind === 'ok') {
    const shown = [...localMatches, ...tileMatches];
    sections.push({ title: t('add.results'), items: search.list.filter((x) => !shown.some((y) => samePlace(x, y))) });
  }
  // Nothing found and every network source failed: what this device knows around, with the reason.
  const allFailed = !!nearby && nearby.pending === 0 && nearby.list.length === 0 && nearby.failed > 0;
  // At a point: also my places and my friends' there (points dropped by hand are not in OSM).
  const nearbyList: Candidate[] = !nearby
    ? []
    : allFailed
      ? localNearby()
      : mergeCandidates(atPoint ? localNearby().filter((x) => (x.distance ?? Infinity) <= radius) : [], annotate(nearby.list, known));
  const categories = categoryCounts(nearbyList);
  const nearbyPending = !!nearby && nearby.pending > 0;
  if (!searching && nearby) {
    const items = category ? nearbyList.filter((x) => x.category === category) : nearbyList;
    if (items.length || !nearbyPending) sections.push({ title: atPoint ? t('add.atPoint') : allFailed ? t('add.nearbyOnDevice') : t('add.nearby'), items });
  }
  const status =
    searching && search.kind === 'loading' ? 'loading' : !searching && (!nearby || (nearbyPending && nearbyList.length === 0)) ? 'loading' : null;
  const error: OsmFailure | null = searching
    ? search.kind === 'error' && sections.every((x) => x.items.length === 0)
      ? search.failure
      : null
    : allFailed
      ? classifyOsmError(nearby.error)
      : null;
  const emptyText =
    searching && search.kind === 'ok' && sections.every((x) => x.items.length === 0)
      ? t('add.noResults')
      : !searching && nearby && !nearbyPending && !allFailed && nearbyList.length === 0
        ? t('add.noNearby')
        : null;

  return (
    <View style={[styles.root, { backgroundColor: c.background }]}>
      <ScreenHeader title={atPoint ? t('add.atPointTitle') : t('add.title')} onBack={leave} />
      <View style={{ paddingHorizontal: gutter, paddingTop: 10, gap: 8, maxWidth: wide ? 720 : undefined, width: '100%', alignSelf: 'center' }}>
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => {
            if (!session.current || !text.trim()) return;
            setSearch({ kind: 'loading' });
            session.current.submit(text).then(
              (r) => r && setSearch({ kind: 'ok', list: annotate(r.map(fromSearch), known) }),
              (e: unknown) => setSearch({ kind: 'error', failure: classifyOsmError(e) }),
            );
          }}
          placeholder={t('add.search')}
          placeholderTextColor={c.textMuted}
          style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel={t('add.search')}
          testID="add-search"
        />
        <View style={styles.inline}>
          <Button
            kind={atPoint ? 'primary' : 'secondary'}
            label={atPoint ? t('add.createHere') : t('add.dropPoint')}
            onPress={() => pick(manualCandidate(center))}
            testID="drop-point"
          />
        </View>
        <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {atPoint ? t('add.atPointHint') : t('add.longPressHint')}
        </Text>
        {!searching && categories.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} testID="nearby-categories">
            {[{ key: null as CategoryId | null, count: nearbyList.length }, ...categories].map(({ key, count }) => {
              const on = category === key;
              return (
                <Pressable
                  key={key ?? 'all'}
                  onPress={() => setCategory(key)}
                  style={[styles.chip, { borderColor: on ? c.accent : c.border, backgroundColor: on ? c.accent : c.surface }]}
                  accessibilityRole="button"
                  aria-selected={on}
                  testID={`nearby-category-${key ?? 'all'}`}
                >
                  <Text style={{ color: on ? '#FFFFFF' : c.text, fontSize: 14, fontWeight: '600' }} maxFontSizeMultiplier={1.6}>
                    {`${key ? categoryLabel(key, tr) : t('add.allCategories')} · ${count}`}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
        {OSM_FIXTURES && <Banner>{t('osm.fixtureMode')}</Banner>}
        {error && <Banner tone="warning">{failureText(error, searching ? 'search' : 'nearby')}</Banner>}
      </View>
      <FlatList
        data={sections}
        keyExtractor={(s) => s.title}
        contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: insets.bottom + 32, maxWidth: wide ? 720 : undefined, width: '100%', alignSelf: 'center' }}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          status === 'loading' ? (
            <View style={styles.loading}>
              <ActivityIndicator color={c.accent} />
              <Text style={{ color: c.textMuted }} maxFontSizeMultiplier={2}>
                {searching ? t('add.searching') : t('add.loadingNearby')}
              </Text>
            </View>
          ) : emptyText ? (
            <Text style={[styles.hint, { color: c.textMuted, marginTop: 16 }]} maxFontSizeMultiplier={2}>
              {emptyText}
            </Text>
          ) : null
        }
        renderItem={({ item }) => (
          <View>
            <SectionTitle>{item.title}</SectionTitle>
            <View style={{ gap: 8 }}>{item.items.map(renderCandidate)}</View>
          </View>
        )}
        ListFooterComponent={
          <>
            {!searching && nearbyPending && nearbyList.length > 0 && (
              <View style={styles.loading} testID="nearby-more" accessibilityLiveRegion="polite">
                <ActivityIndicator size="small" color={c.accent} />
                <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                  {t('add.searchingMore')}
                </Text>
              </View>
            )}
            <Text style={[styles.attrib, { color: c.textMuted }]} maxFontSizeMultiplier={1.6}>
              {searching ? t('add.photonAttribution') : t('card.osmAttribution')}
            </Text>
          </>
        }
        testID="candidates"
      />
    </View>
  );
}

export default function AddRoute() {
  return (
    <DataGate>
      <AddScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 },
  inline: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hint: { fontSize: 13 },
  title: { fontSize: 22, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  rowName: { fontSize: 16, fontWeight: '700' },
  rowMeta: { fontSize: 13, marginTop: 2 },
  check: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 32, marginTop: 2 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  badge: { fontSize: 12, fontWeight: '700', borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  dist: { fontSize: 14, fontWeight: '600' },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 },
  attrib: { fontSize: 11, marginTop: 16 },
  chips: { gap: 8, paddingVertical: 2 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, minHeight: 36, justifyContent: 'center' },
});

/** Radius around a long-pressed spot: the places a person may have meant. */
const AT_POINT_RADIUS_M = 150;
/** The network sources of the places around give up after this (the list never waits for them). */
const NETWORK_TIMEOUT_MS = 9_000;
/** "Search by name": this far around the point first, then more broadly. */
const LOCAL_SEARCH_M = 1500;

