import { describe, expect, it } from 'vitest';

import { dropPutHeaders, putToDrop } from '../contacts/dropUpload';
import type { StorageConfig } from '../storage/config';
import { checkDropHealth, dropPassword, dropToken, makeDropResult, PROBE_IF_MATCH, PROBE_PREFIX } from './drops';

type Call = { url: string; init: RequestInit };
function mock(answer: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = async (url: RequestInfo | URL, init?: RequestInit) => {
    const c = { url: String(url), init: init ?? {} };
    calls.push(c);
    return answer(c);
  };
  return { f, calls };
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
const ocsFail = (status: number, message: string) => json({ ocs: { meta: { status: 'failure', statuscode: status, message }, data: [] } }, status);
const caps = (pub: Record<string, unknown>, major = 31) => json({ ocs: { data: { version: { major }, capabilities: { files_sharing: { api_enabled: true, public: { enabled: true, upload: true, ...pub } } } } } });
const isCaps = (c: Call) => c.url.includes('/cloud/capabilities');
const isShare = (c: Call) => c.url.includes('/files_sharing/api/v1/shares') && c.init.method === 'POST';
const form = (c: Call) => Object.fromEntries(new URLSearchParams(String(c.init.body)));

const nc: StorageConfig = {
  kind: 'webdav',
  flavor: 'nextcloud',
  url: 'https://cloud.example/remote.php/dav/files/anna/TrianguLair/',
  username: 'anna',
  password: 'app-pass',
  readUrl: 'https://cloud.example/public.php/dav/files/Read1/',
  conditionalWrites: true,
  nextcloud: { server: 'https://cloud.example', user: 'anna', shareLink: '' },
};
const now = new Date('2026-12-23T10:00:00Z');

describe('Nextcloud drops under the administrator’s sharing rules', () => {
  it('an enforced link password: a random strong one, kept with the drop (published, sent as Basic auth by the page)', async () => {
    const m = mock((c) => (isCaps(c) ? caps({ password: { enforced: true } }) : isShare(c) ? json({ ocs: { data: { id: 7, token: 'Tok7', expiration: null } } }) : new Response(null, { status: 201 })));
    const r = await makeDropResult(nc, 'abcdefghijkl', { fetch: m.f, now });
    expect(r.ok).toBe(true);
    if (!r.ok || r.drop.kind !== 'webdav') throw new Error('no drop');
    const sent = form(m.calls.find(isShare)!);
    expect(sent['password']).toBe(r.drop.password);
    expect(r.drop.password).toMatch(/^[\x21-\x7e]{24}$/);
    expect(r.drop.password).toMatch(/[A-Z]/);
    expect(r.drop.password).toMatch(/[a-z]/);
    expect(r.drop.password).toMatch(/[0-9]/);
    expect(r.passwordEnforced).toBe(true);
    expect(r.drop.share).toBe('7');
    // The page's upload: X-Requested-With (public WebDAV refuses PUT without it when outgoing federation is off), Basic token:password.
    const h = dropPutHeaders(r.drop);
    expect(h['X-Requested-With']).toBe('XMLHttpRequest');
    expect(atob(h['Authorization']!.slice(6))).toBe(`Tok7:${r.drop.password}`);
  });

  it('an enforced expiry: asked within the maximum (one day short), and reported', async () => {
    const m = mock((c) => (isCaps(c) ? caps({ expire_date: { enabled: true, enforced: true, days: 7 } }) : isShare(c) ? json({ ocs: { data: { id: 8, token: 'Tok8', expiration: '2026-12-29 00:00:00' } } }) : new Response(null, { status: 405 })));
    const r = await makeDropResult(nc, 'abcdefghijkl', { fetch: m.f, now });
    expect(form(m.calls.find(isShare)!)['expireDate']).toBe('2026-12-29');
    expect(r).toMatchObject({ ok: true, expires: '2026-12-29' });
    // A drop that ends by itself (an invitation) is capped by the maximum too.
    const m2 = mock((c) => (isCaps(c) ? caps({ expire_date: { enabled: true, enforced: true, days: 3 } }) : isShare(c) ? json({ ocs: { data: { id: 9, token: 'Tok9' } } }) : new Response(null, { status: 201 })));
    await makeDropResult(nc, 'abcdefghijkl', { fetch: m2.f, now, ttlDays: 14 });
    expect(form(m2.calls.find(isShare)!)['expireDate']).toBe('2026-12-25');
  });

  it('public uploads turned off: no share is attempted, the reason is clear', async () => {
    const m = mock((c) => (isCaps(c) ? caps({ upload: false }) : new Response(null, { status: 201 })));
    expect(await makeDropResult(nc, 'abcdefghijkl', { fetch: m.f, now })).toEqual({ ok: false, problem: { code: 'uploadDisabled' } });
    expect(m.calls.filter(isShare)).toHaveLength(0);
    // Without capabilities, from the OCS error.
    const m2 = mock((c) => (isCaps(c) ? new Response('', { status: 500 }) : isShare(c) ? ocsFail(403, 'Public upload disabled by the administrator') : new Response(null, { status: 201 })));
    expect(await makeDropResult(nc, 'abcdefghijkl', { fetch: m2.f, now })).toEqual({ ok: false, problem: { code: 'uploadDisabled', status: 403, message: 'Public upload disabled by the administrator' } });
  });

  it('Nextcloud 28 (no public WebDAV), links off: reported', async () => {
    const m = mock((c) => (isCaps(c) ? caps({}, 28) : new Response(null, { status: 201 })));
    expect(await makeDropResult(nc, 'abcdefghijkl', { fetch: m.f, now })).toEqual({ ok: false, problem: { code: 'noPublicDav' } });
    const m2 = mock((c) => (isCaps(c) ? caps({ enabled: false }) : new Response(null, { status: 201 })));
    expect(await makeDropResult(nc, 'abcdefghijkl', { fetch: m2.f, now })).toEqual({ ok: false, problem: { code: 'linksDisabled' } });
  });

  it('a password or expiry the capabilities did not announce: one more try with it; other errors keep status and message', async () => {
    let n = 0;
    const m = mock((c) => {
      if (isCaps(c)) return new Response('', { status: 404 });
      if (!isShare(c)) return new Response(null, { status: 201 });
      return ++n === 1 ? ocsFail(403, 'Passwords are enforced for link and mail shares') : json({ ocs: { data: { id: 3, token: 'Tok3' } } });
    });
    const r = await makeDropResult(nc, 'abcdefghijkl', { fetch: m.f, now });
    expect(r.ok && r.drop.kind === 'webdav' && r.drop.password).toBeTruthy();
    expect(form(m.calls.filter(isShare)[1]!)['password']).toBeTruthy();
    const m2 = mock((c) => (isShare(c) ? ocsFail(404, 'Wrong path, file/folder does not exist') : isCaps(c) ? caps({}) : new Response(null, { status: 201 })));
    expect(await makeDropResult(nc, 'abcdefghijkl', { fetch: m2.f, now })).toEqual({ ok: false, problem: { code: 'refused', status: 404, message: 'Wrong path, file/folder does not exist' } });
    const offline = mock(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await makeDropResult(nc, 'abcdefghijkl', { fetch: offline.f, now })).toMatchObject({ ok: false, problem: { code: 'unreachable' } });
    expect(await makeDropResult({ kind: 'https', readUrl: 'https://x.example/' }, 'abcdefghijkl')).toEqual({ ok: false, problem: { code: 'unsupported', detail: 'notWebdav' } });
  });

  it('passwords are random and meet a strict policy', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const p = dropPassword();
      expect(p).toMatch(/^(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])(?=.*[-_.!*+=@%])[\x21-\x7e]{24}$/);
      seen.add(p);
    }
    expect(seen.size).toBe(50);
    expect(dropToken('https://cloud.example/sub/public.php/dav/files/AbC123/')).toBe('AbC123');
    expect(dropToken('https://cloud.example/x/')).toBeNull();
  });
});

describe('a published drop is checked and kept alive', () => {
  const drop = { kind: 'webdav' as const, url: 'https://cloud.example/public.php/dav/files/Tok1/', share: '11' };
  const list = (shares: Record<string, unknown>[]) => json({ ocs: { data: shares } });

  it('its share deleted (or the inbox folder gone): gone', async () => {
    expect(await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: mock(() => list([])).f, now })).toEqual({ state: 'gone' });
    expect(await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: mock(() => list([{ id: 11, token: 'Tok1', permissions: 1 }])).f, now })).toEqual({ state: 'gone' });
    expect(await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: mock(() => ocsFail(404, 'Wrong path')).f, now })).toEqual({ state: 'gone' });
    expect(await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: mock(() => list([{ id: 11, token: 'Tok1', permissions: 4, expiration: '2026-12-20 00:00:00' }])).f, now })).toEqual({ state: 'gone' });
  });

  it('an enforced expiry close: pushed back with an OCS update (same token)', async () => {
    const m = mock((c) => {
      if (isCaps(c)) return caps({ expire_date: { enabled: true, enforced: true, days: 7 } });
      if (c.init.method === 'PUT') return json({ ocs: { data: {} } });
      return list([{ id: 11, token: 'Tok1', permissions: 4, expiration: '2026-12-24 00:00:00' }]);
    });
    expect(await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: m.f, now })).toEqual({ state: 'renewed', expires: '2026-12-29' });
    const put = m.calls.find((c) => c.init.method === 'PUT')!;
    expect(put.url).toBe('https://cloud.example/ocs/v2.php/apps/files_sharing/api/v1/shares/11?format=json');
    expect(put.init.body).toBe('expireDate=2026-12-29');
  });

  it('the upload test: a probe PUT as the page does, with an If-Match that makes Nextcloud stop before writing (412: ok, nothing to delete); a refusal is reported with its status', async () => {
    const ok = mock((c) => (c.init.method === 'PUT' ? new Response(null, { status: 412 }) : list([{ id: 11, token: 'Tok1', permissions: 4, expiration: null }])));
    expect(await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: ok.f, now, probe: true })).toEqual({ state: 'ok' });
    const put = ok.calls.find((c) => c.init.method === 'PUT')!;
    expect(put.url).toMatch(new RegExp(`^https://cloud\\.example/public\\.php/dav/files/Tok1/${PROBE_PREFIX}[0-9a-f]{18}\\.tls$`));
    expect(put.init.credentials).toBe('omit');
    expect((put.init.headers as Record<string, string>)['X-Requested-With']).toBe('XMLHttpRequest');
    expect((put.init.headers as Record<string, string>)['If-Match']).toBe(PROBE_IF_MATCH);
    expect(ok.calls.some((c) => c.init.method === 'DELETE')).toBe(false);
    // A server that wrote it anyway: passed, and the file is deleted with my access.
    const wrote = mock((c) => (c.init.method === 'PUT' ? new Response(null, { status: 201 }) : c.init.method === 'DELETE' ? new Response(null, { status: 204 }) : list([{ id: 11, token: 'Tok1', permissions: 4, expiration: null }])));
    expect(await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: wrote.f, now, probe: true })).toEqual({ state: 'ok' });
    const wput = wrote.calls.find((c) => c.init.method === 'PUT')!;
    expect(wrote.calls.find((c) => c.init.method === 'DELETE')!.url).toBe(`https://cloud.example/remote.php/dav/files/anna/TrianguLair/inbox/abcdefghijkl/${wput.url.split('/').pop()}`);
    const refused = mock((c) => (c.init.method === 'PUT' ? new Response(null, { status: 401 }) : list([{ id: 11, token: 'Tok1', permissions: 4 }])));
    expect(await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: refused.f, now, probe: true })).toEqual({ state: 'refused', problem: { code: 'refused', status: 401 } });
    // No answer to the probe (e.g. an older server app whose preflight does not allow If-Match): unknown, not refused.
    const blocked = mock((c) => {
      if (c.init.method === 'PUT') throw new TypeError('Failed to fetch');
      return list([{ id: 11, token: 'Tok1', permissions: 4 }]);
    });
    expect(await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: blocked.f, now, probe: true })).toEqual({ state: 'unknown', problem: { code: 'unreachable' } });
  });

  it('no answer: unknown (nothing changes)', async () => {
    const offline = mock(() => {
      throw new TypeError('Failed to fetch');
    });
    expect((await checkDropHealth(nc, 'abcdefghijkl', drop, { fetch: offline.f, now })).state).toBe('unknown');
  });
});

describe('uploads to a drop', () => {
  it('a Nextcloud drop: PUT without cookies, X-Requested-With; the HTTP status of a refusal; no answer', async () => {
    const m = mock(() => new Response(null, { status: 401 }));
    expect(await putToDrop({ kind: 'webdav', url: 'https://cloud.example/public.php/dav/files/T/' }, 'f.tls', new Uint8Array(3), { fetch: m.f })).toEqual({ ok: false, status: 401 });
    expect(m.calls[0]!.init).toMatchObject({ method: 'PUT', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/octet-stream' } });
    expect((m.calls[0]!.init.headers as Record<string, string>)['Authorization']).toBeUndefined();
    const off = mock(() => {
      throw new TypeError('CORS');
    });
    expect(await putToDrop({ kind: 'webdav', url: 'https://cloud.example/public.php/dav/files/T/' }, 'f.tls', new Uint8Array(3), { fetch: off.f })).toEqual({ ok: false });
  });
});
