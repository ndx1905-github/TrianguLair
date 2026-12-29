/**
 * Automatic translation (spec "Comment languages", "Privacy: what runs where"), with my Ollama
 * server mocked (route interception; no browser translator here):
 *
 * - a reader whose language is German: Léa's French comment (she has an English version, not a
 *   German one) is translated automatically by my own server, streamed, shown "Translated
 *   automatically · Show original", kept in this device's cache (no second request after a
 *   reload), and I can propose it to her;
 * - turned off in the settings: nothing is sent;
 * - background translation of my comments: with the setting on, my French comment gets an English
 *   version from my server, marked "Translated automatically", and the settings count what is done;
 * - the whole stock (a French reader): without opening anything, a friend's English comment and my
 *   own English comment are translated in the background; the friend's then shows « Traduit
 *   automatiquement de l’anglais · Voir l'original » from my synced data, with no new request;
 * - any other language: a friend's Spanish comment gets both a French and an English version in
 *   the background; a French reader sees French for it (« de l’espagnol ») and for the English one
 *   (« de l’anglais »); an English reader sees English for the Spanish one and the English
 *   original as it is;
 * - a language the device cannot place (a friend's comment in Basque with Spanish words): my
 *   server detects it (strict JSON with its code) and translates it, in the background for a
 *   French reader and on the card for an English one: « Traduit automatiquement du basque »,
 *   « Translated automatically from Basque »;
 * - a comment my server refuses every time does not hold the queue: the others are translated,
 *   it is tried again later (10 min, then 20 min), then given up, « 1 impossible (error) » with
 *   « See » the list, and never sent again.
 *
 * The background queue is on by default: the tests that count requests exactly turn it off.
 */
import type { Page, Route } from '@playwright/test';

import { NOW, demo, expect, manageCard, openMap, openPin, savedOnDevice, test } from './helpers';

const OLLAMA = 'http://127.0.0.1:11434';
const LEAS = { id: demo(10), lat: 48.8612, lon: 2.3811 };
const MINE = { id: demo(1), lat: 48.8713, lon: 2.3633 };
const LEA_FR = 'Le toit est superbe au coucher du soleil, mais il faut venir tôt.';
const FR = 'Super accueil, les pizzas sont très bonnes et le patron est sympa.';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST' };

/** My Ollama server (mocked): answers "<TARGET>: <text>", streamed in two lines; records what it was asked. */
async function mockOllama(page: Page, settings: Record<string, string> = {}): Promise<{ prompts: string[]; systems: string[] }> {
  const asked = { prompts: [] as string[], systems: [] as string[] };
  await page.context().route(`${OLLAMA}/**`, async (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const body = JSON.parse(r.request().postData() ?? '{}') as { prompt: string; system: string; stream: boolean; think: unknown };
    asked.prompts.push(body.prompt);
    asked.systems.push(body.system);
    const target = /to (?:American |British )?([A-Z][a-z]+)/.exec(body.system)?.[1]?.toUpperCase().slice(0, 2) ?? '??';
    const out = `${target}: ${body.prompt}`;
    const lines = [{ response: '<think></think>' + out.slice(0, 5) }, { response: out.slice(5) }, { response: '', done: true }];
    return r.fulfill({ status: 200, contentType: 'application/x-ndjson', headers: cors, body: lines.map((l) => JSON.stringify(l)).join('\n') + '\n' });
  });
  await page.addInitScript((s) => {
    delete (window as unknown as { Translator?: unknown }).Translator;
    if (sessionStorage.getItem('tl-e2e-init')) return;
    sessionStorage.setItem('tl-e2e-init', '1');
    for (const [k, v] of Object.entries(s)) localStorage.setItem(`triangulair:${k}`, v);
  }, { 'translation.ollama': JSON.stringify({ url: OLLAMA, model: 'llama3.2:3b' }), 'translation.background': JSON.stringify({ on: false, targets: [] }), ...settings });
  return asked;
}

test.describe('a German reader', () => {
  test.use({ locale: 'de-DE' });

  test("a friend's comment is translated automatically by my own server, cached on this device, and can be proposed to her", async ({ page }) => {
    const asked = await mockOllama(page);
    await openMap(page);
    await openPin(page, LEAS.id, LEAS.lat, LEAS.lon);
    const card = page.getByTestId('place-card').filter({ visible: true });
    const body = card.getByTestId('card-friend-comment-body-text');
    await expect(body).toHaveText(`GE: ${LEA_FR}`);
    await expect(body).toHaveAttribute('lang', 'de-DE');
    await expect(card.getByTestId('comment-translated-note')).toHaveText('Translated automatically from French');
    expect(asked.prompts).toEqual([LEA_FR]);
    expect(asked.systems[0]).toContain('from French to German');
    await card.getByTestId('comment-show-original').click();
    await expect(body).toHaveText(LEA_FR);
    await card.getByTestId('comment-show-translation').click();
    await expect(body).toHaveText(`GE: ${LEA_FR}`);

    // Proposed to Léa, corrected first: kept in my document (published to her only).
    await card.getByTestId('comment-propose').click();
    await card.getByTestId('comment-propose-input').fill('Das Dach ist bei Sonnenuntergang großartig, aber früh kommen.');
    await card.getByTestId('comment-propose-send').click();
    await expect(card.getByTestId('comment-proposed')).toHaveText('Proposed to the author');

    // After a reload: from the cache, no new request; the proposal is still there.
    await savedOnDevice(page);
    await openMap(page);
    await openPin(page, LEAS.id, LEAS.lat, LEAS.lon);
    const again = page.getByTestId('place-card').filter({ visible: true });
    await expect(again.getByTestId('card-friend-comment-body-text')).toHaveText(`GE: ${LEA_FR}`);
    await expect(again.getByTestId('comment-proposed')).toBeVisible();
    expect(asked.prompts).toEqual([LEA_FR]);
  });

  test('turned off: nothing is sent', async ({ page }) => {
    const asked = await mockOllama(page, { 'translation.autoRead': '0' });
    await openMap(page);
    await openPin(page, LEAS.id, LEAS.lat, LEAS.lon);
    const card = page.getByTestId('place-card').filter({ visible: true });
    await expect(card.getByTestId('card-friend-comment-body-text')).toHaveText(LEA_FR);
    await page.waitForTimeout(1000);
    await expect(card.getByTestId('comment-translated-note')).toHaveCount(0);
    expect(asked.prompts).toEqual([]);
  });
});

test('background translation: my French comment gets an English version from my server, marked automatic', async ({ page }) => {
  const asked = await mockOllama(page, { 'translation.background': JSON.stringify({ on: true, targets: ['en'] }) });
  await openMap(page);
  await openPin(page, MINE.id, MINE.lat, MINE.lon);
  const card = page.getByTestId('place-card').filter({ visible: true });
  await manageCard(card);
  await card.getByTestId('comment').fill(FR);
  await card.getByTestId('comment').blur();
  await expect(card.getByTestId('comment-lang')).toHaveText('Language of my comment: French');
  await expect(card.getByTestId('comment-version-input-en')).toHaveValue(`EN: ${FR}`, { timeout: 20_000 });
  await expect(card.getByTestId('comment-version-auto-en')).toBeVisible();
  expect(asked.prompts).toContain(FR);
  // Editing it makes it mine: the mark goes.
  await card.getByTestId('comment-version-input-en').fill('Warm welcome, very good pizzas.');
  await card.getByTestId('comment-version-save').click();
  await expect(card.getByTestId('comment-version-auto-en')).toHaveCount(0);

  await page.goto('/settings/translation');
  await expect(page.getByTestId('settings-translation-auto')).toHaveAttribute('aria-checked', 'true', { timeout: 30_000 });
  await expect(page.getByTestId('settings-bg-progress')).toHaveText(/^\d+ \/ \d+ comments translated$/);
  // One source, shown as such: my Ollama server (no Nextcloud here), the other methods hidden.
  await expect(page.getByTestId('settings-translation-source-line')).toContainText('Translation: my Ollama server (llama3.2:3b)');
  await expect(page.getByTestId('settings-ollama-url')).toHaveCount(0);
});

test.describe('a French reader', () => {
  test.use({ locale: 'fr-FR' });

  test('the whole stock is translated in the background; a friend\'s comment then shows « Traduit automatiquement · Voir l\'original »', async ({ page }) => {
    test.setTimeout(180_000);
    const EN_MINE = 'Oysters on Sunday morning.';
    const asked = await mockOllama(page, { 'translation.background': JSON.stringify({ on: true, targets: [] }) });
    await openMap(page);
    // Nothing opened: the queue finds both (mine and my friend's, English → French).
    await expect.poll(() => asked.prompts.includes(EN_FRIEND) && asked.prompts.includes(EN_MINE), { timeout: 90_000 }).toBe(true);
    expect(asked.systems[asked.prompts.indexOf(EN_FRIEND)]).toContain('from English to French');
    // Léa's French comment is in my language: never sent.
    expect(asked.prompts).not.toContain(LEA_FR);
    const before = asked.prompts.length;
    await openPin(page, FLORE.id, FLORE.lat, FLORE.lon);
    const card = page.getByTestId('place-card').filter({ visible: true });
    const body = card.getByTestId('card-friend-comment-body-text');
    await expect(body).toHaveText(`FR: ${EN_FRIEND}`);
    await expect(card.getByTestId('comment-translated-note')).toHaveText('Traduit automatiquement de l’anglais');
    await card.getByTestId('comment-show-original').click();
    await expect(body).toHaveText(EN_FRIEND);
    // From my synced data: no new request for it.
    expect(asked.prompts.slice(before)).not.toContain(EN_FRIEND);

    await page.goto('/settings/translation');
    await expect(page.getByTestId('settings-bg-progress')).toHaveText(/^\d+ \/ \d+ commentaires traduits$/, { timeout: 30_000 });
  });
});

test('a comment that keeps failing is given up (« impossible »), and the queue goes on with the others', async ({ page }) => {
  test.setTimeout(240_000);
  const BAD = 'Une adresse que mon serveur refuse de traduire, à chaque fois.';
  const asked = await mockOllama(page, { 'translation.background': JSON.stringify({ on: true, targets: [] }) });
  // My server refuses this text only (HTTP 422): the others are translated.
  await page.context().route(`${OLLAMA}/**`, async (r: Route) => {
    if (r.request().method() !== 'OPTIONS' && (JSON.parse(r.request().postData() ?? '{}') as { prompt?: string }).prompt === BAD) {
      asked.prompts.push(BAD);
      return r.fulfill({ status: 422, headers: cors, contentType: 'application/json', body: '{"error":"refused"}' });
    }
    return r.fallback();
  });
  await openMap(page);
  await openPin(page, MINE.id, MINE.lat, MINE.lon);
  const card = page.getByTestId('place-card').filter({ visible: true });
  await manageCard(card);
  await card.getByTestId('comment').fill(BAD);
  await card.getByTestId('comment').blur();
  const tries = () => asked.prompts.filter((p) => p === BAD).length;
  await expect.poll(tries, { timeout: 90_000 }).toBeGreaterThanOrEqual(1);
  // Tried again later only (10 min, then 20 min): the clock moves on.
  const start = NOW.getTime();
  await page.clock.setSystemTime(start + 11 * 60_000);
  await expect.poll(tries, { timeout: 90_000 }).toBeGreaterThanOrEqual(2);
  await page.clock.setSystemTime(start + 40 * 60_000);
  await expect.poll(tries, { timeout: 90_000 }).toBeGreaterThanOrEqual(3);
  // Other comments were translated meanwhile.
  expect(asked.prompts.filter((p) => p !== BAD).length).toBeGreaterThan(1);
  await page.waitForTimeout(1000);
  await savedOnDevice(page);
  await page.goto('/settings/translation');
  await expect(page.getByTestId('settings-bg-progress')).toHaveText(/^\d+ \/ \d+ comments translated, 1 impossible \(error\)$/, { timeout: 30_000 });
  await page.getByTestId('settings-bg-skipped-toggle').click();
  await expect(page.getByTestId('settings-bg-skipped-item')).toHaveText(`“${BAD}” (into English): error`);
  const n = tries();
  await page.waitForTimeout(3000);
  expect(tries()).toBe(n);
});

const RODIN = { id: demo(11), lat: 48.8553, lon: 2.3158 };
const FLORE = { id: demo(14), lat: 48.8541, lon: 2.3326 };
const ES_FRIEND = 'Los jardines son preciosos y muy tranquilos, pero el museo está lleno los domingos.';
const EN_FRIEND = 'Pricey, but the terrace is perfect for people-watching in the morning.';

test.describe('a comment in another language', () => {
  test.describe('a French reader', () => {
    test.use({ locale: 'fr-FR' });

    test('a Spanish comment gets both versions; French shown for it and for an English one, with the language it comes from', async ({ page }) => {
      test.setTimeout(180_000);
      const asked = await mockOllama(page, { 'translation.background': JSON.stringify({ on: true, targets: [] }) });
      await openMap(page);
      // The background queue: the Spanish original into French and into English (two translations).
      const systemsFor = (text: string) => asked.prompts.flatMap((p, i) => (p === text ? [asked.systems[i]!] : []));
      await expect.poll(() => systemsFor(ES_FRIEND).length, { timeout: 90_000 }).toBeGreaterThanOrEqual(2);
      expect(systemsFor(ES_FRIEND).some((s) => s.includes('from Spanish to French'))).toBe(true);
      expect(systemsFor(ES_FRIEND).some((s) => s.includes('from Spanish to English'))).toBe(true);

      await openPin(page, RODIN.id, RODIN.lat, RODIN.lon);
      let card = page.getByTestId('place-card').filter({ visible: true });
      const body = card.getByTestId('card-friend-comment-body-text');
      await expect(body).toHaveText(`FR: ${ES_FRIEND}`);
      await expect(card.getByTestId('comment-translated-note')).toHaveText('Traduit automatiquement de l’espagnol');
      // The original, one tap away.
      await card.getByTestId('comment-show-original').click();
      await expect(body).toHaveText(ES_FRIEND);

      await page.getByTestId('card-close').filter({ visible: true }).click();
      await openPin(page, FLORE.id, FLORE.lat, FLORE.lon);
      card = page.getByTestId('place-card').filter({ visible: true });
      await expect(card.getByTestId('card-friend-comment-body-text')).toHaveText(`FR: ${EN_FRIEND}`);
      await expect(card.getByTestId('comment-translated-note')).toHaveText('Traduit automatiquement de l’anglais');
    });
  });

  test.describe('an English reader', () => {
    test.use({ locale: 'en-US' });

    test('English for the Spanish comment, the English one as it is', async ({ page }) => {
      const asked = await mockOllama(page);
      await openMap(page);
      await openPin(page, RODIN.id, RODIN.lat, RODIN.lon);
      let card = page.getByTestId('place-card').filter({ visible: true });
      await expect(card.getByTestId('card-friend-comment-body-text')).toHaveText(`EN: ${ES_FRIEND}`);
      await expect(card.getByTestId('comment-translated-note')).toHaveText('Translated automatically from Spanish');
      // My reader language here is the device's (en-US).
      expect(asked.systems.at(-1)).toMatch(/from Spanish to (American )?English/);

      await page.getByTestId('card-close').filter({ visible: true }).click();
      await openPin(page, FLORE.id, FLORE.lat, FLORE.lon);
      card = page.getByTestId('place-card').filter({ visible: true });
      await expect(card.getByTestId('card-friend-comment-body-text')).toHaveText(EN_FRIEND);
      await expect(card.getByTestId('comment-translated-note')).toHaveCount(0);
      expect(asked.prompts).not.toContain(EN_FRIEND);
    });
  });
});

const GRAND_AMOUR = { id: demo(13), lat: 48.8746, lon: 2.3597 };
const EU_FRIEND = 'Ostatu sinplea : pizza, plato combinado, entsaladak…';

/** My Ollama server asked to detect a language (strict JSON): Basque, translated as "<TARGET>: <text>". */
async function detectsBasque(page: Page, asked: { prompts: string[]; systems: string[] }): Promise<void> {
  await page.context().route(`${OLLAMA}/**`, async (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    const body = JSON.parse(r.request().postData() ?? '{}') as { prompt: string; system: string; format?: string };
    if (body.format !== 'json') return r.fallback();
    asked.prompts.push(body.prompt);
    asked.systems.push(body.system);
    const target = /translate the text to (?:American |British )?([A-Z][a-z]+)/.exec(body.system)?.[1]?.toUpperCase().slice(0, 2) ?? '??';
    const out = JSON.stringify({ lang: 'eu', text: `${target}: ${body.prompt}` });
    return r.fulfill({ status: 200, contentType: 'application/x-ndjson', headers: cors, body: [{ response: out }, { response: '', done: true }].map((l) => JSON.stringify(l)).join('\n') + '\n' });
  });
}

test.describe('a language the device cannot place (Basque with Spanish words)', () => {
  test.describe('a French reader', () => {
    test.use({ locale: 'fr-FR' });

    test('the background queue asks my server to detect it; the card shows « Traduit automatiquement du basque »', async ({ page }) => {
      test.setTimeout(180_000);
      const asked = await mockOllama(page, { 'translation.background': JSON.stringify({ on: true, targets: [] }) });
      await detectsBasque(page, asked);
      await openMap(page);
      const systemsFor = (text: string) => asked.prompts.flatMap((p, i) => (p === text ? [asked.systems[i]!] : []));
      await expect.poll(() => systemsFor(EU_FRIEND).length, { timeout: 90_000 }).toBeGreaterThanOrEqual(1);
      expect(systemsFor(EU_FRIEND)[0]).toContain('Find the language');
      await openPin(page, GRAND_AMOUR.id, GRAND_AMOUR.lat, GRAND_AMOUR.lon);
      const card = page.getByTestId('place-card').filter({ visible: true });
      const body = card.getByTestId('card-friend-comment-body-text');
      await expect(body).toHaveText(`FR: ${EU_FRIEND}`, { timeout: 30_000 });
      await expect(card.getByTestId('comment-translated-note')).toHaveText('Traduit automatiquement du basque');
      await card.getByTestId('comment-show-original').click();
      await expect(body).toHaveText(EU_FRIEND);
      // The English version reuses the language found: sent once more at most, never detected twice for French.
      expect(systemsFor(EU_FRIEND).filter((s) => s.includes('to French')).length).toBe(1);
    });
  });

  test.describe('an English reader', () => {
    test.use({ locale: 'en-US' });

    test('translated on the card by my server, which names the language', async ({ page }) => {
      const asked = await mockOllama(page);
      await detectsBasque(page, asked);
      await openMap(page);
      await openPin(page, GRAND_AMOUR.id, GRAND_AMOUR.lat, GRAND_AMOUR.lon);
      const card = page.getByTestId('place-card').filter({ visible: true });
      await expect(card.getByTestId('card-friend-comment-body-text')).toHaveText(`EN: ${EU_FRIEND}`);
      await expect(card.getByTestId('comment-translated-note')).toHaveText('Translated automatically from Basque');
      expect(asked.systems.at(-1)).toContain('Find the language');
    });
  });
});
