/**
 * « Traduction : l'Assistant Nextcloud — ne fonctionne pas — Mon Nextcloud est injoignable » on the
 * web app of ANOTHER origin than the user's Nextcloud (0.9.0-beta.65 report; the same account
 * worked in the web app served by that Nextcloud). The page calls "my server"
 * (`…/api/v1/translate/mine`, translation/myServer.ts) the way the app does: the storage's login
 * name and app password (Basic), no cookies, `cache: 'no-store'`. Safari lists `Cache-Control` and
 * `Pragma` in the preflight of such a request (and a client may send `OCS-APIRequest`): they are
 * sent explicitly here so that Chromium asks for them too. A wrong app password is Nextcloud's own
 * 401, before the route runs: readable from this origin (its status, not a network error).
 *
 * Environment (nextcloud/tests/cross-origin.sh): TL_NC_PUBLIC, TL_NC_INTERNAL, TL_APP_ORIGIN,
 * TL_NC_USER, TL_NC_APPPW; smoke.sh runs its Ollama stub meanwhile ("Bonjour le monde").
 */
import { expect, test } from '@playwright/test';

const NC = process.env['TL_NC_PUBLIC']!;
const INTERNAL = process.env['TL_NC_INTERNAL']!;
const APP = process.env['TL_APP_ORIGIN']!;
const USER = process.env['TL_NC_USER'] ?? 'admin';
const APPPW = process.env['TL_NC_APPPW']!;
const ROUTE = '/index.php/apps/triangulair/api/v1/translate/mine';

test("my Nextcloud's translation from the web app on another origin: app password, no cookies", async ({ browser }) => {
  test.skip(!NC || !APP || !APPPW, 'nextcloud/tests/cross-origin.sh sets the servers up');
  const ctx = await browser.newContext({ locale: 'fr-FR' });

  // The preflight, answered before any login: any origin, the headers the apps send, GET and POST.
  const pre = await ctx.request.fetch(`${INTERNAL}${ROUTE}`, {
    method: 'OPTIONS',
    headers: { Host: new URL(NC).host, Origin: APP, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,cache-control,content-type,ocs-apirequest,pragma,x-requested-with' },
  });
  expect([200, 204]).toContain(pre.status());
  const h = pre.headers();
  expect(h['access-control-allow-origin']).toBe('*');
  for (const name of ['authorization', 'content-type', 'ocs-apirequest', 'x-requested-with', 'cache-control', 'pragma']) expect(h['access-control-allow-headers']?.toLowerCase()).toContain(name);
  for (const m of ['GET', 'POST', 'OPTIONS']) expect(h['access-control-allow-methods']).toContain(m);
  expect(h['access-control-allow-credentials']).toBeUndefined();

  // From a page of the other origin.
  const page = await ctx.newPage();
  await page.goto(`${APP}/`);
  const out = await page.evaluate(
    async ({ url, auth, wrong }) => {
      const base = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'Cache-Control': 'no-cache', Pragma: 'no-cache', 'OCS-APIRequest': 'true' };
      const call = async (init: RequestInit) => {
        try {
          const r = await fetch(url, { credentials: 'omit', cache: 'no-store', ...init });
          return { status: r.status, body: (await r.json().catch(() => null)) as Record<string, unknown> | null };
        } catch (e) {
          return { status: 0, body: { error: String(e) } };
        }
      };
      return {
        state: await call({ headers: { ...base, Authorization: auth } }),
        tr: await call({ method: 'POST', headers: { ...base, Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hello world', source: 'en', target: 'fr' }) }),
        bad: await call({ headers: { ...base, Authorization: wrong } }),
      };
    },
    { url: `${NC}${ROUTE}`, auth: `Basic ${Buffer.from(`${USER}:${APPPW}`).toString('base64')}`, wrong: `Basic ${Buffer.from(`${USER}:not-the-app-password`).toString('base64')}` },
  );
  expect(out.state.status, JSON.stringify(out.state.body)).toBe(200);
  expect(out.state.body).toMatchObject({ allowed: true, ready: true });
  expect(out.tr.status, JSON.stringify(out.tr.body)).toBe(200);
  expect(out.tr.body?.['text']).toBe('Bonjour le monde');
  // Nextcloud's own refusal (not logged in) reaches the page as a 401, not as « injoignable ».
  expect(out.bad.status).toBe(401);
  await ctx.close();
});
