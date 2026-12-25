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
 *   automatiquement · Voir l'original » from my synced data, with no new request.
 *
 * The background queue is on by default: the tests that count requests exactly turn it off.
 */
import type { Page, Route } from '@playwright/test';

import { demo, expect, manageCard, openMap, openPin, savedOnDevice, test } from './helpers';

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
    const target = /to ([A-Z][a-z]+)/.exec(body.system)?.[1]?.toUpperCase().slice(0, 2) ?? '??';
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
    await expect(card.getByTestId('comment-translated-note')).toHaveText('Translated automatically');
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
    const FLORE = { id: demo(14), lat: 48.8541, lon: 2.3326 };
    const EN_FRIEND = 'Pricey, but the terrace is perfect for people-watching in the morning.';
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
    await expect(card.getByTestId('comment-translated-note')).toHaveText('Traduit automatiquement');
    await card.getByTestId('comment-show-original').click();
    await expect(body).toHaveText(EN_FRIEND);
    // From my synced data: no new request for it.
    expect(asked.prompts.slice(before)).not.toContain(EN_FRIEND);

    await page.goto('/settings/translation');
    await expect(page.getByTestId('settings-bg-progress')).toHaveText(/^\d+ \/ \d+ commentaires traduits$/, { timeout: 30_000 });
  });
});
