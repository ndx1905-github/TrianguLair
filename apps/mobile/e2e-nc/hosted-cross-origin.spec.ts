/**
 * A hosted guest whose new device opens the web app on ANOTHER origin than the Nextcloud that hosts
 * them (0.9.0-beta.64 report: « Votre stockage n'a pas donné ses clés à cet appareil (no answer) »
 * after pasting the other device's code, « Rien ne répond à cette adresse » with the 12 words).
 * The guest joins on the Nextcloud's own web app and publishes; a new device on the other origin is
 * added by pasting the codes (the way a hosted space has: no drop); another one restores with the
 * 12 words. Every request of the new devices to the Nextcloud is cross-origin.
 *
 * Environment (nextcloud/tests/cross-origin.sh): TL_NC_PUBLIC, TL_NC_INTERNAL (the same server for
 * the test's own API calls), TL_APP_ORIGIN, TL_NC_USER, TL_NC_APPPW.
 */
import { expect, test, type Page } from '@playwright/test';

const NC = process.env['TL_NC_PUBLIC']!;
const INTERNAL = process.env['TL_NC_INTERNAL']!;
const APP = process.env['TL_APP_ORIGIN']!;
const USER = process.env['TL_NC_USER'] ?? 'admin';
const APPPW = process.env['TL_NC_APPPW']!;
const NC_WEB = `${NC}/index.php/apps/triangulair/web`;

/** Requests to the Nextcloud that failed or were refused, for the failure report. */
function watch(page: Page, problems: string[]): void {
  // The pages' warnings and errors in the job's log (no trace: see playwright.config.ts).
  page.on('console', (m) => {
    if ((m.type() === 'warning' || m.type() === 'error') && !/openfreemap|ERR_NAME_NOT_RESOLVED|GL Driver/.test(m.text())) console.log(`[${new URL(page.url() || 'about:blank').host || 'page'}] ${m.type()}: ${m.text().slice(0, 300)}`);
  });
  page.on('requestfailed', (r) => {
    if (r.url().startsWith(NC) && !/ERR_ABORTED/.test(r.failure()?.errorText ?? '')) {
      problems.push(`${r.method()} ${r.url()} ${r.failure()?.errorText}`);
      console.log(`failed: ${r.method()} ${r.url()} ${r.failure()?.errorText}`);
    }
  });
  page.on('response', (r) => {
    if (r.url().startsWith(`${NC}/index.php/apps/triangulair/hosted/`) && r.status() >= 500) problems.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
}

test('hosted guest: a device on another origin pairs by pasting the codes, another restores with the 12 words', async ({ browser }) => {
  test.skip(!NC || !APP || !APPPW, 'nextcloud/tests/cross-origin.sh sets the servers up');
  const problems: string[] = [];
  // The host's invitation: TL_HOSTED_INVITE (smoke.sh makes it with the browser session: Nextcloud
  // 28 wants its CSRF token), or made here with the app password.
  let token = process.env['TL_HOSTED_INVITE'] ?? '';
  if (!token) {
    const host = await browser.newContext();
    const h = { Authorization: `Basic ${Buffer.from(`${USER}:${APPPW}`).toString('base64')}`, 'OCS-APIRequest': 'true', 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', Host: new URL(NC).host };
    expect((await host.request.put(`${INTERNAL}/index.php/apps/triangulair/api/v1/hosting/admin`, { headers: h, data: { enabled: true } })).status()).toBe(200);
    const inv = (await (await host.request.post(`${INTERNAL}/index.php/apps/triangulair/api/v1/hosting/invites`, { headers: h, data: { label: 'Sam (le neveu)', days: 7 } })).json()) as { invite: { url: string } };
    token = inv.invite.url.split('#')[1]!;
  }
  const inv = { invite: { url: `${NC_WEB}/join#${token}` } };

  // The guest's first device: the web app of the Nextcloud that hosts them.
  const first = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  const a = await first.newPage();
  watch(a, problems);
  await a.goto(inv.invite.url);
  await a.getByTestId('profile-name').fill('Sam', { timeout: 120_000 });
  await a.getByTestId('join-accept').click();
  await a.getByTestId('guest-kit-save').click({ timeout: 120_000 });
  await a.getByTestId('kit-reveal').click();
  const labels = await a.getByTestId('kit-words').locator('[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
  const words = labels.filter((l) => /\d+\s*:/.test(l)).map((l) => l.replace(/^.*?\d+\s*:\s*/, ''));
  expect(words).toHaveLength(12);
  await a.getByTestId('kit-next').click();
  const asked = a.locator('[data-testid^="kit-word-"]');
  for (let n = 0; n < 3; n++) await asked.nth(n).fill(words[Number((await asked.nth(n).getAttribute('aria-label'))!.replace(/\D/g, '')) - 1]!);
  await a.getByTestId('kit-confirm').click();
  await expect(a.getByTestId('kit-done')).toBeVisible();
  await a.goto(`${NC_WEB}/storage`);
  await expect(a.getByTestId('hosted-storage-host')).toBeVisible({ timeout: 120_000 });

  // A new device on the other origin shows its code; the first device takes it pasted and answers.
  const second = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  const b = await second.newPage();
  watch(b, problems);
  await b.goto(`${APP}/welcome/device`);
  await expect(b.getByTestId('device-qr-code')).toBeVisible({ timeout: 120_000 });
  const offer = await b.getByTestId('device-qr-code').getAttribute('data-qr-value');
  await a.goto(`${NC_WEB}/devices/add`);
  await a.getByTestId('add-qr-input').fill(offer!, { timeout: 120_000 });
  await a.getByTestId('add-qr-open').click();
  await expect(a.getByTestId('add-fingerprint')).toHaveText((await b.getByTestId('device-digits').textContent())!);
  await a.getByTestId('master-go').click();
  await expect(a.getByTestId('add-qr-reply')).toBeVisible({ timeout: 120_000 });
  const reply = (await a.getByTestId('add-qr-reply').getAttribute('data-qr-value'))!;
  // « Ou collez le code de votre autre appareil », « Continuer ».
  await b.getByTestId('device-qr-answer').fill(reply);
  await b.getByTestId('device-qr-open').click();
  await expect(b.getByTestId('open-add')).toBeVisible({ timeout: 120_000 });
  await expect(b.getByTestId('device-qr-error')).toHaveCount(0);
  await expect(a.getByTestId('add-done')).toBeVisible({ timeout: 120_000 });
  // The new device publishes on the hosted storage (cross-origin writes with the token).
  await b.goto(`${APP}/storage`);
  await expect(b.getByTestId('hosted-storage-host')).toBeVisible({ timeout: 120_000 });

  // The 12 words on a third browser, at the other origin, with the read address of the kit.
  const read = Buffer.from(reply.slice('TLDB1:'.length), 'base64url').subarray(16 + 32).toString();
  expect(read).toMatch(/\/index\.php\/apps\/triangulair\/hosted\/[a-z0-9]{20}\/pub\/$/);
  const third = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  const c = await third.newPage();
  watch(c, problems);
  await c.goto(`${APP}/welcome/device?way=phrase`);
  await c.getByTestId('device-phrase-words').fill(words.join(' '), { timeout: 120_000 });
  await c.getByTestId('device-phrase-address').fill(read);
  await c.getByTestId('device-phrase-go').click();
  await expect(c.getByTestId('open-add')).toBeVisible({ timeout: 120_000 });
  await expect(c.getByTestId('device-phrase-error')).toHaveCount(0);
  expect(problems).toEqual([]);
});
