import { describe, expect, it } from 'vitest';

import { renamedFolderConfig, sessionStorageConfig } from '../nextcloud/storage';
import type { StorageConfig, WebDavConfig } from './config';
import { beforeCreateRoot, FolderMovedError, healNextcloudFolder, learnFileId, moveNextcloudFolder, MoveError, onFolderMoved, validFolderPath } from './nextcloudFolder';

type Call = { url: string; init: RequestInit };
const ms = (body: string) => new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${body}</d:multistatus>`, { status: 207 });
const resp = (href: string, id: string, folder = true) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><oc:fileid>${id}</oc:fileid><d:resourcetype>${folder ? '<d:collection/>' : ''}</d:resourcetype></d:prop></d:propstat></d:response>`;
function server(answer: (c: Call) => Response) {
  const calls: Call[] = [];
  const f = async (url: RequestInfo | URL, init?: RequestInit) => {
    const c = { url: String(url), init: init ?? {} };
    calls.push(c);
    return answer(c);
  };
  return { f, calls };
}
const nc = (fileId?: string): WebDavConfig => ({
  kind: 'webdav',
  flavor: 'nextcloud',
  url: 'https://x.org/nc/remote.php/dav/files/anna/TrianguLair/',
  username: 'anna',
  password: 'pw',
  readUrl: 'https://x.org/nc/public.php/dav/files/Read1/',
  conditionalWrites: true,
  nextcloud: { server: 'https://x.org/nc', user: 'anna', shareLink: '', ...(fileId && { fileId }) },
});

describe('the folder found again by its file id', () => {
  it('learns the file id (PROPFIND oc:fileid)', async () => {
    const s = server(() => ms(resp('/nc/remote.php/dav/files/anna/TrianguLair/', '4242')));
    expect(await learnFileId(nc(), { fetch: s.f })).toMatchObject({ nextcloud: { fileId: '4242' } });
    expect(s.calls[0]!.init.method).toBe('PROPFIND');
    expect(await learnFileId(nc('1'), { fetch: s.f })).toBeNull();
  });

  it('moved or renamed in Files: the old address answers 404, SEARCH by file id gives the new one', async () => {
    const s = server((c) => (c.init.method === 'PROPFIND' ? new Response(null, { status: 404 }) : ms(resp('/nc/remote.php/dav/files/anna/Apps/My%20Places/', '4242'))));
    const healed = await healNextcloudFolder(nc('4242'), { fetch: s.f });
    expect(healed).toMatchObject({ url: 'https://x.org/nc/remote.php/dav/files/anna/Apps/My%20Places/', readUrl: nc().readUrl, nextcloud: { fileId: '4242' } });
    const search = s.calls.find((c) => c.init.method === 'SEARCH')!;
    expect(search.url).toBe('https://x.org/nc/remote.php/dav/');
    expect(String(search.init.body)).toContain('<d:href>/files/anna</d:href>');
    expect(String(search.init.body)).toContain('<d:literal>4242</d:literal>');
  });

  it('nothing to heal: the folder is there, unknown id, not found, or a file / another account answers', async () => {
    const here = server(() => ms(resp('/nc/remote.php/dav/files/anna/TrianguLair/', '4242')));
    expect(await healNextcloudFolder(nc('4242'), { fetch: here.f })).toBeNull();
    expect(here.calls).toHaveLength(1);
    expect(await healNextcloudFolder(nc(), { fetch: here.f })).toBeNull();
    const none = server((c) => (c.init.method === 'PROPFIND' ? new Response(null, { status: 404 }) : ms('')));
    expect(await healNextcloudFolder(nc('4242'), { fetch: none.f })).toBeNull();
    const other = server((c) => (c.init.method === 'PROPFIND' ? new Response(null, { status: 404 }) : ms(resp('/nc/remote.php/dav/files/bob/X/', '4242'))));
    expect(await healNextcloudFolder(nc('4242'), { fetch: other.f })).toBeNull();
    const offline = server(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await healNextcloudFolder(nc('4242'), { fetch: offline.f })).toBeNull();
  });

  it('a write that finds the folder missing: the settings follow it and the write stops (no empty folder at the old address)', async () => {
    const s = server((c) => (c.init.method === 'PROPFIND' ? new Response(null, { status: 404 }) : ms(resp('/nc/remote.php/dav/files/anna/Renamed/', '4242'))));
    const seen: [string, string][] = [];
    const off = onFolderMoved((c, from) => seen.push([c.url, from]));
    try {
      await expect(beforeCreateRoot(nc('4242'), s.f)).rejects.toBeInstanceOf(FolderMovedError);
      expect(seen).toEqual([['https://x.org/nc/remote.php/dav/files/anna/Renamed/', nc().url]]);
      // Deleted (not found anywhere): created again as before.
      await expect(beforeCreateRoot(nc('4242'), server((c) => (c.init.method === 'PROPFIND' ? new Response(null, { status: 404 }) : ms(''))).f)).resolves.toBeUndefined();
    } finally {
      off();
    }
  });
});

describe('« Déplacer ou renommer le dossier »', () => {
  it('a WebDAV MOVE (no copy) to the new path, its parents made, Overwrite: F; the settings take the new address with the file id', async () => {
    const s = server((c) => (c.init.method === 'PROPFIND' ? ms(resp('/nc/remote.php/dav/files/anna/TrianguLair/', '77')) : c.init.method === 'MKCOL' ? new Response(null, { status: 405 }) : new Response(null, { status: 201 })));
    const next = await moveNextcloudFolder(nc(), ' Apps/My Places/ ', { fetch: s.f });
    expect(next).toMatchObject({ url: 'https://x.org/nc/remote.php/dav/files/anna/Apps/My%20Places/', readUrl: nc().readUrl, nextcloud: { fileId: '77' } });
    const move = s.calls.find((c) => c.init.method === 'MOVE')!;
    expect(move.url).toBe(nc().url);
    expect(move.init.headers).toMatchObject({ Destination: 'https://x.org/nc/remote.php/dav/files/anna/Apps/My%20Places/', Overwrite: 'F' });
    expect(s.calls.filter((c) => c.init.method === 'MKCOL').map((c) => c.url)).toEqual(['https://x.org/nc/remote.php/dav/files/anna/Apps/']);
    expect(s.calls.some((c) => c.init.method === 'PUT' || c.init.method === 'COPY')).toBe(false);
  });

  it('refuses an invalid path, the same folder, an existing target, a storage that is not a Nextcloud folder', async () => {
    const ok = server(() => new Response(null, { status: 201 }));
    await expect(moveNextcloudFolder(nc('1'), '../x', { fetch: ok.f })).rejects.toMatchObject({ problem: 'invalid' });
    await expect(moveNextcloudFolder(nc('1'), 'TrianguLair', { fetch: ok.f })).rejects.toMatchObject({ problem: 'same' });
    await expect(moveNextcloudFolder(nc('1'), 'Taken', { fetch: server(() => new Response(null, { status: 412 })).f })).rejects.toMatchObject({ problem: 'exists' });
    const plain: StorageConfig = { ...nc('1'), url: 'https://dav.example/TrianguLair/' };
    await expect(moveNextcloudFolder(plain, 'X', { fetch: ok.f })).rejects.toBeInstanceOf(MoveError);
    expect(validFolderPath('/Apps/.hidden')).toBeNull();
    expect(validFolderPath('Apps//X')).toBeNull();
  });

  it('the page inside Nextcloud: the Nextcloud app followed a rename (same public link): same folder, new address; another folder chosen: not', () => {
    const user = { uid: 'anna', displayName: 'Anna', folder: 'TrianguLair', davUrl: nc().url, requestToken: 't' };
    const cur = sessionStorageConfig('https://x.org/nc', user, nc().readUrl);
    const renamed = { ...user, folder: 'Renamed', davUrl: 'https://x.org/nc/remote.php/dav/files/anna/Renamed/' };
    expect(renamedFolderConfig(cur, renamed, { readUrl: nc().readUrl, shareUrl: null, expiration: null, problem: null } as never)).toMatchObject({ url: renamed.davUrl, readUrl: nc().readUrl });
    expect(renamedFolderConfig(cur, renamed, { readUrl: 'https://x.org/nc/public.php/dav/files/Other/', shareUrl: null, expiration: null, problem: null } as never)).toBeNull();
    expect(renamedFolderConfig(cur, user, { readUrl: nc().readUrl } as never)).toBeNull();
  });
});
