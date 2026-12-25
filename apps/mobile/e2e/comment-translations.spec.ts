/**
 * Comment languages and versions in other languages (spec "Comment with its own visibility",
 * "Privacy: what runs where"):
 *
 * - manage mode: the language of my comment is detected on the device when I save it, I can
 *   correct it, and I add a version in English (written, or suggested by the browser's on-device
 *   Translator, mocked here: `self.Translator`), saved only when I say so;
 * - a friend's comment (the example friend Léa wrote one in French, with her English version):
 *   English UI → her English version, "Show original"; French UI → her original;
 * - the public page: the author's English version for an English reader; a comment without one
 *   gets "Translate" when the browser can translate on the device (mocked), and the result says
 *   "Translated on this device". No translation request ever leaves the page.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Request } from '@playwright/test';

import { autostart, demo, expect, manageCard, openMap, openPin, preparePage, test } from './helpers';

const MINE = { id: demo(1), lat: 48.8713, lon: 2.3633 };
const LEAS = { id: demo(10), lat: 48.8612, lon: 2.3811 };
const FR = 'Super accueil, les pizzas sont très bonnes et le patron est sympa.';
const EN = 'Warm welcome, the pizzas are very good and the owner is friendly.';

/** A fake on-device Translator (Chrome's API shape): "downloadable" pairs, a model download, "EN: …". */
async function mockTranslator(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __tl_translated: string[]; Translator: unknown };
    w.__tl_translated = [];
    w.Translator = {
      availability: async () => 'downloadable',
      create: async (o: { monitor?: (m: { addEventListener: (t: string, cb: (e: { loaded: number }) => void) => void }) => void }) => {
        o.monitor?.({ addEventListener: (_t, cb) => [0, 0.5, 1].forEach((loaded) => cb({ loaded })) });
        return {
          translate: async (s: string) => {
            w.__tl_translated.push(s);
            return `EN: ${s}`;
          },
          destroy() {},
        };
      },
    };
  });
}

/** Requests that are neither the app itself nor the test's own fixtures (a translation service would show up here). */
function outside(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    const fixtures = ['tiles.openfreemap.org', 'cloud.example.org', 'upload.wikimedia.org'].includes(u.hostname);
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost' && !fixtures && u.protocol !== 'data:' && u.protocol !== 'blob:') seen.push(r);
  });
  return seen;
}

test('manage mode: my comment’s language is detected, can be corrected, and gets an English version', async ({ page }) => {
  await mockTranslator(page);
  const seen = outside(page);
  await openMap(page);
  await openPin(page, MINE.id, MINE.lat, MINE.lon);
  const card = page.getByTestId('place-card').filter({ visible: true });
  await manageCard(card);

  // Writing the comment, then leaving the field: saved, and its language found on the device.
  await card.getByTestId('comment').fill(FR);
  await card.getByTestId('comment').blur();
  await expect(card.getByTestId('comment-lang')).toHaveText('Language of my comment: French');
  // Corrected by hand, then back.
  await card.getByTestId('comment-lang-change').click();
  await card.getByTestId('comment-lang-picker-it').click();
  await expect(card.getByTestId('comment-lang')).toHaveText('Language of my comment: Italian');
  await card.getByTestId('comment-lang-change').click();
  await card.getByTestId('comment-lang-picker-fr').click();
  await expect(card.getByTestId('comment-lang')).toHaveText('Language of my comment: French');

  // A version in English (the default for a French comment): suggested on the device, reviewed, saved.
  await card.getByTestId('comment-add-version').click();
  await expect(card.getByTestId('version-lang-picker-en')).toHaveAttribute('aria-checked', 'true');
  const input = card.getByTestId('comment-version-input-en');
  await expect(input).toHaveValue('');
  await expect(card.getByTestId('comment-version-suggest')).toBeVisible();
  await card.getByTestId('comment-version-suggest').click();
  await expect(input).toHaveValue(`EN: ${FR}`);
  expect(await page.evaluate(() => (window as unknown as { __tl_translated: string[] }).__tl_translated)).toEqual([FR]);
  // Nothing is saved until I say so: I fix the suggestion and save it.
  await input.fill(EN);
  await card.getByTestId('comment-version-save').click();
  await expect(card.getByTestId('comment-version-en')).toBeVisible();
  await expect(card.getByTestId('comment-version-remove')).toBeVisible();
  await expect(card.getByTestId('comment-version-save')).toHaveCount(0);

  // Kept after a reload (my document), and my comment is marked as French for browsers.
  await page.waitForTimeout(1200);
  await openMap(page);
  await openPin(page, MINE.id, MINE.lat, MINE.lon);
  const again = page.getByTestId('place-card').filter({ visible: true });
  await expect(again.getByTestId('card-my-comment').locator('[lang="fr"]')).toHaveText(FR);
  await manageCard(again);
  await expect(again.getByTestId('comment-version-input-en')).toHaveValue(EN);
  // Removing it.
  await again.getByTestId('comment-version-remove').click();
  await expect(again.getByTestId('comment-version-en')).toHaveCount(0);
  expect(seen.map((r) => r.url())).toEqual([]);
});

test('without an on-device translator or my Ollama server, there is no "Suggest a translation"', async ({ page }) => {
  await openMap(page);
  await openPin(page, MINE.id, MINE.lat, MINE.lon);
  const card = page.getByTestId('place-card').filter({ visible: true });
  await manageCard(card);
  await card.getByTestId('comment').fill(FR);
  await card.getByTestId('comment').blur();
  await card.getByTestId('comment-add-version').click();
  await expect(card.getByTestId('comment-version-input-en')).toBeVisible();
  await expect(card.getByTestId('comment-version-suggest')).toHaveCount(0);
  await card.getByTestId('comment-version-cancel').click();
  await expect(card.getByTestId('comment-version-en')).toHaveCount(0);
});

test("a friend's comment: her English version for an English UI, the original in French", async ({ page }) => {
  await openMap(page);
  await openPin(page, LEAS.id, LEAS.lat, LEAS.lon);
  const card = page.getByTestId('place-card').filter({ visible: true });
  const body = card.getByTestId('card-friend-comment-body-text');
  await expect(body).toHaveText('The rooftop is superb at sunset, but come early.');
  await expect(body).toHaveAttribute('lang', 'en');
  await expect(card.getByTestId('comment-translated-note')).toHaveText('Version by the author in English');
  await card.getByTestId('comment-show-original').click();
  await expect(body).toHaveText('Le toit est superbe au coucher du soleil, mais il faut venir tôt.');
  await expect(body).toHaveAttribute('lang', 'fr');

  await openMap(page, '/?lang=fr');
  await openPin(page, LEAS.id, LEAS.lat, LEAS.lon);
  const fr = page.getByTestId('place-card').filter({ visible: true });
  await expect(fr.getByTestId('card-friend-comment-body-text')).toHaveText('Le toit est superbe au coucher du soleil, mais il faut venir tôt.');
  await expect(fr.getByTestId('comment-translated-note')).toHaveCount(0);
});

const FILE = 'https://cloud.example.org/public.php/dav/files/AbCdEf123/public/lists.geojson';
const pageUrl = `/v#${Buffer.from(FILE, 'utf8').toString('base64url')}`;

/** The public file of the viewer's tests, with a French comment and its English version, and a French one without. */
function publicFile(): string {
  const doc = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'public-lists.geojson'), 'utf8')) as {
    features: { id: string; properties: Record<string, unknown>; triangulair?: unknown }[];
  };
  for (const f of doc.features) {
    if (f.id === 'L1brunch00000000/osm:node/1002') {
      Object.assign(f.properties, { comment: 'Le meilleur pain du quartier, très bon accueil.', comment_visibility: 'public', description: 'Le meilleur pain du quartier, très bon accueil.' });
      f.triangulair = { comment_lang: 'fr', comment_tr: { en: 'The best bread in the area, a very warm welcome.' } };
    }
    if (f.id === 'L2books000000000/osm:node/2001') {
      Object.assign(f.properties, { comment: 'Des livres anglais d’occasion à l’étage, très bon choix.', description: 'Des livres anglais d’occasion à l’étage, très bon choix.' });
      f.triangulair = { comment_lang: 'fr' };
    }
  }
  return JSON.stringify(doc);
}

async function openViewer(page: Page): Promise<void> {
  await page.context().route('https://cloud.example.org/**', (r) =>
    r.fulfill({ status: 200, contentType: 'application/geo+json', headers: { 'access-control-allow-origin': '*' }, body: publicFile() }),
  );
  await page.goto(pageUrl);
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Brunch', { timeout: 30_000 });
}

test('public page: the author’s English version for an English reader; "Translate" on the device otherwise', async ({ page }) => {
  await mockTranslator(page);
  const seen = outside(page);
  await openViewer(page);
  await page.locator('[data-pin-id="osm:node/1002"]').click();
  const text = page.getByTestId('viewer-card-comment-text');
  await expect(text).toHaveText('The best bread in the area, a very warm welcome.');
  await expect(text).toHaveAttribute('lang', 'en');
  await expect(page.getByTestId('comment-translated-note')).toHaveText('Version by the author in English');
  await page.getByTestId('comment-show-original').click();
  await expect(text).toHaveText('Le meilleur pain du quartier, très bon accueil.');
  await expect(text).toHaveAttribute('lang', 'fr');
  await page.getByTestId('viewer-card-close').click();

  // No English version: "Translate", on this device (the browser downloads its model once).
  await page.getByTestId('viewer-list-L2books000000000').click();
  await page.locator('[data-pin-id="osm:node/2001"]').click();
  await expect(text).toHaveText('Des livres anglais d’occasion à l’étage, très bon choix.');
  await expect(page.getByTestId('viewer-card')).toContainText('Your browser downloads its translation model the first time.');
  await page.getByTestId('comment-translate').click();
  await expect(text).toHaveText('EN: Des livres anglais d’occasion à l’étage, très bon choix.');
  await expect(page.getByTestId('comment-translated-note')).toHaveText('Translated on this device');
  await page.getByTestId('comment-show-original').click();
  await expect(text).toHaveText('Des livres anglais d’occasion à l’étage, très bon choix.');
  await page.getByTestId('comment-show-translation').click();
  await expect(text).toHaveText('EN: Des livres anglais d’occasion à l’étage, très bon choix.');
  expect(seen.map((r) => r.url())).toEqual([]);
});

test('public page without an on-device translator: no "Translate", the comment keeps its language for the browser', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'de-DE' });
  const page = await ctx.newPage();
  await preparePage(page);
  // Chrome's own Translator API, if this browser has one, is hidden: the action must not show.
  await page.addInitScript(() => {
    delete (window as unknown as { Translator?: unknown }).Translator;
  });
  await openViewer(page);
  await page.getByTestId('viewer-list-L2books000000000').click();
  await page.locator('[data-pin-id="osm:node/2001"]').click();
  const text = page.getByTestId('viewer-card-comment-text');
  await expect(text).toHaveText('Des livres anglais d’occasion à l’étage, très bon choix.');
  await expect(text).toHaveAttribute('lang', 'fr');
  await expect(page.getByTestId('comment-translate')).toHaveCount(0);
  await ctx.close();
});

test('settings: my Ollama server is kept on this device, and tested', async ({ page }) => {
  const asked: string[] = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST' };
  await page.context().route('http://ollama.test:11434/**', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const path = new URL(r.request().url()).pathname;
    asked.push(`${r.request().method()} ${path}`);
    const body = path === '/api/show' ? { capabilities: ['completion', 'thinking'] } : { models: [{ name: 'llama3.2:3b' }] };
    return r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
  });
  // No built-in translator here: no source yet, so the methods are offered.
  await page.addInitScript(() => {
    delete (window as unknown as { Translator?: unknown }).Translator;
  });
  await page.goto(autostart('/settings/translation'));
  const s = page.getByTestId('settings-translation');
  await expect(page.getByTestId('settings-translation-source-line')).toHaveText('No translation is set up yet.', { timeout: 30_000 });
  await expect(s).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('settings-ollama-origins')).toContainText('OLLAMA_ORIGINS=http://127.0.0.1:');
  await page.getByTestId('settings-ollama-url').fill('ollama.test:11434');
  await page.getByTestId('settings-ollama-model').fill('llama3.2:3b');
  await page.getByTestId('settings-ollama-test').click();
  await expect(page.getByTestId('settings-ollama-status')).toHaveText('The server answers and has llama3.2:3b.');
  // A "thinking" model: the app says it may be slow (thinking is turned off for translations).
  await expect(page.getByTestId('settings-ollama-thinking')).toBeVisible();
  await page.getByTestId('settings-ollama-save').click();
  // Saved: it is the one source now, shown as such (its fields fold away).
  await expect(page.getByTestId('settings-translation-source-line')).toHaveText('Translation: my Ollama server (llama3.2:3b) — set');
  await expect(page.getByTestId('settings-ollama-url')).toHaveCount(0);
  expect(asked).toEqual(['GET /api/tags', 'POST /api/show']);
  const stored = await page.evaluate(() => localStorage.getItem('triangulair:translation.ollama'));
  expect(JSON.parse(stored!)).toEqual({ url: 'http://ollama.test:11434', model: 'llama3.2:3b' });

  // With it, "Suggest a translation" asks that server (and only it), and the answer is a draft.
  await page.context().route('http://ollama.test:11434/api/generate', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    asked.push(`${r.request().method()} /api/generate`);
    const body = JSON.parse(r.request().postData() ?? '{}') as { prompt: string; stream: boolean; think: unknown; keep_alive: string };
    expect(body).toMatchObject({ stream: true, think: false, keep_alive: '10m' });
    // Streamed, one JSON object per line.
    const half = Math.floor(EN.length / 2);
    const ndjson = [{ response: EN.slice(0, half) }, { response: EN.slice(half) }, { response: '', done: true }].map((o) => JSON.stringify(o)).join('\n') + '\n';
    return r.fulfill({ status: 200, contentType: 'application/x-ndjson', headers: cors, body: ndjson });
  });
  await page.addInitScript(() => {
    delete (window as unknown as { Translator?: unknown }).Translator;
  });
  await openMap(page);
  await openPin(page, MINE.id, MINE.lat, MINE.lon);
  const card = page.getByTestId('place-card').filter({ visible: true });
  await manageCard(card);
  await card.getByTestId('comment').fill(FR);
  await card.getByTestId('comment').blur();
  await card.getByTestId('comment-add-version').click();
  await card.getByTestId('comment-version-suggest').click();
  await expect(card.getByTestId('comment-version-input-en')).toHaveValue(EN);
  expect(asked).toEqual(['GET /api/tags', 'POST /api/show', 'POST /api/generate']);
  await expect(card.getByTestId('comment-version-save')).toBeVisible();
});
