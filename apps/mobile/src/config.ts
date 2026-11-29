/**
 * App configuration (single module). Values can be overridden at build time
 * with EXPO_PUBLIC_* environment variables (inlined by Expo's bundler).
 */

/**
 * Configured base map style (OpenFreeMap Positron): the "Positron" choice of Settings › Map, and the
 * first fallback of every other choice (the default is the app's own style, baseMapChoice.ts).
 */
export const MAP_STYLE_URL: string =
  process.env.EXPO_PUBLIC_MAP_STYLE_URL ?? 'https://tiles.openfreemap.org/styles/positron';

/**
 * Style used in dark mode. Defaults to OpenFreeMap "dark" (a Positron-like dark
 * variant). Set it equal to MAP_STYLE_URL to keep a light map in dark mode.
 */
export const MAP_STYLE_URL_DARK: string =
  process.env.EXPO_PUBLIC_MAP_STYLE_URL_DARK ?? 'https://tiles.openfreemap.org/styles/dark';

/**
 * The vector tiles (TileJSON) and glyphs of the app's own base map style ("TrianguLair",
 * components/map/triangulairStyle.ts): OpenFreeMap's, in the OpenMapTiles schema, no key needed.
 */
export const OWN_STYLE_TILES_URL: string =
  process.env.EXPO_PUBLIC_MAP_TILES_URL ?? 'https://tiles.openfreemap.org/planet';
export const OWN_STYLE_GLYPHS_URL: string =
  process.env.EXPO_PUBLIC_MAP_GLYPHS_URL ?? 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

/** Other keyless OpenFreeMap styles offered in Settings › Map (they have no dark variant). */
export const OFM_LIBERTY_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const OFM_BRIGHT_URL = 'https://tiles.openfreemap.org/styles/bright';

/**
 * Jawg Maps (Settings › Map, off by default): needs the user's own access token, typed on the
 * device and kept there; never in the repository or a build. MapLibre style address:
 * https://api.jawg.io/styles/<style id>.json?access-token=<token> (jawg.io docs, MapLibre GL JS).
 */
export const JAWG_STYLES_URL = 'https://api.jawg.io/styles';
export const JAWG_STYLE_LIGHT = 'jawg-streets';
export const JAWG_STYLE_DARK = 'jawg-dark';
/** Where to get a free token (a Jawg account). */
export const JAWG_SIGNUP_URL = 'https://www.jawg.io/';
export const JAWG_ATTRIBUTION_URL = 'https://www.jawg.io/';

function urlList(value: string | undefined): string[] {
  return (value ?? '').split(/[\s,]+/).filter(Boolean);
}

/**
 * Fixture mode: OSM requests are answered with the osm package's test fixtures
 * (synthetic places in the Marais), for offline demos and screenshots.
 */
export const OSM_FIXTURES: boolean = process.env.EXPO_PUBLIC_OSM_FIXTURES === '1';

/**
 * Test builds: seed the sample places as my own saves and the example friend on first launch
 * (src/data/demo.ts `seedDemoData`), as the end-to-end tests expect. Always on in fixture mode;
 * EXPO_PUBLIC_DEMO_SEED=1 turns it on in another build (`?demoSeed=0` below turns it off). Real builds seed nothing but the starter
 * tags; the user can ask for examples on the first launch ("Show me with examples").
 */
export const DEMO_SEED: boolean = (OSM_FIXTURES || process.env.EXPO_PUBLIC_DEMO_SEED === '1') && !noSeedRequested();

/**
 * Fixture mode on the web: `?demoSeed=0` on the first page loaded makes it a real user's first
 * launch (no seed), so the end-to-end tests can go through "Show me with examples". Read once, at
 * start-up: the first-launch screens drop the query.
 */
function noSeedRequested(): boolean {
  if (!OSM_FIXTURES) return false;
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('demoSeed') === '0';
  } catch {
    return false;
  }
}

/**
 * Fallback base map styles (spec "Error cases", map tiles unavailable), tried in order when the
 * style above or its tiles cannot be loaded and the cache has nothing for the area: a mirror or a
 * self-hosted copy in the same OpenMapTiles schema. Comma or space separated. After the last one
 * the map shows a plain background (pins and zones still work) and says the base map is
 * unavailable. Empty by default: OpenFreeMap has a single public host, and the other public
 * services of the spec (OSM vector tiles, Protomaps) need a style of their own or a key. The
 * fixture build (end-to-end tests) uses an address that never resolves, answered by the tests.
 */
export const MAP_STYLE_FALLBACK_URLS: string[] = process.env.EXPO_PUBLIC_MAP_STYLE_FALLBACK_URLS
  ? urlList(process.env.EXPO_PUBLIC_MAP_STYLE_FALLBACK_URLS)
  : OSM_FIXTURES
    ? ['https://tiles.fallback.invalid/styles/positron']
    : [];

/** Fallback styles in dark mode; defaults to the light list when only that one is set. */
export const MAP_STYLE_FALLBACK_URLS_DARK: string[] = process.env.EXPO_PUBLIC_MAP_STYLE_FALLBACK_URLS_DARK
  ? urlList(process.env.EXPO_PUBLIC_MAP_STYLE_FALLBACK_URLS_DARK)
  : process.env.EXPO_PUBLIC_MAP_STYLE_FALLBACK_URLS
    ? MAP_STYLE_FALLBACK_URLS
    : OSM_FIXTURES
      ? ['https://tiles.fallback.invalid/styles/dark']
      : [];

/** Attribution that must stay visible on the map (spec "Base map"; the words are `map.attribution`). */
export const MAP_ATTRIBUTION_URL = 'https://www.openstreetmap.org/copyright';
/** "Report an error": OpenStreetMap's own page for reporting a mistake on the map. */
export const MAP_REPORT_URL = 'https://www.openstreetmap.org/fixthemap';

/** Fallback camera (Paris), used when there is no place to fit. */
export const INITIAL_CENTER = { lat: 48.8586, lon: 2.3417 };
export const INITIAL_ZOOM = 12.3;

/** Max number of color bands drawn on a multi-tag pin. */
export const MAX_PIN_BANDS = 3;


/** Sent in the OSM services' User-Agent (their usage policies require a contact). */
export const APP_VERSION = '0.0.1';
export const APP_CONTACT_URL: string =
  process.env.EXPO_PUBLIC_APP_CONTACT_URL ?? 'https://github.com/ndx1905-github/TrianguLair';

/**
 * The guide to hosting the web version and allowing it on a storage (CORS), linked from the web
 * version when a storage does not answer (docs/self-host-web.md).
 */
export const WEB_HOSTING_GUIDE_URL: string =
  process.env.EXPO_PUBLIC_WEB_GUIDE_URL ?? `${APP_CONTACT_URL}/blob/main/docs/self-host-web.md`;

/** The guide's section on public lists: what uMap and other websites need to read the public file. */
export const PUBLIC_LISTS_GUIDE_URL: string = `${WEB_HOSTING_GUIDE_URL.replace(/#.*$/, '')}#public-lists-umap-and-other-websites`;

/** Force the UI language ("en" or "fr"); default: the device language. */
export const FORCED_LOCALE: string | undefined = process.env.EXPO_PUBLIC_LOCALE || undefined;
