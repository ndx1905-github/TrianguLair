/**
 * Storage settings against a disposable real Apache mod_dav server. Set STORAGE_E2E_DAV_URL to its
 * origin (for example http://127.0.0.1:49153); defaults to the legacy local fixture.
 *
 * - The browser reaches the write side through a small CORS proxy started here (the reverse-proxy
 *   rule the connection test suggests); pointing at Apache directly shows the CORS diagnosis.
 * - The read address must be a public https URL to be certified, so friends' address is
 *   `https://friends.triangulair.test/pub/…`, answered by Playwright from Apache's anonymous `/pub`
 *   alias of the same folders (with `Access-Control-Allow-Origin: *`).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';

import { acceptFirstSharingDisclosure, autostart, expect, test } from './helpers';

const DAV = (process.env['STORAGE_E2E_DAV_URL'] ?? 'http://127.0.0.1:8081').replace(/\/+$/, '');
 const davEndpoint = new URL(DAV);
const AUTH = 'Basic ' + Buffer.from('alice:s3cret').toString('base64');
const FRIENDS = 'https://friends.triangulair.test';

let proxy: http.Server | null = null;
let proxyUrl = '';

async function davUp(): Promise<boolean> {
  try {
    const r = await fetch(`${DAV}/dav/`, { method: 'PROPFIND', headers: { authorization: AUTH, depth: '0' } });
    return r.status === 207;
  } catch {
    return false;
  }
}

test.beforeAll(async () => {
  if (!(await davUp())) return;
  proxy = http.createServer((req, res) => {
    const cors = {
      'access-control-allow-origin': req.headers.origin ?? '*',
      'access-control-allow-methods': 'GET, HEAD, PUT, DELETE, PROPFIND, MKCOL, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type, Depth, If-Match, If-None-Match',
      'access-control-expose-headers': 'ETag, OC-ETag, Content-Length',
      vary: 'Origin',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    const up = http.request({ hostname: davEndpoint.hostname, port: davEndpoint.port, path: req.url, method: req.method, headers: { ...req.headers, host: davEndpoint.host } }, (r) => {
      // Apache's redirects (a folder without its trailing slash) name itself: keep them on the proxy,
      // or the browser leaves it and fails on CORS.
      const location = typeof r.headers.location === 'string' ? r.headers.location.replace(DAV, proxyUrl) : undefined;
      res.writeHead(r.statusCode ?? 502, { ...r.headers, ...cors, ...(location && { location }) });
      r.pipe(res);
    });
    up.on('error', () => {
      res.writeHead(502, cors);
      res.end();
    });
    req.pipe(up);
  });
  await new Promise<void>((resolve) => proxy!.listen(0, '127.0.0.1', resolve));
  proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => (proxy ? proxy.close(() => resolve()) : resolve()));
});

test.beforeEach(async ({ page }) => {
  test.skip(!proxy, `Apache WebDAV at ${DAV} is not running`);
  // Friends' read address: anonymous GET on Apache's /pub alias, made readable by any origin.
  await page.route(`${FRIENDS}/**`, async (route) => {
    const url = route.request().url().replace(FRIENDS, DAV);
    const r = await route.fetch({ url, headers: {} });
    await route.fulfill({ response: r, headers: { ...r.headers(), 'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag' } });
  });
});

const folder = () => `e2e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

async function davMkdir(dir: string): Promise<void> {
  const parts = dir.split('/').filter(Boolean);
  for (let i = 1; i <= parts.length; i++) {
    const r = await fetch(`${DAV}/dav/${parts.slice(0, i).join('/')}/`, { method: 'MKCOL', headers: { authorization: AUTH } });
    expect([201, 405].includes(r.status), `MKCOL ${parts.slice(0, i).join('/')}: ${r.status}`).toBe(true);
  }
}

async function davPut(path: string, body: Uint8Array | string): Promise<void> {
  const parts = path.split('/').slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    const r = await fetch(`${DAV}/dav/${parts.slice(0, i).join('/')}/`, { method: 'MKCOL', headers: { authorization: AUTH } });
    expect([201, 405].includes(r.status), `MKCOL ${parts.slice(0, i).join('/')}: ${r.status}`).toBe(true);
  }
  const r = await fetch(`${DAV}/dav/${path}`, { method: 'PUT', headers: { authorization: AUTH }, body: typeof body === 'string' ? body : Buffer.from(body) });
  expect(r.status).toBeLessThan(300);
}

/** Every file under `dir` (relative paths), by PROPFIND depth 1 per folder. */
async function davList(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string) => {
    const r = await fetch(`${DAV}/dav/${dir}/${rel}`, { method: 'PROPFIND', headers: { authorization: AUTH, depth: '1' } });
    const xml = await r.text();
    for (const m of xml.matchAll(/<D:href>([^<]+)<\/D:href>/g)) {
      const href = decodeURIComponent(m[1]!);
      const sub = href.slice(href.indexOf(`/dav/${dir}/`) + `/dav/${dir}/`.length);
      if (!sub || sub === rel) continue;
      if (sub.endsWith('/')) await walk(sub);
      else out.push(sub);
    }
  };
  await walk('');
  return out.sort();
}

/** Find the active owner namespace by the signed index published inside it. */
async function certifiedScope(dir: string): Promise<string> {
  const paths = await davList(dir);
  const index = paths.find((path) => /^owners\/[^/]+\/index\.json$/.test(path));
  expect(index, `no certified owner index under ${dir}`).toBeTruthy();
  return `${dir}/${index!.slice(0, -'index.json'.length)}`;
}

async function davGet(path: string): Promise<Buffer | null> {
  const r = await fetch(`${DAV}/dav/${path}`, { headers: { authorization: AUTH } });
  return r.status === 200 ? Buffer.from(await r.arrayBuffer()) : null;
}

/** Fills the generic WebDAV form for `dir` (write through `base`) and runs the test. */
async function fillWebDav(page: Page, base: string, dir: string, password = 's3cret'): Promise<void> {
  await page.getByTestId('choice-webdav').click();
  await page.getByTestId('field-davUrl').fill(`${base}/dav/${dir}/`);
  await page.getByTestId('field-davUser').fill('alice');
  await page.getByTestId('field-davPassword').fill(password);
  await page.getByTestId('field-readUrl').fill(`${FRIENDS}/pub/${dir}/`);
  await page.getByTestId('setup-test').click();
  await expect(page.getByTestId('test-summary')).toBeVisible({ timeout: 30_000 });
}

async function connect(page: Page, dir: string): Promise<void> {
  await davMkdir(dir);
  await page.goto(autostart('/storage'));
  await page.getByTestId('storage-connect').click();
  await fillWebDav(page, proxyUrl, dir);
  await expect(page.getByTestId('test-summary')).toContainText('Everything works');
  await expect(page.getByTestId('first-sharing-disclosure')).toContainText('Existing places already visible to friends will remain visible.');
  await expect(page.getByTestId('master-go')).toHaveCount(0);
  await acceptFirstSharingDisclosure(page);
  await page.getByTestId('master-go').click();
  await expect(page.getByTestId('storage-connected-banner')).toBeVisible();
}

test('connection test: wrong password, CORS, then a working storage is connected', async ({ page }) => {
  const dir = folder();
  await davMkdir(dir);
  await page.goto(autostart('/storage'));
  await expect(page.getByTestId('storage-local')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('storage-connect').click();

  // Wrong password: rejected credentials.
  await fillWebDav(page, proxyUrl, dir, 'wrong');
  await expect(page.getByTestId('step-reach-fail')).toBeVisible();
  await expect(page.getByTestId('step-reach-outcome')).toContainText('refused the user name or password');
  await expect(page.getByTestId('fix-davCredentials')).toBeVisible();

  // Apache directly: no CORS headers, so the browser cannot talk to it; the fix carries this origin.
  await page.getByTestId('field-davUrl').fill(`${DAV}/dav/${dir}/`);
  await page.getByTestId('field-davPassword').fill('s3cret');
  await page.getByTestId('setup-test').click();
  await expect(page.getByTestId('step-reach-outcome')).toContainText('CORS', { timeout: 30_000 });
  await expect(page.getByTestId('fix-webdavCorsApache-copy')).toContainText('Access-Control-Allow-Origin "http://127.0.0.1:');

  // A read address on a private network cannot be certified.
  await page.getByTestId('field-davUrl').fill(`${proxyUrl}/dav/${dir}/`);
  await page.getByTestId('field-readUrl').fill('https://192.168.1.20/pub/');
  await expect(page.getByTestId('field-readUrl-problem')).toBeVisible();

  // Through the CORS proxy, with a public read address: every step passes, then connect.
  await page.getByTestId('field-readUrl').fill(`${FRIENDS}/pub/${dir}/`);
  await page.getByTestId('setup-test').click();
  await expect(page.getByTestId('test-summary')).toContainText('Everything works', { timeout: 30_000 });
  await expect(page.getByTestId('first-sharing-disclosure')).toBeVisible();
  for (const s of ['reach', 'write', 'publicRead', 'etag', 'certifiable', 'existing']) await expect(page.getByTestId(`step-${s}-ok`)).toBeVisible();
  // No test file left behind.
  const listing = await fetch(`${DAV}/dav/${dir}/`, { method: 'PROPFIND', headers: { authorization: AUTH, depth: '1' } });
  expect(await listing.text()).not.toContain('.triangulair-test-');
  await page.screenshot({ path: 'test-results/storage-test-ok.png', fullPage: true });

  await acceptFirstSharingDisclosure(page);
  await page.getByTestId('master-go').click(); // primary device: no phrase needed
  await expect(page.getByTestId('storage-connected-banner')).toBeVisible();
  await page.getByTestId('storage-done').click();
  await expect(page.getByTestId('storage-read-address')).toContainText(`${FRIENDS}/pub/${dir}/owners/`);
  await expect(page.getByTestId('storage-protocol')).toHaveText('WebDAV');

  // Kept across reloads (secret store).
  await page.reload();
  await expect(page.getByTestId('storage-read-address')).toContainText(`${FRIENDS}/pub/${dir}/owners/`, { timeout: 30_000 });
});

test('move to another storage: lossless copy, verified, certified, old storage kept as redirect', async ({ page }) => {
  const a = folder();
  const b = folder();
  await connect(page, a);
  await davMkdir(b);

  // The sync engine publishes the (demo) places on A once connected: packs, my document, vault, index.
  await expect.poll(async () => (await davList(a)).some((path) => /^owners\/[^/]+\/index\.json$/.test(path)), { timeout: 30_000 }).toBe(true);
  const aScope = await certifiedScope(a);
  // Wait until the first publication is over (the listing stops changing): the move plan counts
  // the files at that moment, and an old document file is kept one publication longer.
  let last = '';
  await expect
    .poll(async () => {
      const now = (await davList(aScope)).sort().join('|');
      const stable = now === last;
      last = now;
      return stable;
    }, { timeout: 30_000, intervals: [1500] })
    .toBe(true);
  const files: Record<string, Uint8Array> = {};
  for (const p of await davList(aScope)) files[p] = new Uint8Array((await davGet(`${aScope}/${p}`))!);
  const index = JSON.parse((await davGet(`${aScope}/index.json`))!.toString()) as {
    owner: string;
    packs: { file: string }[];
    public?: { file: string };
  };
  // The deterministic demo sync has real, cryptographically indexed media objects.
  // These are the positive counterpart to the raw-public-file rejection case below.
  const signedPhotoPaths = index.packs.map(({ file }) => file).filter((file) => file.startsWith('media/'));
  expect(signedPhotoPaths.length, 'the fixture has independently signed photo objects').toBeGreaterThan(0);
  const verifiedPaths = new Set([
    ...index.packs.map(({ file }) => file),
    ...(index.public ? [index.public.file] : []),
    `keys/${index.owner.replace(/^ed25519:/, '')}.bin`,
    'index.json',
    'vault.bin',
  ]);
  const scopedPaths = Object.keys(files).filter((path) => verifiedPaths.has(path));
  expect(scopedPaths.length).toBeGreaterThan(0);
  expect(Object.keys(files).filter((p) => p.startsWith('packs/')).length).toBeGreaterThan(0);

  await page.getByTestId('storage-done').click();
  await page.getByTestId('storage-change').click();
  await fillWebDav(page, proxyUrl, b);
  await expect(page.getByTestId('test-summary')).toContainText('Everything works');
  await page.getByTestId('setup-use').click();
  const bScope = `${b}/${aScope.slice(a.length + 1)}`;

  await expect(page.getByTestId('move-plan')).toContainText(`${scopedPaths.length} files`, { timeout: 30_000 });
  await expect(page.getByTestId('move-invitations')).toBeVisible();
  await page.screenshot({ path: 'test-results/storage-move-plan.png', fullPage: true });
  await page.getByTestId('move-start').click();
  await expect(page.getByTestId('move-verified')).toContainText(`All ${scopedPaths.length} files verified`, { timeout: 60_000 });
  // Verify valid signed media at the migration boundary, before post-switch sync can
  // legitimately republish/remove superseded objects.
  for (const file of signedPhotoPaths) {
    expect(await davGet(`${bScope}/${file}`), `verified signed photo ${file}`).not.toBeNull();
    expect(Buffer.compare((await davGet(`${bScope}/${file}`))!, Buffer.from(files[file]!)), file).toBe(0);
  }
  await page.getByTestId('master-go').click();
  await expect(page.getByTestId('move-done')).toBeVisible({ timeout: 30_000 });
  // The sync engine published right away (no "at the next synchronization").
  await expect(page.getByTestId('move-republish')).toHaveCount(0);

  // A untouched except its index, which is now the signed redirect: the same bytes as B's new index
  // (certifying B's address). Every file that index lists is on B, identical to A's copy when A had
  // it (the engine may have rewritten my own document at B, then removed the superseded copy).
  for (const [p, d] of Object.entries(files)) {
    if (p === 'index.json') continue;
    // My vault is rewritten whenever its records change (T-206: it also keeps my storage settings,
    // which the connection test updates): present on both, not byte-for-byte frozen.
    if (p === 'vault.bin') {
      expect(await davGet(`${aScope}/${p}`)).not.toBeNull();
      expect(await davGet(`${bScope}/${p}`)).not.toBeNull();
      continue;
    }
    expect(Buffer.compare((await davGet(`${aScope}/${p}`))!, Buffer.from(d)), p).toBe(0);
  }
  const newIndex = (await davGet(`${bScope}/index.json`))!;
  const idx = JSON.parse(newIndex.toString()) as { owner: string; sharing_cert: { location: string }; packs: { file: string }[] };
  expect(idx.sharing_cert.location).toBe(`${FRIENDS}/pub/${b}/owners/${idx.owner.replace(/^ed25519:/, '')}/`);
  expect(Buffer.compare((await davGet(`${aScope}/index.json`))!, newIndex)).toBe(0);
  for (const { file } of idx.packs) {
    const onB = await davGet(`${bScope}/${file}`);
    expect(onB, file).not.toBeNull();
    if (files[file]) expect(Buffer.compare(onB!, Buffer.from(files[file]!)), file).toBe(0);
  }
  await page.getByTestId('move-finish').click();
  await expect(page.getByTestId('storage-read-address')).toHaveText(idx.sharing_cert.location);
  await expect(page.getByTestId('storage-previous')).toContainText(`${FRIENDS}/pub/${a}/owners/`);
  await expect(page.getByTestId('storage-previous')).toContainText('Redirect kept until');
});

test('a public raw file outside the signed index keeps the move pending and is never transferred', async ({ page }) => {
  const a = folder();
  const b = folder();
  await connect(page, a);
  await davMkdir(b);
  await expect.poll(async () => (await davList(a)).some((path) => /^owners\/[^/]+\/index\.json$/.test(path)), { timeout: 30_000 }).toBe(true);
  const aScope = await certifiedScope(a);
  const rawPath = 'public/raw-unindexed-e2e.bin';
  const rawBytes = Buffer.from('synthetic public raw bytes, not signed');
  await davPut(`${aScope}/${rawPath}`, rawBytes);

  await page.getByTestId('storage-done').click();
  await page.getByTestId('storage-change').click();
  await fillWebDav(page, proxyUrl, b);
  await page.getByTestId('setup-use').click();

  await expect(page.getByTestId('move-error-ownership')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('move-start')).toHaveCount(0);
  expect(await davGet(`${aScope}/${rawPath}`)).toEqual(rawBytes);
  expect(await davGet(`${b}/${aScope.slice(a.length + 1)}/${rawPath}`)).toBeNull();
});

test('a move onto a folder holding other content overwrites nothing', async ({ page }) => {
  const a = folder();
  const b = folder();
  await connect(page, a);
  await davMkdir(b);
  const aScope = await certifiedScope(a);
  const bScope = `${b}/${aScope.slice(a.length + 1)}`;
  await davPut(`${bScope}/index.json`, '{"someone":"else","seq":42}');
  await page.getByTestId('storage-done').click();
  await page.getByTestId('storage-change').click();
  await fillWebDav(page, proxyUrl, b);
  await page.getByTestId('setup-use').click();
  await expect(page.getByTestId('move-error-destination')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('move-start')).toHaveCount(0);
  expect((await davGet(`${bScope}/index.json`))!.toString()).toBe('{"someone":"else","seq":42}');
});
