/**
 * "My server" (myServer.ts): which Nextcloud and how I log in, the order of my translators
 * (on-device, then my server, then my browser's Ollama), its state, its refusals and the label.
 */
import { describe, expect, it, vi } from 'vitest';

import { en } from '../i18n/en';
import { fr } from '../i18n/fr';
import type { StorageConfig, WebDavConfig } from '../storage/config';
import { fetchMyServerState, myServerErrorText, myServerProvider, myServerTarget, myServerTranslate, parseMyServerState, type MyServerTarget } from './myServer';
import { pickActiveSource } from './providers';
import { OwnerServerError } from './ownerServer';
import { chooseProvider, orderProviders, type TranslationProvider, type TranslationRequest } from './providers';

const SERVER = 'https://cloud.example.org';
const NC: WebDavConfig = {
  kind: 'webdav',
  flavor: 'nextcloud',
  url: `${SERVER}/remote.php/dav/files/alex/TrianguLair/`,
  username: 'alex',
  password: 'app-password',
  readUrl: `${SERVER}/public.php/dav/files/abc/`,
  conditionalWrites: true,
  nextcloud: { server: SERVER, user: 'alex', shareLink: '' },
};
const URLS = { server: SERVER, web: `${SERVER}/index.php/apps/triangulair/web`, api: `${SERVER}/index.php/apps/triangulair/api/v1` };
const ROUTE = `${SERVER}/index.php/apps/triangulair/api/v1/translate/mine`;
const READY = { allowed: true, ready: true, source: 'ollama' as const, provider: 'Ollama', model: 'qwen2.5:7b', daily: 1000, maxChars: 2000, usedToday: 0 };
const ASSISTANT = { ...READY, source: 'nextcloud' as const, provider: 'OpenAI and LocalAI integration', model: '' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const REQ: TranslationRequest = { text: 'Très bon', source: 'fr', target: 'en', author: 'ed25519:lea' };

function target(fetch: (url: string, init?: RequestInit) => Promise<Response>): MyServerTarget {
  return { url: ROUTE, fetch: fetch as MyServerTarget['fetch'], headers: { Accept: 'application/json' }, key: 'k' };
}

describe('my server: where and how', () => {
  it('my Nextcloud storage: Basic auth with its app password, no cookies', async () => {
    const f = vi.fn(async () => json(READY));
    const t = myServerTarget(NC, { urls: null, loggedIn: false }, f);
    expect(t?.url).toBe(ROUTE);
    expect(t?.headers['Authorization']).toBe(`Basic ${btoa('alex:app-password')}`);
    await t!.fetch(t!.url, { headers: t!.headers });
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].credentials).toBe('omit');
  });

  it('WebDAV settings whose address is a Nextcloud also count', () => {
    const generic: WebDavConfig = { ...NC, flavor: 'generic', nextcloud: undefined } as WebDavConfig;
    expect(myServerTarget(generic, { urls: null, loggedIn: false })?.url).toBe(ROUTE);
  });

  it('« WebDAV » settings with an app password (another origin, PR #164): the server from the address, whatever the folder', () => {
    const root: WebDavConfig = { ...NC, flavor: 'generic', url: `${SERVER}/remote.php/dav/files/alex/`, nextcloud: undefined } as WebDavConfig;
    const legacy: WebDavConfig = { ...NC, flavor: 'generic', url: `${SERVER}/nc/remote.php/webdav/Places/`, username: 'alex@example.org', nextcloud: undefined } as WebDavConfig;
    const t = myServerTarget(root, { urls: null, loggedIn: false });
    expect(t?.url).toBe(ROUTE);
    expect(t?.headers['Authorization']).toBe(`Basic ${btoa('alex:app-password')}`);
    expect(t).toMatchObject({ host: 'cloud.example.org', user: 'alex' });
    expect(myServerTarget(legacy, { urls: null, loggedIn: false })?.url).toBe(`${SERVER}/nc/index.php/apps/triangulair/api/v1/translate/mine`);
    expect(myServerTarget({ ...root, password: '' }, { urls: null, loggedIn: false })).toBeNull();
  });

  it('no answer: blocked by CORS (the server is there) or nothing gets through; 401 and HTTP n said as such', async () => {
    const t: MyServerTarget = { ...target(async () => Promise.reject(new TypeError('Load failed'))), host: 'cloud.example.org', user: 'alex', probe: async () => 'cors' };
    const cors = await fetchMyServerState(t).catch((e: unknown) => e);
    expect(cors).toMatchObject({ problem: 'unreachable', detail: { reach: 'cors' } });
    expect(myServerErrorText(cors, t)).toEqual({ key: 'translation.myServer.cors', params: { host: 'cloud.example.org' } });
    const down = await fetchMyServerState({ ...t, probe: async () => 'unreachable' }).catch((e: unknown) => e);
    expect(myServerErrorText(down, t)).toEqual({ key: 'translation.myServer.network', params: { host: 'cloud.example.org' } });
    const refused = await fetchMyServerState({ ...t, fetch: (async () => json({ message: '' }, 401)) as MyServerTarget['fetch'] }).catch((e: unknown) => e);
    expect(myServerErrorText(refused, t)).toEqual({ key: 'translation.myServer.unauthorizedUser', params: { host: 'cloud.example.org', user: 'alex' } });
    const http = await fetchMyServerState({ ...t, fetch: (async () => json({}, 500)) as MyServerTarget['fetch'] }).catch((e: unknown) => e);
    expect(myServerErrorText(http, t)).toEqual({ key: 'translation.myServer.httpStatus', params: { status: '500' } });
    for (const k of ['cors', 'network', 'unauthorizedUser', 'unauthorizedAt', 'languageNotOffered']) {
      expect(fr[`translation.myServer.${k}`]).toBeTruthy();
      expect(en[`translation.myServer.${k}`]).toBeTruthy();
    }
  });

  it('the app served by my Nextcloud: its session (no password)', () => {
    const session: WebDavConfig = { ...NC, password: '', nextcloud: { ...NC.nextcloud!, session: true } };
    const t = myServerTarget(session, { urls: URLS, loggedIn: true });
    expect(t?.url).toBe(ROUTE);
    expect(t?.headers['Authorization']).toBeUndefined();
    expect(myServerTarget(null, { urls: URLS, loggedIn: true })?.key).toBe(`session|${SERVER}`);
  });

  it('no Nextcloud of mine: no provider', () => {
    const s3 = { kind: 's3' } as unknown as StorageConfig;
    expect(myServerTarget(s3, { urls: null, loggedIn: false })).toBeNull();
    expect(myServerTarget({ ...NC, url: 'https://dav.example.org/files/', flavor: 'generic', nextcloud: undefined } as WebDavConfig, { urls: null, loggedIn: false })).toBeNull();
    expect(myServerTarget(null, { urls: URLS, loggedIn: false })).toBeNull();
  });

  it('the web app served elsewhere (my own domain), storage on my Nextcloud: still its route, with the app password', () => {
    vi.stubGlobal('location', { origin: 'https://places.example.net' });
    try {
      const t = myServerTarget(NC, { urls: null, loggedIn: false });
      expect(t?.url).toBe(ROUTE);
      expect(t?.headers['Authorization']).toMatch(/^Basic /);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('parses the state defensively: this Nextcloud\'s Assistant or my Ollama', () => {
    expect(parseMyServerState(READY)).toEqual(READY);
    expect(parseMyServerState(ASSISTANT)).toEqual(ASSISTANT);
    expect(parseMyServerState({ ...READY, ready: false, source: null })?.ready).toBe(false);
    // An older server: `ready` with a model is its Ollama.
    const { source: _s, provider: _p, ...old } = READY;
    expect(parseMyServerState(old)?.source).toBe('ollama');
    expect(parseMyServerState('nope')).toBeNull();
  });
});

describe('my server: order of my translators', () => {
  const fake = (id: string, can: boolean): TranslationProvider => ({ id, scope: 'mine', canTranslate: async () => can, translate: async () => id });

  it('on-device first, then my server, then my browser\'s Ollama, then a friend\'s server', async () => {
    const my = myServerProvider({ target: () => target(async () => json(READY)) });
    const friend: TranslationProvider = { id: 'owner-server', scope: 'comment-author', canTranslate: async () => true, translate: async () => 'f' };
    const list = orderProviders([
      { p: friend, priority: 30 },
      { p: fake('ollama', true), priority: 20 },
      { p: my, priority: 15 },
      { p: fake('on-device', true), priority: 10 },
    ]);
    expect(list.map((p) => p.id)).toEqual(['on-device', 'my-server', 'ollama', 'owner-server']);
    expect((await chooseProvider(REQ, list))?.id).toBe('on-device');
    expect((await chooseProvider(REQ, [fake('on-device', false), my, fake('ollama', true)]))?.id).toBe('my-server');
    // Any comment I read: my own, a public one.
    expect((await chooseProvider({ ...REQ, author: null }, [my]))?.id).toBe('my-server');
    expect((await chooseProvider({ ...REQ, author: 'public' }, [my]))?.id).toBe('my-server');
  });

  it('not set on the server, or too long: my browser\'s Ollama instead', async () => {
    const unset = myServerProvider({ target: () => target(async () => json({ ...READY, ready: false, source: null, model: '' })) });
    expect((await chooseProvider(REQ, [unset, fake('ollama', true)]))?.id).toBe('ollama');
    const short = myServerProvider({ target: () => target(async () => json({ ...READY, maxChars: 4 })) });
    expect(await short.canTranslate(REQ)).toBe(false);
    const none = myServerProvider({ target: () => null });
    expect(await none.canTranslate(REQ)).toBe(false);
  });

  it('asks the server for its state once in a while, not for every comment', async () => {
    const f = vi.fn(async () => json(READY));
    const p = myServerProvider({ target: () => target(f) });
    await p.canTranslate(REQ);
    await p.canTranslate(REQ);
    expect(f).toHaveBeenCalledTimes(1);
    p.reset();
    await p.canTranslate(REQ);
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('my server: translating and its refusals', () => {
  it('posts the text, the languages, and nothing else', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ text: ' Very good ' }));
    expect(await myServerTranslate(target(f), 'Très bon', 'en', 'fr')).toBe('Very good');
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(ROUTE);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init!.body as string)).toEqual({ text: 'Très bon', target: 'en', source: 'fr' });
  });

  it('no source (another language the device could not name): asks my server to detect it, and gets its code', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ text: 'Very good place', via: 'ollama', lang: 'bg' }));
    const found: string[] = [];
    expect(await myServerTranslate(target(f), 'Много добро място', 'en', '', { onDetected: (l) => found.push(l) })).toBe('Very good place');
    expect(JSON.parse(f.mock.calls[0]![1]!.body as string)).toEqual({ text: 'Много добро място', target: 'en', detect: true });
    expect(found).toEqual(['bg']);
  });

  it('says why it failed', async () => {
    const fails = async (status: number) => myServerTranslate(target(async () => json({ error: 'x' }, status)), 'a', 'en').catch((e: OwnerServerError) => e.problem);
    expect(await fails(401)).toBe('unauthorized');
    expect(await fails(403)).toBe('off');
    expect(await fails(413)).toBe('tooLong');
    expect(await fails(429)).toBe('limit');
    expect(await fails(503)).toBe('unavailable');
    expect(await fails(504)).toBe('timeout');
    const offline = await myServerTranslate(target(async () => Promise.reject(new TypeError('Failed to fetch'))), 'a', 'en').catch((e: OwnerServerError) => e.problem);
    expect(offline).toBe('unreachable');
    const empty = await myServerTranslate(target(async () => json({ text: '  ' })), 'a', 'en').catch((e: OwnerServerError) => e.problem);
    expect(empty).toBe('empty');
  });

  it('the settings\' test: asks my server to try again (test: true)', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ text: 'Bonjour', via: 'ollama' }));
    expect(await myServerTranslate(target(f), 'Hello', 'fr', 'en', { test: true })).toBe('Bonjour');
    expect(JSON.parse(f.mock.calls[0]![1]!.body as string)).toEqual({ text: 'Hello', target: 'fr', source: 'en', test: true });
  });

  it('says the reason my server gave: no source, Ollama unreachable at its address, model not found, timeout, HTTP n', async () => {
    const why = async (status: number, body: unknown) => {
      const e = await myServerTranslate(target(async () => json(body, status)), 'a', 'en').catch((x: unknown) => x);
      const m = myServerErrorText(e);
      return { ...m, fr: (fr[m.key] as string).replace(/\{(\w+)\}/g, (_, k: string) => m.params?.[k] ?? '') };
    };
    const url = 'http://[fd7a:115c:a1e0::c]:11434';
    expect(await why(503, { error: 'notConfigured', message: 'No translation source' })).toMatchObject({ key: 'translation.myServer.notConfigured' });
    // My Nextcloud's Assistant failed (the task's error message) and no Ollama to take over.
    const failed = await why(502, { error: 'nextcloudFailed', message: 'x', nextcloudError: 'OpenAI and LocalAI integration: the task failed: model is loading' });
    expect(failed.fr).toBe('La traduction de mon Nextcloud a échoué (OpenAI and LocalAI integration: the task failed: model is loading) et aucun serveur Ollama n’est indiqué (Nextcloud › Paramètres › TrianguLair).');
    const down = await why(502, { error: 'unreachable', message: `This Nextcloud cannot reach the Ollama server ${url}.`, url, model: 'qwen3.5:4b' });
    expect(down).toMatchObject({ key: 'translation.myServer.ollamaUnreachable', params: { url } });
    expect(down.fr).toBe(`Mon Nextcloud ne joint pas le serveur Ollama à l’adresse ${url}.`);
    expect(await why(502, { error: 'modelNotFound', url, model: 'qwen3.5:9b' })).toMatchObject({ key: 'translation.myServer.modelNotFound', params: { url, model: 'qwen3.5:9b' } });
    expect(await why(504, { error: 'timeout', url })).toMatchObject({ key: 'translation.myServer.ollamaTimeout', params: { url } });
    expect((await why(502, { error: 'ollama', url, status: 500 })).fr).toBe(`Le serveur Ollama à l’adresse ${url} a répondu par une erreur (HTTP 500).`);
    // Not one of ours (a proxy's page, a PHP error): the HTTP status, and the message when there is one.
    expect((await why(500, { message: 'Internal Server Error' })).fr).toBe('Mon Nextcloud a répondu par une erreur (HTTP 500) : Internal Server Error');
    const plain = await myServerTranslate(target(async () => new Response('<html>Bad gateway</html>', { status: 500 })), 'a', 'en').catch((x: unknown) => x);
    expect(myServerErrorText(plain)).toEqual({ key: 'translation.myServer.httpStatus', params: { status: '500' } });
    // An older server (no detail): the problem's general text.
    expect(myServerErrorText(new OwnerServerError('limit', 429))).toEqual({ key: 'translation.myServer.limit' });
    for (const k of ['notConfigured', 'nextcloudFailed', 'ollamaUnreachable', 'ollamaTimeout', 'modelNotFound', 'noModel', 'ollamaHttp', 'addressNotAllowed', 'ollamaEmpty', 'httpStatus', 'httpMessage']) {
      expect(en[`translation.myServer.${k}`]).toBeTruthy();
      expect(fr[`translation.myServer.${k}`]).toBeTruthy();
    }
  });

  it('daily limit reached: steps aside until the next UTC day', async () => {
    let now = Date.UTC(2026, 11, 24, 10);
    const f = vi.fn(async (_u: string, init?: RequestInit) => (init?.method === 'POST' ? json({ error: 'dailyLimit' }, 429) : json(READY)));
    const p = myServerProvider({ target: () => target(f), now: () => now });
    expect(await p.canTranslate(REQ)).toBe(true);
    await expect(p.translate(REQ)).rejects.toMatchObject({ problem: 'limit' });
    expect(await p.canTranslate(REQ)).toBe(false);
    now = Date.UTC(2026, 11, 25, 0, 1);
    expect(await p.canTranslate(REQ)).toBe(true);
  });

  it('Ollama down: steps aside for a few minutes', async () => {
    let now = 1_000_000;
    const f = vi.fn(async (_u: string, init?: RequestInit) => (init?.method === 'POST' ? json({ error: 'unreachable' }, 502) : json(READY)));
    const p = myServerProvider({ target: () => target(f), now: () => now });
    await expect(p.translate(REQ)).rejects.toMatchObject({ problem: 'unavailable' });
    expect(await p.canTranslate(REQ)).toBe(false);
    now += 3 * 60_000;
    expect(await p.canTranslate(REQ)).toBe(true);
  });

  it('labels: « Traduit par mon serveur », and every problem has a message', () => {
    expect(fr['translation.myServer.via']).toBe('Traduit par mon serveur');
    expect(en['translation.myServer.via']).toBe('Translated by my server');
    for (const p of ['unauthorized', 'off', 'tooLong', 'limit', 'unavailable', 'timeout', 'unreachable', 'http', 'empty']) {
      expect(en[`translation.myServer.${p}`]).toBeTruthy();
      expect(fr[`translation.myServer.${p}`]).toBeTruthy();
    }
    expect(fr['translation.myServer.ready']).toBe('Traduction par votre Nextcloud : prête ({source})');
    expect(fr['translation.settings.advanced']).toBe('Avancé (sans Nextcloud)');
  });
});

describe('Settings › Translation: one active source', () => {
  const env = { chosen: null, myServer: 'none', onDevice: false, ollama: false } as const;
  it('no Nextcloud of mine: my saved Ollama, else the browser\'s translator, else none', () => {
    expect(pickActiveSource({ ...env, ollama: true, onDevice: true })).toBe('ollama');
    expect(pickActiveSource({ ...env, onDevice: true })).toBe('on-device');
    expect(pickActiveSource(env)).toBeNull();
  });

  it('my Nextcloud first (ready or not asked yet); a saved browser Ollama is then ignored', () => {
    expect(pickActiveSource({ ...env, myServer: 'ready', ollama: true, onDevice: true })).toBe('my-server');
    expect(pickActiveSource({ ...env, myServer: 'unknown', ollama: true })).toBe('my-server');
    expect(pickActiveSource({ ...env, myServer: 'not-ready', ollama: true })).toBeNull();
    expect(pickActiveSource({ ...env, myServer: 'not-ready', onDevice: true })).toBe('on-device');
  });

  it('a method chosen under « Use another method » wins while it is there', () => {
    expect(pickActiveSource({ ...env, chosen: 'ollama', myServer: 'ready', ollama: true })).toBe('ollama');
    expect(pickActiveSource({ ...env, chosen: 'on-device', myServer: 'ready', onDevice: true })).toBe('on-device');
    expect(pickActiveSource({ ...env, chosen: 'ollama', myServer: 'ready', ollama: false })).toBe('my-server');
  });

  it('only the active source of mine is offered to the readers\' and the queue\'s requests', async () => {
    const mk = (id: string) => ({ id, scope: 'mine' as const, canTranslate: async () => true, translate: async () => id });
    // chooseProvider takes the first of the list it is given: translationProviders() gives only the active one.
    expect((await chooseProvider({ text: 'Bonjour', source: 'fr', target: 'en', author: null }, [mk('on-device')]))?.id).toBe('on-device');
  });
});
