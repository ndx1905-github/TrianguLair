# Native map capacity baseline (T-416)

The app includes an opt-in, native-only disposable benchmark route. It uses the
normal `DataStore` own-document/cache APIs, `Repository.mapPins` and
`queryPlaces`, the app's `clusterPins`/`expansionZoom`, and the production
`Map.native` renderer. Nothing is seeded on ordinary launches.

## Build and open the benchmark

Build a release-mode benchmark app with a **separate application ID and URL
scheme**, without installing or launching over the ordinary app:

```sh
cd apps/mobile
EXPO_PUBLIC_TL_BUILD_SHA="$(git rev-parse HEAD)" npm run benchmark:map:android
# or, on macOS with Xcode:
EXPO_PUBLIC_TL_BUILD_SHA="$(git rev-parse HEAD)" npm run benchmark:map:ios
```

Install the resulting Android APK at
`android/app/build/outputs/apk/release/app-release.apk` with
`adb install android/app/build/outputs/apk/release/app-release.apk`, then open
the route as the benchmark app's initial URL:
`adb shell am start -a android.intent.action.VIEW -d triangulair-map-benchmark://benchmark/map`.
For iOS, install the generated app from `build/map-benchmark-ios` onto a
dedicated device using Xcode, then open
`triangulair-map-benchmark://benchmark/map` from a tappable link. The benchmark
build uses `org.triangulair.app.mapbenchmark` for Android/iOS and a distinct
`triangulair-map-benchmark` scheme; it cannot overwrite the ordinary app.
The route refuses to seed unless `EXPO_PUBLIC_TL_MAP_BENCHMARK=1` was compiled
into the bundle. Launch the benchmark route directly (before visiting `/`) so
the root layout mounts only the benchmark's minimal providers, not ordinary
identity/storage/data/sync providers. The iOS and Android route uses a fresh SQLite `:memory:`
database owned by `benchmark:owner`, not the app's encrypted/persistent
database. Every seed starts from a new empty database. It never calls sync,
writes files/credentials, or contacts a tile/OSM/provider service; the map uses
the built-in blank style. `Replace with small control` creates a fresh
100-place database and closes the full workload rather than merely hiding
records.

Controls:

1. **Seed full** provisions 10,000 own saves, 200 followed synthetic people,
   50,000 foreign cached saves, and 500 manual lists.
2. **Apply filter** toggles an actual repository text query for
   `Synthetic cached`; `filterJsMs` measures JS time through the repository
   query, React commit, and the next JS animation-frame callback. A zero-result
   filter is still timed. This is **not** native presentation time, proof the
   frame was displayed, or the product's end-to-end 100 ms measurement.
3. **Trace** switches between the fixed clustered and dense-high-zoom traces.
   **Replay trace** applies all four camera states in order, with one second per
   state. Repeat at least five times after one warm-up.
4. **Expand first cluster** (or tap a rendered cluster) runs the app's actual
   cluster expansion calculation and camera update.
5. **Copy result JSON** copies a machine-readable run record and also logs a
   `TL_MAP_BENCHMARK_RESULT` JSON line. It identifies the schema, workload
   seed/counts, build SHA, app version, OS/version, renderer, provider mode,
   trace, viewport pin count, `filterJsMs`,
   `clusterCameraEventJsMs` (JS elapsed until the matching native camera
   `onRegionDidChange` event), and `traceStepWallMs` (the harness's 1-second
   step schedule, **not** frame time or camera completion). These event/JS
   metrics are diagnostic only. Record device model/RAM and profiler artifact
   location alongside the JSON; model/RAM are operator-supplied metadata.

The full workload gives every one of the 50,000 cached saves exactly one of
200 followed owner IDs (250 saves per person). The 500 lists each contain 20
existing own-save IDs. A deterministic quarter of each place set is clustered
in a distinct dense central area; the rest is city-wide synthetic data.
Validation before display checks all counts, followed-owner associations,
and list membership IDs. Seed `0x416` and schema
`triangulair-native-map-benchmark-v2` form the stable workload identifier.

## Host validation

The automated app tests seed through the same deterministic workload function
and assert counts/relationships, list membership, filter query results, map
pins, small-control isolation, owner/empty-store guards, and trace replay:

```sh
cd apps/mobile
npm ci --workspaces=false
npm run typecheck
npm run check:benchmark-route
npx vitest run src/benchmark/mapWorkload.test.ts
```

The route file itself is deliberately unqualified (`src/app/benchmark/map.tsx`);
platform-specific screens are selected by a component outside the router route
tree. The route check exercises the installed Expo Router route discovery for
Android, iOS, and web and asserts that both `/` and `/benchmark/map` register,
including the path corresponding to the direct app URI. This catches Expo
Router's missing-fallback-sibling error before bundle/export validation.
The runtime configuration check also asserts that the ordinary app keeps its
original IDs/scheme and benchmark builds use distinct application IDs and
scheme.

The data package's existing SQLite performance suite is a separate host
regression check (not native renderer evidence):

```sh
cd packages/data
npm ci --workspaces=false
npm run typecheck
npm run test:ci
npm run test:perf
```

## Physical-device profiling

Use a release-mode build on a lower-end Android and an iPhone. Keep the device
offline so the benchmark's blank style remains provider-independent. Record
model/RAM, OS, build SHA, renderer, workload ID, repetition number, and raw
artifact path. The route's UI metrics do not substitute for presentation
measurements:

1. Warm the map once, start Android Studio System Trace/Frame Timeline and
   Memory Profiler, or Xcode Instruments Core Animation and Allocations/VM
   Tracker.
2. Replay the selected trace. On the profiler timeline, inspect every camera
   transition and report frame-time distribution/dropped frames and peak app
   memory. `traceStepWallMs` is only the runner's one-second schedule.
3. Tap **Apply filter** and correlate the action with the first native frame
   showing the changed pin set. Report this native action-to-presented-frame
   latency separately from `filterJsMs`; ensure zero-result filters are also
   visibly applied. Repeat at least five times and report the raw samples.
4. Tap **Expand first cluster** and correlate the tap through the native
   camera-completion event and presented frame. Report action-to-presented-frame
   separately from `clusterCameraEventJsMs`.

Do not infer visible frame timing from JS `requestAnimationFrame`,
`onRegionDidChange`, or subjective smoothness. Preserve raw captures outside
the repository and inspect them for device/account metadata before sharing.

Compare frame-time distribution against 16.7 ms/frame (60 fps), and the
end-to-end filter measurement against 100 ms. The host suite's query timings
are not evidence for the UI target. Do not treat emulators, mocks, or host
timings as physical-device measurements.

## Gate status

This route seeds an in-memory database only after the app has started and the
operator presses **Seed full**. It does not retain synthetic data across
processes, so it **cannot measure ordinary app cold start with 10k places
already loaded**, nor does its seed-completion time represent launch time.
Cold-start qualification requires a separately approved disposable persistent
benchmark profile and must not use or modify a personal database. Ordinary app
launch and this route's startup are distinct measurements; do not combine them.

The native harness is runnable through its measurement boundary, but no
physical reference devices or profiler tools are available in the current
environment. Android/iPhone measurements remain **pending**, and T-419 must
not treat this baseline as passed.
