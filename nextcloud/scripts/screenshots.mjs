#!/usr/bin/env node
// Screenshots for the Nextcloud app store listing (appinfo/info.xml): docs/screenshots/nextcloud-*.png.
// Not part of the app archive. Offline: the web export in fixture mode (synthetic OpenStreetMap
// data, blank base map, placeholder photos), the example places renamed to invented names (no real
// place, no user data), shown below a plain Nextcloud-like header; the settings page is the real
// template (templates/personal.php, rendered with PHP) with its real translations and CSS.
//
//   cd apps/mobile && EXPO_PUBLIC_OSM_FIXTURES=1 npx expo export --platform web --output-dir dist --clear
//   node ../../nextcloud/scripts/screenshots.mjs [--chrome /usr/bin/google-chrome]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ncDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(ncDir, '..');
const dist = join(repo, 'apps', 'mobile', 'dist');
const out = join(repo, 'docs', 'screenshots');
const { chromium } = createRequire(join(repo, 'apps', 'mobile', 'package.json'))('@playwright/test');
const i = process.argv.indexOf('--chrome');
const executablePath = i >= 0 ? process.argv[i + 1] : undefined;
if (!existsSync(join(dist, 'index.html'))) throw new Error('Build the fixture web export first (see the top of this file).');

/** The example places' names (src/data/demo.ts) → invented ones. */
const NAMES = {
  'Du Pain et des Idées': 'Boulangerie des Lilas',
  'Le Comptoir du Relais': 'Le Comptoir des Tilleuls',
  'Musée d’Orsay': 'Musée de la Verrerie',
  'Jardin du Luxembourg': 'Jardin des Glycines',
  'Sacré-Cœur steps': 'Belvedere steps',
  'Le Baron Rouge': 'Le Tonneau Bleu',
  'Shakespeare and Company': 'Librairie du Héron',
  'New Morning': 'La Cave à Jazz',
  'Parc des Buttes-Chaumont': 'Parc des Coteaux',
  'Le Perchoir': 'Le Nid Perché',
  'Musée Rodin': 'Musée des Moulages',
  'Marché des Enfants Rouges': 'Marché des Halles Vertes',
  'Hôtel Grand Amour': 'Hôtel des Voyageurs',
  'Café de Flore': 'Café des Platanes',
  'Chez Paulette': 'Chez Mireille',
  'Philharmonie de Paris': 'Salle des Concerts',
  'Trattoria Da Lucia': 'Trattoria Da Bruna',
};
const jsEscaped = (s) => s.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
function rename(code) {
  for (const [from, to] of Object.entries(NAMES)) {
    code = code.split(from).join(to).split(jsEscaped(from)).join(jsEscaped(to));
  }
  return code;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json' };
const header = `<header style="height:50px;display:flex;align-items:center;gap:12px;padding:0 16px;background:#00679e;color:#fff;font:600 16px system-ui,sans-serif">
  <img src="/__nc/app.svg" width="20" height="20" style="filter:invert(1)" alt=""><span>TrianguLair</span><span style="margin-inline-start:auto;width:32px;height:32px;border-radius:50%;background:#e6f0f5;color:#00679e;display:grid;place-items:center">A</span></header>`;
const frame = `<!doctype html><html><body style="margin:0;height:100vh;display:flex;flex-direction:column">${header}<iframe src="/?autostart=1" style="flex:1;border:0"></iframe></body></html>`;

function settingsPage(lang) {
  const php = `
    $tr = ${lang === 'fr' ? `json_decode(file_get_contents(${JSON.stringify(join(ncDir, 'l10n', 'fr.json'))}), true)['translations']` : '[]'};
    $l = new class($tr) { public function __construct(private array $tr) {} public function t($s, $p = []) { return vsprintf($this->tr[$s] ?? $s, $p); } };
    function p($s) { echo htmlspecialchars((string)$s, ENT_QUOTES); }
    $_ = ['share' => ['readUrl' => 'https://cloud.example.org/public.php/dav/files/Ab12Cd34Ef/', 'expiration' => null, 'problem' => null],
      'folder' => 'TrianguLair', 'ollamaUrl' => '', 'api' => '#', 'securityUrl' => '#',
      'thirdParty' => ['https://tiles.openfreemap.org', 'https://overpass-api.de', 'https://photon.komoot.io', 'https://nominatim.openstreetmap.org', 'https://commons.wikimedia.org'],
      'webUrl' => 'https://cloud.example.org/index.php/apps/triangulair/web/'];
    include ${JSON.stringify(join(ncDir, 'templates', 'personal.php'))};`;
  const body = execFileSync('php', ['-r', php], { encoding: 'utf8' });
  const css = readFileSync(join(ncDir, 'css', 'personal.css'), 'utf8');
  const nav = ['Personal info', 'Security', 'Notifications', 'TrianguLair'].map((n) => `<li style="padding:10px 16px;border-radius:24px;${n === 'TrianguLair' ? 'background:#e6f0f5;font-weight:600' : ''}">${n}</li>`).join('');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>
    :root{--color-text-maxcontrast:#6b6b6b;--color-error:#c9302c}
    body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#222;background:#fff}
    .section{padding:24px 32px;border-bottom:1px solid #ededed} h2{font-size:20px;margin:0 0 8px}
    .settings-hint{color:#6b6b6b;margin:6px 0} input{padding:8px 10px;border:2px solid #949494;border-radius:8px;font:inherit}
    .button{padding:8px 16px;border-radius:20px;border:0;background:#ededed;font:inherit;font-weight:600} .button.primary{background:#00679e;color:#fff}
    ${css}</style></head><body>${header.replace('<span>TrianguLair</span>', '<span>Settings</span>')}
    <div style="display:flex"><ul style="list-style:none;margin:0;padding:12px;width:240px;flex:none;background:#f6f6f6;min-height:calc(100vh - 50px);box-sizing:border-box">${nav}</ul>
    <main style="flex:1">${body}</main></div></body></html>`;
}

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/__nc/frame') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(frame);
  if (path === '/__nc/app.svg') return res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(readFileSync(join(ncDir, 'img', 'app.svg')));
  if (path === '/__nc/settings') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(settingsPage('en'));
  let file = join(dist, path);
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  let body = readFileSync(file);
  if (type === 'text/javascript') body = rename(body.toString('utf8'));
  res.writeHead(200, { 'content-type': type }).end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const STYLE = JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#ECEBE6' } }] });
const PHOTO = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#CBD5E1"/></svg>';
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, locale: 'en-US', timezoneId: 'Europe/Paris' });
await ctx.route('https://tiles.openfreemap.org/**', (r) => {
  const p = new URL(r.request().url()).pathname;
  if (p.endsWith('.pbf')) return r.fulfill({ status: 200, contentType: 'application/x-protobuf', body: Buffer.alloc(0) });
  if (p === '/planet') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tilejson: '3.0.0', tiles: ['https://tiles.openfreemap.org/planet/x/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 }) });
  return r.fulfill({ status: 200, contentType: 'application/json', body: STYLE });
});
await ctx.route((u) => u.hostname.endsWith('wikimedia.org') || u.hostname.endsWith('wikidata.org'), (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: PHOTO }));
const page = await ctx.newPage();
await page.clock.setSystemTime(new Date('2026-10-23T16:30:00Z'));

await page.goto(`${base}/__nc/frame`);
const app = page.frameLocator('iframe');
await app.locator('[data-pin-id]').first().waitFor({ timeout: 60000 });
const appFrame = page.frames().find((f) => f !== page.mainFrame());
// A clear map: the closure notice put off, the filter panel folded.
await app.getByText('Later', { exact: true }).click({ timeout: 5000 }).catch(() => {});
await app.getByText('Filters', { exact: true }).click({ timeout: 5000 }).catch(() => {});
await appFrame.evaluate(() => window.__tlMap?.jumpTo({ center: [2.352, 48.862], zoom: 12.6 }));
await page.waitForTimeout(1500);
await page.screenshot({ path: join(out, 'nextcloud-map.png') });

await appFrame.evaluate(() => window.__tlMap?.jumpTo({ center: [2.385, 48.857], zoom: 13.1 }));
await page.waitForTimeout(800);
await app.locator('[data-pin-id="local:demoplace06"]').click();
await page.waitForTimeout(1500);
await page.screenshot({ path: join(out, 'nextcloud-place.png') });

await page.goto(`${base}/__nc/settings`);
await page.screenshot({ path: join(out, 'nextcloud-settings.png'), fullPage: false });

await browser.close();
server.close();
for (const n of ['map', 'place', 'settings']) console.log(`docs/screenshots/nextcloud-${n}.png`, statSync(join(out, `nextcloud-${n}.png`)).size, 'bytes');
