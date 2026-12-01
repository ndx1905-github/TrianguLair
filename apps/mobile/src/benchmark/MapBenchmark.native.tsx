import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, TextInput, View, type LayoutChangeEvent } from 'react-native';
import { openDatabaseSync } from 'expo-sqlite';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { DataStore } from '@triangulair/data';
import { ExpoSqliteDriver } from '@triangulair/data/expo';

import Map from '../components/map/Map';
import { type CameraTarget, type MapPin } from '../components/map/types';
import { clusterPins, expansionZoom } from '../places/clustering';
import { seededRandom, CAMERA_TRACES, MAP_BENCHMARK_SEED, replayCameraTrace, seedMapWorkload, workloadId, type WorkloadSize } from './mapWorkload';
import { iconPath } from '../theme/tags';
import { useI18n } from '../i18n';

const COLORS = ['#2563EB', '#E11D48', '#059669', '#D97706'];
const BBOX: [number, number, number, number] = [2.2, 48.75, 2.5, 48.95];
const TRANSITION_MS = 1_000;
const EMPTY_STYLE = { styles: [], dark: false, overlays: { pois: false, toilets: false, water: false, transit: false } } as const;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Report = {
  schema: 'triangulair-map-benchmark-result-v1';
  runId: string;
  workloadId: string;
  workloadSeed: number;
  buildSha: string | null;
  appVersion: string | null;
  os: string;
  osVersion: string;
  deviceModel: string | null;
  deviceRamGb: number | null;
  renderer: 'MapLibre Native';
  provider: 'offline blank style; no provider requests';
  workload: WorkloadSize;
  trace: keyof typeof CAMERA_TRACES | null;
  filterAction: 'Repository query + React commit + JS animation-frame callback';
  clusterAction: 'JS elapsed until matching native onRegionDidChange callback';
  filterJsMs: number | null;
  clusterCameraEventJsMs: number | null;
  traceStepWallMs: number[];
  viewportPins: number;
};

export default function MapBenchmarkNative() {
  const { t } = useI18n();
  const enabled = process.env.EXPO_PUBLIC_TL_MAP_BENCHMARK === '1';
  const [store, setStore] = useState<DataStore | null>(null);
  const [size, setSize] = useState<WorkloadSize>('full');
  const [traceName, setTraceName] = useState<keyof typeof CAMERA_TRACES>('clustered');
  const [filterText, setFilterText] = useState<string | null>(null);
  const [filterStart, setFilterStart] = useState<number | null>(null);
  const [filterJsMs, setFilterJsMs] = useState<number | null>(null);
  const [clusterCameraEventJsMs, setClusterCameraEventJsMs] = useState<number | null>(null);
  const [traceTransitions, setTraceTransitions] = useState<number[]>([]);
  const [traceResult, setTraceResult] = useState<keyof typeof CAMERA_TRACES | null>(null);
  const [isReplaying, setIsReplaying] = useState(false);
  const [camera, setCamera] = useState<CameraTarget | null>(null);
  const [bbox, setBbox] = useState(BBOX);
  const [viewport, setViewport] = useState({ width: 360, height: 720 });
  const [message, setMessage] = useState('Benchmark database is not seeded.');
  const [deviceModel, setDeviceModel] = useState('');
  const [deviceRamGb, setDeviceRamGb] = useState('');
  const [reportJson, setReportJson] = useState('');
  const storeRef = useRef<DataStore | null>(null);
  const expansionStartRef = useRef<number | null>(null);
  const expansionTargetRef = useRef<{ lon: number; lat: number; zoom: number } | null>(null);
  const traceRunRef = useRef(0);
  const traceActiveRef = useRef(false);
  const random = useMemo(() => seededRandom(MAP_BENCHMARK_SEED), []);

  useEffect(() => () => {
    traceRunRef.current++;
    traceActiveRef.current = false;
    storeRef.current?.close();
    storeRef.current = null;
  }, []);

  const onViewportLayout = useCallback((e: LayoutChangeEvent) => {
    setViewport({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height });
  }, []);

  const seed = useCallback((which: WorkloadSize) => {
    if (!enabled) return;
    // A new anonymous :memory: database every seed/control run. Never touches the app's store/key.
    storeRef.current?.close();
    storeRef.current = null;
    setStore(null);
    const db = openDatabaseSync(':memory:');
    try {
      const next = DataStore.open({
        driver: new ExpoSqliteDriver(db),
        meId: 'benchmark:owner',
        actor: 'map-benchmark-native',
        newId: (() => { let n = 0; return () => `benchmark-id-${++n}`; })(),
        now: () => 1_700_000_000_000,
      });
      try {
        const counts = seedMapWorkload(next, which);
        setStore(next);
        storeRef.current = next;
        setSize(which);
        setFilterText(null);
        setFilterStart(null);
        setFilterJsMs(null);
        setClusterCameraEventJsMs(null);
        expansionStartRef.current = null;
        expansionTargetRef.current = null;
        traceRunRef.current++;
        traceActiveRef.current = false;
        setIsReplaying(false);
        setTraceTransitions([]);
        setTraceResult(null);
        setBbox(BBOX);
        setCamera({ center: { lon: 2.35, lat: 48.86 }, zoom: 11, key: Date.now() });
        setMessage(`Seeded ${which}: ${JSON.stringify(counts)}. No network or persistent storage used.`);
        setReportJson('');
      } catch (error) {
        next.close();
        throw error;
      }
    } catch (error) {
      setMessage(`Seed failed: ${String(error)}`);
    }
  }, [enabled, store]);

  const allPins = useMemo(() => {
    if (!store) return [];
    const visible = store.repo.mapPins(bbox);
    let allowed: Set<string> | null = null;
    if (filterText) {
      const hits = store.repo.queryPlaces({ bbox, text: filterText, limit: 100_000 });
      allowed = new Set(hits.map((h) => h.id));
    }
    return visible
      .filter((p) => !allowed || allowed.has(p.id))
      .map((p): MapPin => ({
        id: p.id,
        lat: p.lat,
        lon: p.lon,
        label: p.id,
        colors: [p.mine ? COLORS[0]! : COLORS[1]!],
        iconPath: iconPath('fallback'),
        faded: !p.mine,
        greyed: false,
      }));
  }, [store, filterText, bbox]);

  const clustered = useMemo(() => clusterPins(allPins.map((p) => ({ ...p, color: p.colors[0] ?? null })), {
    zoom: camera?.zoom ?? 11,
  }), [allPins, camera?.zoom]);
  const mapClusters = useMemo(() => clustered.clusters.map((c) => ({
    id: c.id, lat: c.lat, lon: c.lon, count: c.count, color: c.color, label: `${c.count} synthetic places`,
  })), [clustered.clusters]);

  useEffect(() => {
    if (filterStart === null) return;
    // JS duration only: query + React commit + next animation-frame callback.
    // This is not native presentation time or proof that the pixels were displayed.
    const raf = requestAnimationFrame(() => {
      const elapsed = performance.now() - filterStart;
      setFilterJsMs(elapsed);
      setFilterStart(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [allPins, filterStart]);

  const applyFilter = useCallback(() => {
    if (!store) return;
    const start = performance.now();
    setFilterJsMs(null);
    setFilterStart(start);
    setFilterText((old) => old === null ? 'Synthetic cached' : null);
  }, [store]);

  const expandCluster = useCallback((id?: string) => {
    const cluster = clustered.clusters.find((c) => id === undefined || c.id === id);
    if (!cluster) {
      setMessage('No cluster at this viewport. Replay the clustered trace first.');
      return;
    }
    const start = performance.now();
    const zoom = expansionZoom(cluster, camera?.zoom ?? 11, viewport);
    expansionStartRef.current = start;
    expansionTargetRef.current = { lon: cluster.lon, lat: cluster.lat, zoom };
    setClusterCameraEventJsMs(null);
    setCamera({ center: { lon: cluster.lon, lat: cluster.lat }, zoom, key: Date.now() });
  }, [camera?.zoom, clustered.clusters, viewport]);

  const replay = useCallback(async () => {
    if (!store || traceActiveRef.current) return;
    const runId = ++traceRunRef.current;
    const runTrace = traceName;
    const trace = CAMERA_TRACES[runTrace];
    const timings: number[] = [];
    traceActiveRef.current = true;
    setIsReplaying(true);
    setTraceResult(null);
    setTraceTransitions([]);
    expansionStartRef.current = null;
    expansionTargetRef.current = null;
    try {
      await replayCameraTrace(trace, TRANSITION_MS, (step) => {
        if (traceRunRef.current !== runId) return;
        timings.push(performance.now());
        setCamera({ center: { lon: step.center[0], lat: step.center[1] }, zoom: step.zoom, key: Date.now() });
      }, async (ms) => {
        await sleep(ms);
        const start = timings[timings.length - 1];
        if (start !== undefined) timings[timings.length - 1] = performance.now() - start;
      });
      if (traceRunRef.current !== runId) return;
      setTraceTransitions(timings);
      setTraceResult(runTrace);
      setMessage(`Replayed ${runTrace} trace (${timings.length} fixed 1 s camera states).`);
    } finally {
      if (traceRunRef.current === runId) {
        traceActiveRef.current = false;
        setIsReplaying(false);
      }
    }
  }, [store, traceName]);

  const makeReport = useCallback(async () => {
    const report: Report = {
      schema: 'triangulair-map-benchmark-result-v1',
      runId: `run-${new Date().toISOString()}-${Math.floor(random() * 0x100000000).toString(16)}`,
      workloadId: workloadId(size),
      workloadSeed: MAP_BENCHMARK_SEED,
      buildSha: process.env.EXPO_PUBLIC_TL_BUILD_SHA ?? null,
      appVersion: Constants.expoConfig?.version ?? null,
      os: Platform.OS === 'ios' ? 'iOS' : Platform.OS === 'android' ? 'Android' : 'unknown',
      osVersion: String(Platform.Version),
      deviceModel: deviceModel.trim() || null,
      deviceRamGb: deviceRamGb.trim() ? Number(deviceRamGb) : null,
      renderer: 'MapLibre Native',
      provider: 'offline blank style; no provider requests',
      workload: size,
      trace: traceResult,
      filterAction: 'Repository query + React commit + JS animation-frame callback',
      clusterAction: 'JS elapsed until matching native onRegionDidChange callback',
      filterJsMs,
      clusterCameraEventJsMs,
      traceStepWallMs: traceTransitions,
      viewportPins: allPins.length,
    };
    const json = JSON.stringify(report, null, 2);
    setReportJson(json);
    await Clipboard.setStringAsync(json);
    setMessage('Machine-readable result copied to clipboard.');
    console.log(`TL_MAP_BENCHMARK_RESULT ${json}`);
  }, [allPins.length, clusterCameraEventJsMs, deviceModel, deviceRamGb, filterJsMs, random, size, traceResult, traceTransitions]);

  if (!enabled) return <View style={{ flex: 1, padding: 24 }}><Text>{t('benchmark.map.disabled')}</Text></View>;
  return (
    <View style={{ flex: 1, backgroundColor: '#ECEBE6' }}>
      <View style={{ flex: 1 }} onLayout={onViewportLayout}>
        <Map
          baseMap={EMPTY_STYLE}
          center={{ lat: 48.86, lon: 2.35 }}
          zoom={11}
          camera={camera}
          pins={clustered.singles}
          clusters={mapClusters}
          onClusterPress={(id) => expandCluster(id)}
          onRegionChange={(region) => {
            setBbox(region.bbox);
            const start = expansionStartRef.current;
            const target = expansionTargetRef.current;
            if (
              start !== null &&
              target !== null &&
              Math.abs(region.center.lon - target.lon) < 0.0002 &&
              Math.abs(region.center.lat - target.lat) < 0.0002 &&
              Math.abs(region.zoom - target.zoom) < 0.25
            ) {
              setClusterCameraEventJsMs(performance.now() - start);
              expansionStartRef.current = null;
              expansionTargetRef.current = null;
            }
          }}
          onUserMoveStart={() => {
            expansionStartRef.current = null;
            expansionTargetRef.current = null;
          }}
        />
      </View>
      <ScrollView style={{ maxHeight: 270, backgroundColor: '#fff', padding: 8 }}>
        <Text selectable>{message}</Text>
        <TextInput value={deviceModel} onChangeText={setDeviceModel} placeholder={t('benchmark.map.deviceModel')} />
        <TextInput value={deviceRamGb} onChangeText={setDeviceRamGb} keyboardType="decimal-pad" placeholder={t('benchmark.map.deviceRam')} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action label={t('benchmark.map.seedFull')} onPress={() => seed('full')} />
          <Action label={t('benchmark.map.seedSmall')} onPress={() => seed('small')} />
          <Action label={filterText ? t('benchmark.map.clearFilter') : t('benchmark.map.applyFilter')} onPress={applyFilter} />
          <Action label={t('benchmark.map.expandCluster')} onPress={() => expandCluster()} />
          <Action label={t('benchmark.map.trace', { trace: traceName })} onPress={() => setTraceName((v) => v === 'clustered' ? 'denseHighZoom' : 'clustered')} />
          <Action label={t('benchmark.map.replay')} onPress={() => void replay()} disabled={isReplaying} />
          <Action label={t('benchmark.map.copyResult')} onPress={() => void makeReport()} />
        </View>
        <Text selectable>
          {`pins=${allPins.length} clusters=${clustered.clusters.length} filterJsMs=${filterJsMs?.toFixed(2) ?? '—'} clusterCameraEventJsMs=${clusterCameraEventJsMs?.toFixed(2) ?? '—'} traceScheduleMs=${traceTransitions.map((x) => x.toFixed(0)).join(',') || '—'}`}
        </Text>
        {reportJson ? <Text selectable>{reportJson}</Text> : null}
      </ScrollView>
    </View>
  );
}

function Action({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable disabled={disabled} onPress={onPress} style={{ paddingHorizontal: 10, paddingVertical: 8, backgroundColor: disabled ? '#D1D5DB' : '#DCE7F4', borderRadius: 6 }}>
      <Text>{label}</Text>
    </Pressable>
  );
}
