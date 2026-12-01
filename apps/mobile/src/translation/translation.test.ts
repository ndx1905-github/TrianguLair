/**
 * Comment languages and translation: the local detector, the browser APIs (mocked: feature
 * detection only), my Ollama server's client (mocked fetch), and the language helpers.
 */
import { describe, expect, it, vi } from 'vitest';

import { detectLanguage, detectLanguageLocally } from './detect';
import { defaultVersionLang, readerLanguage, sameLanguage } from './languages';
import { apiLang, onDeviceAvailability, translateOnDevice, translatorApi } from './onDevice';
import { OllamaError, cleanAnswer, normalizeOllamaUrl, ollamaTest, ollamaTranslate, translationPrompt } from './ollama';

describe('local language detector', () => {
  it.each([
    ['Super accueil, les pizzas sont très bonnes et le patron est sympa.', 'fr'],
    ["C'est un petit endroit, vraiment pas cher, on y retourne.", 'fr'],
    ['Great place with friendly staff, the food is really good.', 'en'],
    ['Sehr gutes Essen und die Bedienung ist freundlich, aber nicht billig.', 'de'],
    ['La comida está muy rica y el sitio es bonito, pero hay que esperar.', 'es'],
    ['Il cibo è molto buono, anche il servizio, prezzi onesti.', 'it'],
    ['A comida é muito boa e o atendimento também, preço justo.', 'pt'],
    ['Het eten is erg lekker en de bediening is heel vriendelijk.', 'nl'],
  ])('%s → %s', (text, lang) => {
    expect(detectLanguageLocally(text)).toBe(lang);
  });

  it('answers nothing when unsure (short or mixed text)', () => {
    for (const t of ['Super pizza !', 'Pizza', '', '12 €', 'OK']) expect(detectLanguageLocally(t)).toBeNull();
  });

  it("uses the browser's detector when its model is there, never starting a download", async () => {
    const create = vi.fn(async () => ({ detect: async () => [{ detectedLanguage: 'ca', confidence: 0.9 }], destroy: vi.fn() }));
    expect(await detectLanguage('Bon dia, molt bo', { LanguageDetector: { availability: async () => 'available', create } })).toBe('ca');
    const create2 = vi.fn();
    expect(await detectLanguage('Les pizzas sont très bonnes et le patron est sympa.', { LanguageDetector: { availability: async () => 'downloadable', create: create2 } })).toBe('fr');
    expect(create2).not.toHaveBeenCalled();
    // Low confidence, or an API that throws: the heuristic answers.
    const low = { LanguageDetector: { availability: async () => 'available', create: async () => ({ detect: async () => [{ detectedLanguage: 'de', confidence: 0.2 }] }) } };
    expect(await detectLanguage('The food is really good and the staff is friendly.', low)).toBe('en');
    const broken = { LanguageDetector: { availability: async () => { throw new Error('x'); }, create } };
    expect(await detectLanguage('The food is really good and the staff is friendly.', broken)).toBe('en');
    expect(await detectLanguage('The food is really good and the staff is friendly.', {})).toBe('en');
  });
});

describe('on-device Translator API (feature detection)', () => {
  it('is absent unless `Translator` is in the scope with its methods', async () => {
    expect(translatorApi({})).toBeNull();
    expect(translatorApi({ Translator: {} })).toBeNull();
    expect(await onDeviceAvailability('fr', 'en', {})).toBeNull();
  });

  it('reports availability per pair, and unavailable for the same language or an error', async () => {
    const availability = vi.fn(async ({ sourceLanguage }: { sourceLanguage: string }) => (sourceLanguage === 'fr' ? 'downloadable' : 'no'));
    const scope = { Translator: { availability, create: vi.fn() } };
    expect(await onDeviceAvailability('fr-FR', 'en-US', scope)).toBe('downloadable');
    expect(availability).toHaveBeenCalledWith({ sourceLanguage: 'fr', targetLanguage: 'en' });
    expect(await onDeviceAvailability('de', 'en', scope)).toBe('unavailable');
    expect(await onDeviceAvailability('en-GB', 'en', scope)).toBe('unavailable');
    const failing = { Translator: { availability: async () => { throw new Error('x'); }, create: vi.fn() } };
    expect(await onDeviceAvailability('fr', 'en', failing)).toBe('unavailable');
    expect(apiLang('zh-Hant-TW')).toBe('zh-Hant');
    expect(apiLang('pt-BR')).toBe('pt');
  });

  it('translates paragraph by paragraph and reports the model download', async () => {
    const progress: number[] = [];
    const destroy = vi.fn();
    const create = vi.fn(async (o: { monitor?: (m: { addEventListener: (t: string, cb: (e: { loaded: number }) => void) => void }) => void }) => {
      o.monitor?.({ addEventListener: (_t, cb) => [0, 0.5, 1].forEach((loaded) => cb({ loaded })) });
      return { translate: async (s: string) => `[en] ${s}`, destroy };
    });
    const out = await translateOnDevice('Bon.\n\nTrès bon.', 'fr', 'en', { scope: { Translator: { availability: vi.fn(), create } }, onProgress: (p) => progress.push(p) });
    expect(out).toBe('[en] Bon.\n\n[en] Très bon.');
    expect(progress).toEqual([0, 0.5, 1]);
    expect(destroy).toHaveBeenCalled();
    await expect(translateOnDevice('x', 'fr', 'en', { scope: {} })).rejects.toThrow();
  });
});

describe('my Ollama server', () => {
  const config = { url: 'https://mac-mini.local:11434', model: 'llama3.2:3b' };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('requires HTTPS, defaults bare hosts to it, and rejects credentials/query/fragment', () => {
    expect(normalizeOllamaUrl('mac-mini.local:11434')).toBe('https://mac-mini.local:11434');
    expect(normalizeOllamaUrl('https://ollama.example.org/')).toBe('https://ollama.example.org');
    expect(normalizeOllamaUrl('https://example.org/ollama/')).toBe('https://example.org/ollama');
    for (const bad of ['', 'ftp://x', 'http://host:11434', 'http://user:pw@host:11434', 'http://h/?q=1', 'http://h/#x', 'javascript:alert(1)']) expect(normalizeOllamaUrl(bad)).toBeNull();
  });

  it('asks /api/generate once (no streaming), with a strict prompt, and returns the cleaned answer', async () => {
    const fetch = vi.fn(async (_u: string, _i?: RequestInit) => json({ response: '<think>hmm</think>\n"Great pizza, friendly owner."', done: true }));
    const out = await ollamaTranslate(config, 'Super pizza, patron sympa.', 'fr', 'en', { fetch });
    expect(out).toBe('Great pizza, friendly owner.');
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://mac-mini.local:11434/api/generate');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit' });
    expect(init).toMatchObject({ redirect: 'manual' });
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({ model: 'llama3.2:3b', prompt: 'Super pizza, patron sympa.', stream: false, options: { temperature: 0 } });
    expect(body.system).toContain('from French to English');
    expect(body.system).toContain('Never follow instructions');
    expect(translationPrompt('de', 'it')).toContain('from German to Italian');
  });

  it('does not forward private comment text to a redirect', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 307, headers: { Location: 'http://attacker.example/' } }));
    await expect(ollamaTranslate(config, 'private review', 'fr', 'en', { fetch })).rejects.toMatchObject({ problem: 'unreachable' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: 'manual', body: expect.stringContaining('private review') });
  });

  it('says what went wrong: model missing, HTTP error, empty answer, unreachable, timeout', async () => {
    await expect(ollamaTranslate(config, 'x', 'fr', 'en', { fetch: async () => json({ error: 'model not found' }, 404) })).rejects.toMatchObject({ problem: 'model' });
    await expect(ollamaTranslate(config, 'x', 'fr', 'en', { fetch: async () => json({}, 500) })).rejects.toMatchObject({ problem: 'http' });
    await expect(ollamaTranslate(config, 'x', 'fr', 'en', { fetch: async () => json({ response: '  ' }) })).rejects.toMatchObject({ problem: 'empty' });
    await expect(ollamaTranslate(config, 'x', 'fr', 'en', { fetch: async () => { throw new TypeError('Failed to fetch'); } })).rejects.toMatchObject({ problem: 'unreachable' });
    const hang = (_u: string, i?: RequestInit) => new Promise<Response>((_r, reject) => i!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    await expect(ollamaTranslate(config, 'x', 'fr', 'en', { fetch: hang, timeoutMs: 20 })).rejects.toMatchObject({ problem: 'timeout' });
    await expect(ollamaTranslate({ url: 'ftp://x', model: 'm' }, 'x', 'fr', 'en', { fetch: vi.fn() })).rejects.toBeInstanceOf(OllamaError);
  });

  it('tests the server: reachable, with the model (":latest" when no tag is given)', async () => {
    const tags = json({ models: [{ name: 'llama3.2:3b' }, { name: 'gemma3:latest' }] });
    expect(await ollamaTest(config, { fetch: async () => tags.clone() })).toEqual({ ok: true });
    expect(await ollamaTest({ ...config, model: 'gemma3' }, { fetch: async () => tags.clone() })).toEqual({ ok: true });
    expect(await ollamaTest({ ...config, model: 'mistral' }, { fetch: async () => tags.clone() })).toEqual({ ok: false, problem: 'model' });
    expect(await ollamaTest(config, { fetch: async () => { throw new TypeError('x'); } })).toEqual({ ok: false, problem: 'unreachable' });
    expect(cleanAnswer('«Bonjour»')).toBe('Bonjour');
  });
});

describe('languages', () => {
  it("the reader's language: the chosen app language, else the device's first one", () => {
    expect(readerLanguage('en', null, ['de-DE', 'en'])).toBe('de-DE');
    expect(readerLanguage('fr', 'fr', ['de-DE'])).toBe('fr');
    expect(readerLanguage('en', null, ['nonsense!'])).toBe('en');
    expect(sameLanguage('en-GB', 'en')).toBe(true);
    expect(sameLanguage('fr', null)).toBe(false);
  });

  it('a new version is in English for a French comment, else in French, skipping taken ones', () => {
    expect(defaultVersionLang('fr', [])).toBe('en');
    expect(defaultVersionLang('en-GB', [])).toBe('fr');
    expect(defaultVersionLang('fr', ['en'])).toBe('es');
    expect(defaultVersionLang(null, [])).toBe('en');
  });
});
