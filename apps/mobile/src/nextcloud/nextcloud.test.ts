/**
 * The web app inside the Nextcloud app (src/nextcloud): addresses derived from the base path,
 * the config answer checked, the "Add my phone" reference, the theme of the page around, the two
 * ways of talking to WebDAV (session + CSRF token, app password without cookies) and the storage
 * settings they make.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { writeAdapter } from '../storage/adapters';
import { parseConfig, type WebDavConfig } from '../storage/config';
import { base64Utf8, ensureNextcloudShare, fetchNextcloudConfig, nextcloudHeaders, parseNextcloudConfig } from './config';
import { hostLanguage, isDarkColor } from './embed';
import { nextcloudUrls, WEB_ROUTE } from './env';
import { pairManifestUrl, pairReference, pairUrl, parsePairReference } from './pairing';
import { appPasswordFetch, sessionFetch, setSessionToken } from './session';
import { folderChanged, isSessionConfig, phoneStorageConfig, sessionStorageConfig } from './storage';
import { davFolderOf, reconnectConfig, reconnectTarget, setNextcloudFolder } from './reconnect';
import { authDetail, runConnectionTest } from '../storage/connectionTest';
import { AuthError } from '@triangulair/storage';


const ORIGIN = 'https://cloud.example.org';
const urls = nextcloudUrls(ORIGIN, `/nextcloud${WEB_ROUTE}`)!;

describe('addresses from the base path', () => {
  it('derives the server, the web app and the API, with or without a webroot', () => {
    expect(urls).toEqual({
      server: 'https://cloud.example.org/nextcloud',
      web: 'https://cloud.example.org/nextcloud/index.php/apps/triangulair/web',
      api: 'https://cloud.example.org/nextcloud/index.php/apps/triangulair/api/v1',
    });
    expect(nextcloudUrls('https://cloud.example.org', `${WEB_ROUTE}/`)?.server).toBe('https://cloud.example.org');
    expect(nextcloudUrls('http://localhost:8080', WEB_ROUTE)?.api).toBe('http://localhost:8080/index.php/apps/triangulair/api/v1');
  });

  it('refuses another base path or origin', () => {
    expect(nextcloudUrls(ORIGIN, '/triangulair')).toBeNull();
    expect(nextcloudUrls(ORIGIN, '/apps/triangulair/web')).toBeNull();
    expect(nextcloudUrls(ORIGIN, `/a b${WEB_ROUTE}`)).toBeNull();
    expect(nextcloudUrls('file:///x', WEB_ROUTE)).toBeNull();
    expect(nextcloudUrls('nope', WEB_ROUTE)).toBeNull();
  });
});

const answer = {
  app: 'triangulair',
  version: '0.9.0',
  user: { uid: 'alice', displayName: 'Alice Example', folder: 'TrianguLair', davUrl: `${urls.server}/remote.php/dav/files/alice/TrianguLair/`, requestToken: 'tok1' },
  share: { readUrl: `${urls.server}/public.php/dav/files/AbC123/`, shareUrl: `${urls.server}/index.php/s/AbC123`, expiration: null, problem: null },
};

describe('config answer', () => {
  it('parses a logged-in answer', () => {
    const c = parseNextcloudConfig(answer, urls);
    expect(c.user).toEqual(answer.user);
    expect(c.share).toEqual(answer.share);
    expect(c.server).toBe(urls.server);
  });

  it('parses an anonymous answer (a phone before Login Flow)', () => {
    expect(parseNextcloudConfig({ app: 'triangulair', version: '0.9.0', user: null, share: null }, urls)).toMatchObject({ user: null, share: null });
  });

  it('refuses addresses on another server and answers of another app', () => {
    expect(() => parseNextcloudConfig({ ...answer, app: 'files' }, urls)).toThrow();
    expect(() => parseNextcloudConfig({ ...answer, user: { ...answer.user, davUrl: 'https://evil.example/remote.php/dav/files/alice/TrianguLair/' } }, urls)).toThrow();
    expect(() => parseNextcloudConfig({ ...answer, user: { ...answer.user, davUrl: `${urls.server}/elsewhere/` } }, urls)).toThrow();
    expect(() => parseNextcloudConfig({ ...answer, share: { ...answer.share, readUrl: 'https://evil.example/public.php/dav/files/x/' } }, urls)).toThrow();
    expect(() => parseNextcloudConfig({ ...answer, user: { ...answer.user, uid: '' } }, urls)).toThrow();
    expect(() => parseNextcloudConfig('nope', urls)).toThrow();
  });

  it('keeps known link problems, maps unknown ones to failed, adds the final slash', () => {
    const c = parseNextcloudConfig({ ...answer, share: { readUrl: null, shareUrl: null, expiration: '2027-01-31', problem: 'passwordEnforced' } }, urls);
    expect(c.share).toEqual({ readUrl: null, shareUrl: null, expiration: '2027-01-31', problem: 'passwordEnforced' });
    expect(parseNextcloudConfig({ ...answer, share: { ...answer.share, problem: 'weird' } }, urls).share?.problem).toBe('failed');
    expect(parseNextcloudConfig({ ...answer, share: { ...answer.share, readUrl: `${urls.server}/public.php/dav/files/AbC123` } }, urls).share?.readUrl).toBe(answer.share.readUrl);
  });

  it('asks with the session, or with an app password and no cookies', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(answer), { status: 200 });
    };
    await fetchNextcloudConfig(urls, { fetch: f });
    await fetchNextcloudConfig(urls, { fetch: f, auth: { loginName: 'alice', appPassword: 'p4ss' } });
    expect(calls[0]!.url).toBe(`${urls.api}/config`);
    expect(calls[0]!.init.credentials).toBe('same-origin');
    expect((calls[0]!.init.headers as Record<string, string>)['Authorization']).toBeUndefined();
    expect(calls[1]!.init.credentials).toBe('omit');
    expect((calls[1]!.init.headers as Record<string, string>)['Authorization']).toBe(`Basic ${base64Utf8('alice:p4ss')}`);
    expect((calls[1]!.init.headers as Record<string, string>)['X-Requested-With']).toBe('XMLHttpRequest');
    await expect(fetchNextcloudConfig(urls, { fetch: async () => new Response('', { status: 401 }) })).rejects.toThrow('401');
  });

  it('asks for the public link with the CSRF token; a refusal still says why', async () => {
    let seen: RequestInit | undefined;
    const share = await ensureNextcloudShare(urls, 'tok1', {
      fetch: async (_u, init) => {
        seen = init;
        return new Response(JSON.stringify({ share: { readUrl: null, shareUrl: null, expiration: null, problem: 'linksDisabled' } }), { status: 409 });
      },
    });
    expect(share.problem).toBe('linksDisabled');
    expect(seen?.method).toBe('POST');
    expect((seen?.headers as Record<string, string>)['requesttoken']).toBe('tok1');
  });

  it('headers and Base64 (UTF-8)', () => {
    expect(base64Utf8('é:ü')).toBe(Buffer.from('é:ü').toString('base64'));
    expect(nextcloudHeaders(undefined, 't')).toEqual({ Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', requesttoken: 't' });
  });
});

describe('"Add my phone" reference', () => {
  const link = `${urls.web}/d#AQIDBAUGBwgJCgsMDQ4PEGh0dHBzOi8vY2xvdWQuZXhhbXBsZS5vcmcv`;
  const code = 'abandon ability able about above absent';

  it('round trip: QR address → device link and code', () => {
    const url = pairUrl(urls.web, link, code);
    expect(url).toBe(`${urls.web}/pair#AQIDBAUGBwgJCgsMDQ4PEGh0dHBzOi8vY2xvdWQuZXhhbXBsZS5vcmcv.abandon-ability-able-about-above-absent`);
    const t = parsePairReference(new URL(url).hash, urls.web);
    expect(t).toEqual({ deviceLink: link, code, ref: pairReference(link, code) });
    // The iPhone Home Screen app's start address carries it as ?ref=.
    expect(parsePairReference(`?ref=${encodeURIComponent(t!.ref)}`, urls.web)).toEqual(t);
    expect(pairManifestUrl(urls.web, t!.ref)).toBe(`${urls.web}/pair.webmanifest?ref=${encodeURIComponent(t!.ref)}`);
  });

  it('accepts the code typed in capitals or with spaces; refuses damaged references', () => {
    expect(pairReference(link, ' Abandon  ABILITY able-about above absent ')).toBe(pairReference(link, code));
    expect(() => pairReference(link, 'abandon ability')).toThrow('bad-code');
    expect(() => pairReference('https://example.org/i#x', code)).toThrow('bad-link');
    expect(parsePairReference('', urls.web)).toBeNull();
    expect(parsePairReference(null, urls.web)).toBeNull();
    expect(parsePairReference('#onlypayload', urls.web)).toBeNull();
    expect(parsePairReference('#pay load.abandon-ability-able-about-above-absent', urls.web)).toBeNull();
    expect(parsePairReference('#AQID.abandon-ability-able-about-above', urls.web)).toBeNull();
    expect(parsePairReference('#AQID.abandon-ability-able-about-above-4bsent', urls.web)).toBeNull();
    expect(parsePairReference('#%E0%A4%A', urls.web)).toBeNull();
    expect(parsePairReference(`#${'A'.repeat(1200)}.abandon-ability-able-about-above-absent`, urls.web)).toBeNull();
  });
});

describe('theme of the Nextcloud page around', () => {
  it('tells dark from light backgrounds', () => {
    expect(isDarkColor('#171717')).toBe(true);
    expect(isDarkColor('#fff')).toBe(false);
    expect(isDarkColor(' #FFFFFF ')).toBe(false);
    expect(isDarkColor('rgb(23, 23, 23)')).toBe(true);
    expect(isDarkColor('rgba(250,250,250,1)')).toBe(false);
    expect(isDarkColor('var(--x)')).toBeNull();
    expect(isDarkColor('rgb(300, 0, 0)')).toBeNull();
  });
});

describe('WebDAV: session and app password', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('session: CSRF token and cookies; a 401 asks for a fresh token and sends once more', async () => {
    const seen: RequestInit[] = [];
    let n = 0;
    const base = async (_u: string | URL | Request, init?: RequestInit) => {
      seen.push(init ?? {});
      return new Response('', { status: n++ === 0 ? 401 : 207 });
    };
    const f = sessionFetch(async () => 'old', async () => 'new', base);
    const res = await f('https://cloud.example.org/remote.php/dav/files/alice/TrianguLair/', { method: 'PROPFIND', headers: { Depth: '1' }, body: '<x/>' });
    expect(res.status).toBe(207);
    expect(seen.map((i) => (i.headers as Record<string, string>)['requesttoken'])).toEqual(['old', 'new']);
    expect(seen.every((i) => i.credentials === 'same-origin' && (i.headers as Record<string, string>)['Depth'] === '1')).toBe(true);
    expect((seen[0]!.headers as Record<string, string>)['X-Requested-With']).toBe('XMLHttpRequest');
  });

  it('session: no second try when the token cannot be renewed', async () => {
    let calls = 0;
    const f = sessionFetch(async () => 't', async () => Promise.reject(new Error('down')), async () => {
      calls++;
      return new Response('', { status: 401 });
    });
    expect((await f('https://cloud.example.org/x', {})).status).toBe(401);
    expect(calls).toBe(1);
  });

  it('app password: no cookies, X-Requested-With, headers kept', async () => {
    let seen: RequestInit | undefined;
    const f = appPasswordFetch(async (_u, init) => {
      seen = init;
      return new Response('', { status: 200 });
    });
    await f('https://cloud.example.org/x', { headers: new Headers({ Authorization: 'Basic eA==' }) });
    expect(seen?.credentials).toBe('omit');
    expect((seen?.headers as Record<string, string>)['authorization']).toBe('Basic eA==');
    expect((seen?.headers as Record<string, string>)['X-Requested-With']).toBe('XMLHttpRequest');
  });

  it('the storage adapters: session settings send the token, same-origin app-password settings no cookies', async () => {
    vi.stubGlobal('location', { origin: ORIGIN });
    const user = parseNextcloudConfig(answer, urls).user!;
    const seen: { url: string; init: RequestInit }[] = [];
    const f = async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), init: init ?? {} });
      return new Response('{}', { status: 200, headers: { ETag: '"1"' } });
    };
    setSessionToken('tok9', async () => 'tok10');
    const session = sessionStorageConfig(urls.server, user, answer.share.readUrl);
    await writeAdapter(session, { fetch: f }).get('index.json');
    const h0 = seen[0]!.init.headers as Record<string, string>;
    expect(h0['requesttoken']).toBe('tok9');
    expect(h0['Authorization']).toBeUndefined();
    expect(seen[0]!.init.credentials).toBe('same-origin');

    const phone = phoneStorageConfig(urls.server, user, answer.share.readUrl, { loginName: 'alice@example.org', appPassword: 'p4ss' });
    await writeAdapter(phone, { fetch: f }).get('index.json');
    const h1 = seen[1]!.init.headers as Record<string, string>;
    expect(h1['Authorization']).toBe(`Basic ${base64Utf8('alice@example.org:p4ss')}`);
    expect(h1['requesttoken']).toBeUndefined();
    expect(seen[1]!.init.credentials).toBe('omit');
  });
});

describe('the 401 with a right app password on the Nextcloud origin (session cookie)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a folder set up as plain WebDAV on this same Nextcloud sends no cookies either', async () => {
    vi.stubGlobal('location', { origin: ORIGIN });
    const seen: RequestInit[] = [];
    const f = async (_u: string | URL | Request, init?: RequestInit) => {
      seen.push(init ?? {});
      return new Response(null, { status: 404 });
    };
    const generic = parseConfig({ kind: 'webdav', flavor: 'generic', url: `${urls.server}/remote.php/dav/files/alice/TrianguLair/`, username: 'alice', password: 'app-pass', readUrl: answer.share.readUrl, conditionalWrites: true });
    await writeAdapter(generic, { fetch: f }).head('index.json');
    expect(seen[0]!.credentials).toBe('omit');
    expect((seen[0]!.headers as Record<string, string>)['Authorization']).toBe(`Basic ${base64Utf8('alice:app-pass')}`);
    expect((seen[0]!.headers as Record<string, string>)['X-Requested-With']).toBe('XMLHttpRequest');
    // Another origin: the browser sends no cookies of this page anyway; the given fetch is used as is.
    const other = { ...(generic as WebDavConfig), url: 'https://dav.example.net/TrianguLair/' };
    await writeAdapter(other, { fetch: f }).head('index.json');
    expect(seen[1]!.credentials).toBeUndefined();
  });

  it('the refused login names the user id and the exact address, never the password, and offers the Nextcloud account', async () => {
    vi.stubGlobal('location', { origin: ORIGIN });
    const c = parseConfig({ kind: 'webdav', flavor: 'nextcloud', url: `${urls.server}/remote.php/dav/files/alice/TrianguLair/`, username: 'alice', password: 'secret-app-pass', readUrl: answer.share.readUrl, conditionalWrites: true, nextcloud: { server: urls.server, user: 'alice', shareLink: '' } });
    expect(authDetail(c, new AuthError('no', { status: 401 }), 'index.json')).toBe(`HTTP 401 · alice · ${urls.server}/remote.php/dav/files/alice/TrianguLair/index.json`);
    const r = await runConnectionTest(c, { platform: 'web', origin: ORIGIN, nextcloudAccount: true, fetch: async () => new Response(null, { status: 401 }) });
    const reach = r.steps.find((x) => x.id === 'reach')!;
    expect(reach).toMatchObject({ status: 'fail', outcome: 'auth' });
    expect(reach.detail).toContain('alice');
    expect(reach.detail).toContain('/remote.php/dav/files/alice/TrianguLair/index.json');
    expect(reach.detail).not.toContain('secret-app-pass');
    expect(reach.fixes.map((x) => x.id)).toEqual(['nextcloudUseAccount', 'nextcloudAppPassword']);
  });
});

describe('"Use my Nextcloud account": the folder my account already uses', () => {
  const user = parseNextcloudConfig(answer, urls).user!;
  const creds = { loginName: 'alice', appPassword: 'new-app-pass' };

  it('reads the folder of a WebDAV address of this account on this server', () => {
    expect(davFolderOf(`${urls.server}/remote.php/dav/files/alice/TrianguLair/`, urls.server, 'alice')).toBe('TrianguLair');
    expect(davFolderOf(`${urls.server}/remote.php/dav/files/alice/Apps/My%20Places/`, urls.server, 'alice')).toBe('Apps/My Places');
    expect(davFolderOf(`${urls.server}/remote.php/dav/files/bob/TrianguLair/`, urls.server, 'alice')).toBeNull();
    expect(davFolderOf('https://other.example/remote.php/dav/files/alice/TrianguLair/', urls.server, 'alice')).toBeNull();
    expect(davFolderOf(`${urls.server}/remote.php/dav/files/alice/`, urls.server, 'alice')).toBeNull();
  });

  it('keeps the paired folder and read address (any storage type), and says when the Nextcloud app names another folder', () => {
    const paired = parseConfig({ kind: 'webdav', flavor: 'generic', url: `${urls.server}/remote.php/dav/files/alice/Apps/Places/`, username: 'alice', password: 'old', readUrl: `${urls.server}/public.php/dav/files/ZZZ/`, conditionalWrites: true });
    const t = reconnectTarget(paired, urls.server, user, answer.share, null);
    expect(t).toMatchObject({ url: `${urls.server}/remote.php/dav/files/alice/Apps/Places/`, readUrl: `${urls.server}/public.php/dav/files/ZZZ/`, folder: 'Apps/Places', ncFolderDiffers: true });
    const c = reconnectConfig(t, urls.server, user, creds);
    expect(c).toMatchObject({ kind: 'webdav', flavor: 'nextcloud', url: t.url, readUrl: t.readUrl, username: 'alice', password: 'new-app-pass' });
    expect(isSessionConfig(c)).toBe(false);
    const same = reconnectTarget({ ...(paired as WebDavConfig), url: user.davUrl }, urls.server, user, answer.share, null);
    expect(same.ncFolderDiffers).toBe(false);
  });

  it('refuses another account; without settings, takes the app folder only when its link is my certified read address', () => {
    const bobs = parseConfig({ kind: 'webdav', flavor: 'generic', url: `${urls.server}/remote.php/dav/files/bob/TrianguLair/`, username: 'bob', password: 'x', readUrl: answer.share.readUrl, conditionalWrites: true });
    expect(() => reconnectTarget(bobs, urls.server, user, answer.share, null)).toThrow('otherFolder');
    expect(() => reconnectTarget(null, urls.server, user, answer.share, 'https://elsewhere.example/r/')).toThrow('otherFolder');
    expect(reconnectTarget(null, urls.server, user, answer.share, answer.share.readUrl)).toMatchObject({ url: user.davUrl, readUrl: answer.share.readUrl, folder: 'TrianguLair' });
  });

  it('points the Nextcloud app setting at that folder with the session token', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    await setNextcloudFolder(urls, 'tok1', 'Apps/Places', {
      fetch: async (u, init) => {
        seen = { url: String(u), init: init ?? {} };
        return new Response('{}', { status: 200 });
      },
    });
    expect(seen!.url).toBe(`${urls.api}/settings`);
    expect(seen!.init).toMatchObject({ method: 'PUT', credentials: 'same-origin', body: JSON.stringify({ folder: 'Apps/Places' }) });
    expect((seen!.init.headers as Record<string, string>)['requesttoken']).toBe('tok1');
  });
});

describe('storage settings', () => {
  const user = parseNextcloudConfig(answer, urls).user!;

  it('session settings hold no password and survive the stored round trip', () => {
    const c = sessionStorageConfig(urls.server, user, answer.share.readUrl, answer.share.shareUrl);
    expect(c).toMatchObject({ kind: 'webdav', flavor: 'nextcloud', url: user.davUrl, password: '', readUrl: answer.share.readUrl });
    expect(isSessionConfig(c)).toBe(true);
    expect(parseConfig(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });

  it('a phone writes with its own app password; the account id is kept when it differs from the login name', () => {
    const c = phoneStorageConfig(urls.server, user, answer.share.readUrl, { loginName: 'alice@example.org', appPassword: 'p4ss' });
    expect(isSessionConfig(c)).toBe(false);
    expect(c).toMatchObject({ username: 'alice@example.org', password: 'p4ss', nextcloud: { userId: 'alice' } });
    expect(parseConfig(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(phoneStorageConfig(urls.server, user, answer.share.readUrl, { loginName: 'alice', appPassword: 'p' }).nextcloud).not.toHaveProperty('userId');
  });

  it('notices a folder changed in the Nextcloud settings', () => {
    const c = sessionStorageConfig(urls.server, user, answer.share.readUrl);
    expect(folderChanged(c, user)).toBe(false);
    expect(folderChanged(c, { ...user, folder: 'Places', davUrl: `${urls.server}/remote.php/dav/files/alice/Places/` })).toBe(true);
    expect(folderChanged(null, user)).toBe(false);
    expect(folderChanged({ kind: 'https', readUrl: 'https://pub.example/' }, user)).toBe(false);
  });
});

describe("the Nextcloud page's language (app language \"auto\")", () => {
  afterEach(() => vi.unstubAllGlobals());
  const inFrame = (lang: string | null) => {
    const parent = { document: { documentElement: { getAttribute: (n: string) => (n === 'lang' ? lang : null) } } };
    vi.stubGlobal('window', { parent, self: {} });
  };

  it('reads <html lang> of the Nextcloud page around the frame', () => {
    inFrame('fr');
    expect(hostLanguage()).toBe('fr');
    inFrame('pt_BR');
    expect(hostLanguage()).toBe('pt-BR');
  });

  it('null outside Nextcloud, or with no usable lang', () => {
    vi.stubGlobal('window', undefined);
    expect(hostLanguage()).toBeNull();
    inFrame(null);
    expect(hostLanguage()).toBeNull();
    inFrame('"><script>');
    expect(hostLanguage()).toBeNull();
  });
});
