#!/usr/bin/env node
// Builds the Nextcloud app: the web app exported for it, and the app's PHP files, assembled into
// build/nextcloud/triangulair/ and archived as build/nextcloud/TrianguLair-nextcloud-app-<version>.tar.gz (one
// top-level folder, `triangulair`, as Nextcloud and its app store want). See docs/nextcloud-app.md.
//
//   cd apps/mobile && npm run build:nextcloud [-- --version 0.9.0-beta.26] [-- --skip-export]
//
// - The web app is exported once for every Nextcloud, with a placeholder base path
//   (lib/Service/WebAssets.php PLACEHOLDER) that the app replaces when it serves the files; with
//   EXPO_PUBLIC_TL_NEXTCLOUD=1 (src/nextcloud) and EXPO_PUBLIC_TL_PWA=1 (service worker, manifest:
//   apps/mobile/scripts/pwa.mjs).
// - Nextcloud's Content Security Policy for the app allows no inline script: the inline scripts of
//   index.html are moved to files, then pwa.mjs runs again so that the service worker precaches them.
// - The bundle must need no eval: checked here (the policy has 'wasm-unsafe-eval', never 'unsafe-eval').
// - The copies of index.html per route and the "not found" pages pwa.mjs writes for static hosts
//   are dropped (the app serves index.html for every route), as are source maps.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ncDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(ncDir, '..');
const appDir = join(repo, 'apps', 'mobile');

/** Must be WebAssets::PLACEHOLDER. */
export const PLACEHOLDER = '/triangulair-nextcloud-base';
// What the archive holds (tests/ and scripts/ stay out: the app store wants only the app).
const APP_FILES = ['appinfo', 'lib', 'templates', 'js', 'css', 'img', 'l10n'];

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name) => process.argv.includes(`--${name}`);

function fail(message) {
  console.error(`build:nextcloud: ${message}`);
  process.exit(1);
}

const version = arg('version') ?? JSON.parse(readFileSync(join(appDir, 'app.json'), 'utf8')).expo.version;
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) fail(`invalid version "${version}"`);
const out = resolve(arg('out') ?? join(repo, 'build', 'nextcloud'));
const exportDir = join(out, 'web-export');

function listFiles(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(relative(dir, p).split(sep).join('/'));
    }
  };
  walk(dir);
  return files.sort();
}

function run(cmd, args, env = {}) {
  execFileSync(cmd, args, { cwd: appDir, stdio: 'inherit', env: { ...process.env, ...env } });
}

const webEnv = { EXPO_PUBLIC_TL_PWA: '1', EXPO_PUBLIC_TL_NEXTCLOUD: '1', TL_WEB_BASE: PLACEHOLDER };

// 1. The web app.
if (!flag('skip-export')) {
  rmSync(exportDir, { recursive: true, force: true });
  run('node', ['scripts/maplibre-worker.mjs']);
  run('npx', ['expo', 'export', '--platform', 'web', '--output-dir', exportDir, '--clear'], webEnv);
}
if (!existsSync(join(exportDir, 'index.html'))) fail(`${exportDir}/index.html not found (export first, without --skip-export).`);
run('node', ['scripts/pwa.mjs', exportDir], webEnv);

// 2. No inline script: each one goes to a file of its own (named after its content).
const indexPath = join(exportDir, 'index.html');
let html = readFileSync(indexPath, 'utf8');
let moved = 0;
html = html.replace(/<script>([\s\S]*?)<\/script>/g, (_m, code) => {
  const name = `tl-inline-${createHash('sha256').update(code).digest('hex').slice(0, 16)}.js`;
  writeFileSync(join(exportDir, name), `${code.trim()}\n`);
  moved++;
  return `<script src="${PLACEHOLDER}/${name}"></script>`;
});
if (/<script(?![^>]*\bsrc=)[^>]*>/.test(html)) fail('index.html still has an inline script.');
if (/\son[a-z]+="/i.test(html)) fail('index.html has an inline event handler.');
writeFileSync(indexPath, html);
// The service worker again, with the new files in its precache list and a new version.
if (moved) run('node', ['scripts/pwa.mjs', exportDir], webEnv);

// 3. Only what the app serves.
for (const f of listFiles(exportDir)) {
  if (f.endsWith('.map') || f === 'metadata.json' || f === '404.html' || f.startsWith('error/') || (f !== 'index.html' && f.endsWith('/index.html'))) rmSync(join(exportDir, f));
}
/** Removes the folders left empty (those of the route copies). */
function pruneEmpty(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const p = join(dir, e.name);
    pruneEmpty(p);
    if (readdirSync(p).length === 0) rmSync(p, { recursive: true });
  }
}
pruneEmpty(exportDir);

// 4. Checks: the base path is the placeholder everywhere, no eval, the precache list is complete.
const files = listFiles(exportDir);
for (const f of files.filter((x) => x.endsWith('.js'))) {
  const code = readFileSync(join(exportDir, f), 'utf8');
  // Two evals are known and never run in a browser: a Node-only branch of a UUID helper
  // (`eval('require')('node:crypto')`, taken when there is neither `crypto` nor `window`) and the
  // fetch-and-eval loader of Expo's split bundles, used only without `window` (a browser loads them
  // with script elements). Any other one fails the build.
  const known = [/eval\('require'\)\('node:crypto'\)/g, /if\(200===status\)return eval\(body\)/g];
  const evals = (code.match(/(^|[^.\w$])eval\s*\(/g) ?? []).length - known.reduce((n, re) => n + (code.match(re) ?? []).length, 0);
  const fns = (code.match(/\bnew Function\s*\(/g) ?? []).length;
  if (evals > 0 || fns > 0) fail(`${f}: ${evals} eval and ${fns} new Function calls: the Content Security Policy has no 'unsafe-eval'.`);
}
const sw = readFileSync(join(exportDir, 'sw.js'), 'utf8');
const cfg = JSON.parse(/^const TL_PWA = (.*);$/m.exec(sw)?.[1] ?? 'null');
if (!cfg || cfg.base !== PLACEHOLDER) fail('sw.js: unexpected base path');
for (const f of cfg.files) if (!files.includes(f)) fail(`sw.js precaches a missing file: ${f}`);
if (!readFileSync(indexPath, 'utf8').includes(`src="${PLACEHOLDER}/_expo/static/js/web/entry-`)) fail('index.html does not load the app from the placeholder base path');

// 5. Translations (l10n/<lang>.json for PHP, .js for scripts, Nextcloud's format): every string the
// PHP side translates ($l->t('…') in lib/ and templates/) has a French translation, both files agree.
{
  const sources = new Set();
  for (const d of ['lib', 'templates']) {
    for (const f of listFiles(join(ncDir, d)).filter((x) => x.endsWith('.php'))) {
      for (const m of readFileSync(join(ncDir, d, f), 'utf8').matchAll(/\$l->t\('((?:[^'\\]|\\.)*)'/g)) sources.add(m[1].replace(/\\(.)/g, '$1'));
    }
  }
  for (const lang of ['fr']) {
    const json = JSON.parse(readFileSync(join(ncDir, 'l10n', `${lang}.json`), 'utf8'));
    const js = readFileSync(join(ncDir, 'l10n', `${lang}.js`), 'utf8');
    const m = /^OC\.L10N\.register\(\s*"triangulair",\s*(\{[\s\S]*\}),\s*"([^"]*)"\);\s*$/.exec(js);
    if (!m) fail(`l10n/${lang}.js: not OC.L10N.register("triangulair", {…}, "…")`);
    if (JSON.stringify(JSON.parse(m[1])) !== JSON.stringify(json.translations) || m[2] !== json.pluralForm) fail(`l10n/${lang}.js and l10n/${lang}.json differ`);
    const missing = [...sources].filter((s) => !json.translations[s]);
    if (missing.length) fail(`l10n/${lang}.json: no translation for ${missing.map((s) => JSON.stringify(s)).join(', ')}`);
  }
}

// 6. The app folder and its archive.
const target = join(out, 'triangulair');
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const d of APP_FILES) cpSync(join(ncDir, d), join(target, d), { recursive: true });
cpSync(join(repo, 'LICENSE'), join(target, 'LICENSE'));
// The app store shows the section of the version it publishes as the release notes.
cpSync(join(repo, 'CHANGELOG.md'), join(target, 'CHANGELOG.md'));
cpSync(exportDir, join(target, 'web'), { recursive: true });
const infoPath = join(target, 'appinfo', 'info.xml');
writeFileSync(infoPath, readFileSync(infoPath, 'utf8').replace(/<version>[^<]*<\/version>/, `<version>${version}</version>`));

for (const f of listFiles(target)) if (f.split('/').some((seg) => seg.startsWith('.') || seg === 'tests')) fail(`unexpected file in the archive: ${f}`);

const archive = join(out, `TrianguLair-nextcloud-app-${version}.tar.gz`);
rmSync(archive, { force: true });
execFileSync('tar', ['--sort=name', '--owner=0', '--group=0', '--numeric-owner', '--mtime=2020-01-01 00:00Z', '-czf', archive, '-C', out, 'triangulair'], { stdio: 'inherit' });

let bytes = 0;
for (const f of listFiles(target)) bytes += statSync(join(target, f)).size;
console.log(`build:nextcloud: ${relative(repo, archive)} · version ${version} · ${listFiles(target).length} files (${(bytes / 1e6).toFixed(1)} MB) · ${moved} inline script(s) moved`);
