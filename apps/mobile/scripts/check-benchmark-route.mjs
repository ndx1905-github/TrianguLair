import { readFileSync, readdirSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { getRoutes } = require('expo-router/build/getRoutes');
const appRoot = resolve('src/app');
const appConfig = require('../app.config.js');
const baseConfig = JSON.parse(readFileSync(resolve('app.json'), 'utf8')).expo;
const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (/\.(?:tsx|ts|jsx|js)$/.test(entry.name)) files.push(`./${relative(appRoot, path).split(sep).join('/')}`);
  }
}
walk(appRoot);
const context = Object.assign(() => ({ default: () => null }), { keys: () => files });

function routePaths(node, prefix = '') {
  if (!node) return [];
  const path = [prefix, node.route].filter(Boolean).join('/');
  return [
    ...(node.type === 'route' ? [path] : []),
    ...(node.children ?? []).flatMap((child) => routePaths(child, path)),
  ];
}

for (const platform of ['android', 'ios', 'web']) {
  const tree = getRoutes(context, {
    platformRoutes: true,
    platform,
    ignoreEntryPoints: true,
    internal_stripLoadRoute: true,
    getSystemRoute: ({ route, type }) => ({
      route,
      type,
      generated: true,
      contextKey: `./${route}.tsx`,
      dynamic: null,
      children: [],
      loadRoute: () => ({ default: () => null }),
    }),
  });
  const paths = routePaths(tree);
  if (!paths.includes('benchmark/map')) {
    throw new Error(`benchmark route missing on ${platform}: ${paths.filter((p) => p.includes('benchmark')).join(', ')}`);
  }
  if (!paths.includes('index')) {
    throw new Error(`ordinary index route missing on ${platform}; found ${paths.slice(0, 20).join(', ')}`);
  }
  const directLink = new URL('triangulair-map-benchmark://benchmark/map');
  const directPath = `/${directLink.hostname}${directLink.pathname}`.replace(/\/+$/, '');
  if (directPath !== '/benchmark/map') {
    throw new Error(`direct URL did not identify /benchmark/map: ${directPath}`);
  }
  process.stdout.write(`${platform}: / registered; direct ${directPath} route registered\n`);
}

const previousFlag = process.env.EXPO_PUBLIC_TL_MAP_BENCHMARK;
const previousFreeSigning = process.env.TL_FREE_SIGNING;
const previousIosBundleId = process.env.TL_IOS_BUNDLE_ID;
delete process.env.EXPO_PUBLIC_TL_MAP_BENCHMARK;
delete process.env.TL_FREE_SIGNING;
delete process.env.TL_IOS_BUNDLE_ID;
const ordinary = appConfig({ config: baseConfig });
if (ordinary.android.package !== 'org.triangulair.app' || ordinary.ios.bundleIdentifier !== 'org.triangulair.app' || ordinary.scheme !== 'triangulair') {
  throw new Error('ordinary app identifiers changed by default');
}
process.env.EXPO_PUBLIC_TL_MAP_BENCHMARK = '1';
const benchmark = appConfig({ config: baseConfig });
if (
  benchmark.android.package !== 'org.triangulair.app.mapbenchmark' ||
  benchmark.ios.bundleIdentifier !== 'org.triangulair.app.mapbenchmark' ||
  benchmark.scheme !== 'triangulair-map-benchmark'
) {
  throw new Error('benchmark build identifiers are not isolated');
}
process.env.TL_FREE_SIGNING = '1';
const freeSignedBenchmark = appConfig({ config: baseConfig });
if (freeSignedBenchmark.ios.bundleIdentifier !== 'org.triangulair.app.dev.mapbenchmark') {
  throw new Error('free-signed benchmark build identifier is not isolated');
}
if (previousFlag === undefined) delete process.env.EXPO_PUBLIC_TL_MAP_BENCHMARK;
else process.env.EXPO_PUBLIC_TL_MAP_BENCHMARK = previousFlag;
if (previousFreeSigning === undefined) delete process.env.TL_FREE_SIGNING;
else process.env.TL_FREE_SIGNING = previousFreeSigning;
if (previousIosBundleId === undefined) delete process.env.TL_IOS_BUNDLE_ID;
else process.env.TL_IOS_BUNDLE_ID = previousIosBundleId;
process.stdout.write('ordinary app IDs unchanged; benchmark IDs isolated\n');
