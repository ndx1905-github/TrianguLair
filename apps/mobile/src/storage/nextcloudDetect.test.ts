import { afterEach, describe, expect, it } from 'vitest';

import { dropStatusText } from '../community/dropStatus';
import { communityFr } from '../i18n/community.fr';
import { makeDropResult } from '../lists/drops';
import { EMPTY_DRAFT, asNextcloud, buildConfig, sameWriteTarget, type StorageConfig } from './config';
import { reconnectConfig, reconnectTarget } from '../nextcloud/reconnect';
import { clearNextcloudStatusCache, keepNextcloudFields, nextcloudFormDraft, nextcloudShape, notNextcloudReason, upgradeToNextcloud } from './nextcloudDetect';

type Call = { url: string; init: RequestInit };
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
function server(opts: { status?: unknown; uid?: string } = {}) {
  const calls: Call[] = [];
  const f = async (url: RequestInfo | URL, init?: RequestInit) => {
    const c = { url: String(url), init: init ?? {} };
    calls.push(c);
    if (c.url.endsWith('/status.php')) return opts.status === undefined ? json({ installed: true, productname: 'Nextcloud', version: '31.0.0' }) : opts.status instanceof Error ? Promise.reject(opts.status) : json(opts.status);
    if (c.url.includes('/ocs/v2.php/cloud/user')) return json({ ocs: { data: { id: opts.uid ?? 'anna' } } });
    if (c.url.includes('/cloud/capabilities'))
      return json({
        ocs: {
          data: {
            version: { major: 31 },
            capabilities: {
              files_sharing: {
                api_enabled: true,
                public: { enabled: true, upload: true },
              },
            },
          },
        },
      });
    if (c.url.includes('/files_sharing/api/v1/shares')) return json({ ocs: { data: { id: 3, token: 'Drop3' } } });
    return new Response(null, { status: 201 });
  };
  return { f, calls };
}
const generic = (url: string): StorageConfig => ({
  kind: 'webdav',
  flavor: 'generic',
  url,
  username: 'anna',
  password: 'pw',
  readUrl: 'https://cloud.example/public.php/dav/files/R/',
  conditionalWrites: true,
});

afterEach(clearNextcloudStatusCache);

describe('Nextcloud recognized from a WebDAV address', () => {
  it('dav/files, with a sub-path install, and the legacy webdav address', () => {
    expect(nextcloudShape('https://x.org/nextcloud/remote.php/dav/files/anna%40x.org/Apps/TrianguLair/')).toEqual({
      server: 'https://x.org/nextcloud',
      folderPath: '/Apps/TrianguLair',
      userId: 'anna@x.org',
    });
    expect(nextcloudShape('https://x.org/remote.php/webdav/TrianguLair')).toEqual({ server: 'https://x.org', folderPath: '/TrianguLair' });
    expect(nextcloudShape('https://dav.example/files/TrianguLair/')).toBeNull();
    expect(notNextcloudReason(generic('https://dav.example/files/TrianguLair/'))).toBe('notNextcloud');
    expect(notNextcloudReason(generic('https://x.org/remote.php/dav/files/anna/'))).toBe('rootFolder');
    expect(notNextcloudReason({ kind: 'https', readUrl: 'https://x.org/' })).toBe('notWebdav');
    expect(notNextcloudReason(null)).toBe('noStorage');
  });

  it('generic settings with a Nextcloud address are upgraded (server from the address, sub-path kept)', async () => {
    const s = server();
    const up = await upgradeToNextcloud(generic('https://x.org/nc/remote.php/dav/files/anna/TrianguLair/'), { fetch: s.f });
    expect(up).toMatchObject({
      flavor: 'nextcloud',
      url: 'https://x.org/nc/remote.php/dav/files/anna/TrianguLair/',
      nextcloud: { server: 'https://x.org/nc', user: 'anna', shareLink: '' },
    });
    expect(s.calls[0]!.url).toBe('https://x.org/nc/status.php');
    // status.php is asked once per server.
    await upgradeToNextcloud(generic('https://x.org/nc/remote.php/dav/files/anna/TrianguLair/'), { fetch: s.f });
    expect(s.calls.filter((c) => c.url.endsWith('/status.php'))).toHaveLength(1);
  });

  it('a legacy webdav address becomes the dav/files one, with the account id the server gives; still the same write target', async () => {
    const before = generic('https://x.org/remote.php/webdav/TrianguLair/');
    const up = await upgradeToNextcloud(before, {
      fetch: server({ uid: 'u-123' }).f,
    });
    expect(up).toMatchObject({
      flavor: 'nextcloud',
      url: 'https://x.org/remote.php/dav/files/u-123/TrianguLair/',
      nextcloud: { server: 'https://x.org', user: 'anna', userId: 'u-123' },
    });
    expect(sameWriteTarget(before, up!)).toBe(true);
  });

  it('no answer from status.php (CORS) still upgrades; an answer that is not a Nextcloud, a plain WebDAV, another folder or Nextcloud settings do not', async () => {
    const nc = 'https://x.org/remote.php/dav/files/anna/TrianguLair/';
    expect(
      await upgradeToNextcloud(generic(nc), {
        fetch: server({ status: new TypeError('Failed to fetch') }).f,
      }),
    ).toMatchObject({ flavor: 'nextcloud' });
    clearNextcloudStatusCache();
    expect(
      await upgradeToNextcloud(generic(nc), {
        fetch: server({ status: { nope: 1 } }).f,
      }),
    ).toBeNull();
    expect(await upgradeToNextcloud(generic('https://dav.example/files/TrianguLair/'), { fetch: server().f })).toBeNull();
    expect(await upgradeToNextcloud(generic('https://x.org/remote.php/dav/files/anna/Other/'), { fetch: server().f })).toBeNull();
    clearNextcloudStatusCache();
    const done = (await upgradeToNextcloud(generic(nc), {
      fetch: server().f,
    }))!;
    expect(await upgradeToNextcloud(done, { fetch: server().f })).toBeNull();
  });
});

describe('drops of settings that do not say Nextcloud', () => {
  it('generic and legacy settings on a Nextcloud get a drop (share path from the address); a plain WebDAV is unsupported, with why', async () => {
    for (const url of ['https://x.org/nc/remote.php/dav/files/anna/TrianguLair/', 'https://x.org/nc/remote.php/webdav/TrianguLair/']) {
      const s = server();
      const r = await makeDropResult(generic(url), 'abcdefghijkl', {
        fetch: s.f,
      });
      expect(r).toMatchObject({
        ok: true,
        drop: {
          kind: 'webdav',
          url: 'https://x.org/nc/public.php/dav/files/Drop3/',
        },
      });
      const share = s.calls.find((c) => c.url.includes('/shares') && c.init.method === 'POST')!;
      expect(share.url.startsWith('https://x.org/nc/ocs/')).toBe(true);
      expect(new URLSearchParams(String(share.init.body)).get('path')).toBe('/TrianguLair/inbox/abcdefghijkl');
    }
    expect(await makeDropResult(generic('https://dav.example/files/TrianguLair/'), 'abcdefghijkl', { fetch: server().f })).toEqual({
      ok: false,
      problem: { code: 'unsupported', detail: 'notNextcloud' },
    });
  });
});

describe('the drop box status line', () => {
  const t = (k: string, p?: Record<string, string | number>) => {
    let s = String(communityFr[k] ?? k);
    for (const [n, v] of Object.entries(p ?? {})) s = s.replace(`{${n}}`, String(v));
    return s;
  };
  it('unknown: « Vérification… » while the first check runs, nothing after it (never « ne permet pas »)', () => {
    expect(dropStatusText(t, null, false, true)).toEqual({
      text: 'Vérification de la boîte de dépôt…',
      tone: 'checking',
    });
    expect(dropStatusText(t, null, false, false)).toBeNull();
    expect(dropStatusText(t, null, true, true)).toBeNull();
  });
  it('unsupported: plain WebDAV wording and the reason as a detail', () => {
    const line = dropStatusText(
      t,
      {
        state: 'none',
        problem: { code: 'unsupported', detail: 'notNextcloud' },
      },
      false,
    );
    expect(line?.text).toMatch(/^Votre stockage \(WebDAV simple\) ne permet pas le dépôt direct/);
    expect(line?.detail).toMatch(/stockage non reconnu comme Nextcloud/);
    expect(
      dropStatusText(
        t,
        {
          state: 'none',
          problem: { code: 'unsupported', detail: 'notWebdav' },
        },
        false,
      )?.text,
    ).toMatch(/^Votre stockage ne permet pas/);
    expect(dropStatusText(t, { state: 'ready' }, true)).toMatchObject({
      tone: 'ok',
    });
  });
});

describe('« Utiliser mon compte Nextcloud » on settings set up as WebDAV', () => {
  const url = 'https://x.org/remote.php/dav/files/anna/TrianguLair/';
  const user = {
    uid: 'anna',
    displayName: 'Anna',
    folder: 'TrianguLair',
    davUrl: url,
    requestToken: '',
  };
  it('the reconnected settings are Nextcloud ones (flavor, server), same folder and certified read address; a drop works', async () => {
    const before = generic(url);
    const after = reconnectConfig(reconnectTarget(before, 'https://x.org', user, null, null), 'https://x.org', user, { loginName: 'anna', appPassword: 'new' });
    expect(after).toMatchObject({
      flavor: 'nextcloud',
      url,
      readUrl: before.readUrl,
      password: 'new',
      nextcloud: { server: 'https://x.org', user: 'anna' },
    });
    expect(await makeDropResult(after, 'abcdefghijkl', { fetch: server().f })).toMatchObject({ ok: true });
  });
  it('a « WebDAV » copy of the same folder (from the vault, the form) does not take the Nextcloud fields away', () => {
    const cur = reconnectConfig(reconnectTarget(generic(url), 'https://x.org', user, null, null), 'https://x.org', user, { loginName: 'anna', appPassword: 'new' });
    const fromVault = { ...generic(url), password: 'newer' };
    expect(keepNextcloudFields(fromVault, cur)).toMatchObject({
      flavor: 'nextcloud',
      password: 'newer',
      nextcloud: { server: 'https://x.org', user: 'anna' },
    });
    const elsewhere = {
      ...generic('https://dav.example/files/TrianguLair/'),
      readUrl: 'https://dav.example/r/',
    };
    expect(keepNextcloudFields(elsewhere, cur)).toBe(elsewhere);
  });
});

describe('every producer of WebDAV settings connects a Nextcloud as Nextcloud', () => {
  const readUrl = 'https://x.org/public.php/dav/files/R/';
  it('the « WebDAV » form: a Nextcloud TrianguLair folder is saved as Nextcloud settings; another folder or a plain WebDAV as typed', () => {
    const draft = { ...EMPTY_DRAFT, choice: 'webdav' as const, davUrl: 'https://x.org/nc/remote.php/dav/files/u-1/TrianguLair/', davUser: 'anna@x.org', davPassword: 'pw', readUrl };
    expect(buildConfig(draft).config).toMatchObject({ flavor: 'nextcloud', url: draft.davUrl, nextcloud: { server: 'https://x.org/nc', user: 'anna@x.org', userId: 'u-1' } });
    expect(buildConfig({ ...draft, davUrl: 'https://x.org/remote.php/dav/files/u-1/Apps/TL/' }).config).toMatchObject({ flavor: 'generic' });
    expect(buildConfig({ ...draft, davUrl: 'https://dav.example/TrianguLair/' }).config).toMatchObject({ flavor: 'generic' });
  });
  it('the form offers the Nextcloud form (Login Flow) for the same folder', () => {
    const d = { ...EMPTY_DRAFT, choice: 'webdav' as const, davUrl: 'https://x.org/nc/remote.php/webdav/TrianguLair/', davUser: 'anna', davPassword: 'pw' };
    expect(nextcloudFormDraft(d)).toEqual({ form: { choice: 'nextcloud', ncServer: 'https://x.org/nc', ncUser: 'anna', ncPassword: 'pw', ncUserId: '' } });
    expect(nextcloudFormDraft({ ...d, davUrl: 'https://x.org/remote.php/dav/files/anna/Other/' })).toEqual({});
    expect(nextcloudFormDraft({ ...d, davUrl: 'https://dav.example/TrianguLair/' })).toBeNull();
  });
  it('settings from the vault (pairing, restore, another device) and other stored copies', () => {
    const c = generic('https://x.org/remote.php/dav/files/anna/TrianguLair/');
    expect(asNextcloud(c)).toMatchObject({ flavor: 'nextcloud', nextcloud: { server: 'https://x.org', user: 'anna', shareLink: '' } });
    expect(asNextcloud(generic('https://x.org/remote.php/webdav/TrianguLair/'))).toMatchObject({ flavor: 'generic' });
    const hosted: StorageConfig = { kind: 'hosted', url: 'https://x.org/index.php/apps/triangulair/hosted/g/files/', token: 't', readUrl, host: '' };
    expect(asNextcloud(hosted)).toBe(hosted);
  });
});
