/** Personal links: the page's suggestion sending (drop or link) and the drops the owner's app makes. */
import { generateX25519KeyPair, ready } from '@triangulair/crypto';
import { listsReady, openSuggestion, parseSuggestionLinkFragment, s3DropPolicy, type DropTarget, type PersonalLink, type Suggestion } from '@triangulair/sync';
import { beforeAll, describe, expect, it } from 'vitest';

import { makeDrop, removeDrop, s3BucketUrl } from '../lists/drops';
import type { StorageConfig } from '../storage/config';
import { previewAsFile, sendSuggestion } from './personal';

beforeAll(async () => {
  await ready();
  await listsReady();
});

const inbox = () => generateX25519KeyPair();
const link = (pub: Uint8Array, drop?: DropTarget): PersonalLink => ({ owner: 'ed25519:x', location: 'https://cloud.example/p/', secret: new Uint8Array(32), inbox: pub, ...(drop && { drop }) });
const s: Suggestion = { v: 1, kind: 'place', name: 'Café Oz', from: 'Léa', at: '2026-12-21' };

type Call = { url: string; init: RequestInit };
function mock(answer: (c: Call) => Response) {
  const calls: Call[] = [];
  const f = async (url: RequestInfo | URL, init?: RequestInit) => {
    const c = { url: String(url), init: init ?? {} };
    calls.push(c);
    return answer(c);
  };
  return { f, calls };
}

describe('sending a suggestion from the page', () => {
  it('without a drop: a suggestion link the author can open', async () => {
    const k = inbox();
    const r = await sendSuggestion(link(k.publicKey), s, 'https://app.example/');
    expect(r.kind).toBe('link');
    const url = (r as { url: string }).url;
    expect(url).toMatch(/^https:\/\/app\.example\/s#[A-Za-z0-9_-]+$/);
    expect(openSuggestion(parseSuggestionLinkFragment(url.split('#')[1]!)!, k)).toMatchObject({ name: 'Café Oz' });
  });

  it('to a Nextcloud drop: one anonymous PUT of the sealed bytes; a refusal falls back to the link', async () => {
    const k = inbox();
    const drop: DropTarget = { kind: 'webdav', url: 'https://cloud.example/public.php/dav/files/Drop1/' };
    const ok = mock(() => new Response(null, { status: 201 }));
    expect(await sendSuggestion(link(k.publicKey, drop), s, 'https://app.example', { fetch: ok.f })).toEqual({ kind: 'sent' });
    expect(ok.calls).toHaveLength(1);
    expect(ok.calls[0]!.url).toMatch(/^https:\/\/cloud\.example\/public\.php\/dav\/files\/Drop1\/[a-z0-9]+-[A-Za-z0-9_-]+\.tls$/);
    expect(ok.calls[0]!.init).toMatchObject({ method: 'PUT', credentials: 'omit' });
    const body = new Uint8Array(await (ok.calls[0]!.init.body as Blob).arrayBuffer());
    expect(openSuggestion(body, k)).toMatchObject({ name: 'Café Oz' });
    const refused = mock(() => new Response(null, { status: 403 }));
    expect((await sendSuggestion(link(k.publicKey, drop), s, 'https://app.example', { fetch: refused.f })).kind).toBe('link');
    const offline = mock(() => {
      throw new TypeError('Failed to fetch');
    });
    expect((await sendSuggestion(link(k.publicKey, drop), s, 'https://app.example', { fetch: offline.f })).kind).toBe('link');
  });

  it('to an S3 drop: a POST form with the policy fields, the key under the inbox prefix', async () => {
    const k = inbox();
    const drop = (await makeDrop({ kind: 's3', endpoint: 'https://s3.example.org', bucket: 'b', region: 'eu-west-1', accessKeyId: 'AK', secretAccessKey: 'SK', prefix: 'tl/', pathStyle: true, readUrl: 'https://s3.example.org/b/tl/', conditionalWrites: true }, 'abcdefghijkl'))!;
    expect(drop).toMatchObject({ kind: 's3', url: 'https://s3.example.org/b/', key: 'tl/inbox/abcdefghijkl/' });
    const ok = mock(() => new Response(null, { status: 204 }));
    expect(await sendSuggestion(link(k.publicKey, drop), s, 'https://app.example', { fetch: ok.f })).toEqual({ kind: 'sent' });
    const form = ok.calls[0]!.init.body as FormData;
    expect(form.get('key')).toMatch(/^tl\/inbox\/abcdefghijkl\/.+\.tls$/);
    expect(atob(form.get('policy') as string)).toBe(s3DropPolicy(drop as Extract<DropTarget, { kind: 's3' }>));
  });

  it('refuses an empty or oversized suggestion before sending anything', async () => {
    const k = inbox();
    expect(await sendSuggestion(link(k.publicKey), { ...s, name: ' ' }, 'https://app.example')).toEqual({ kind: 'invalid' });
    expect(await sendSuggestion(link(k.publicKey), { ...s, text: 'é'.repeat(2000), where: 'é'.repeat(300) } as Suggestion, 'https://app.example')).toEqual({ kind: 'tooLarge' });
  });
});

describe('drops made by the owner’s app', () => {
  const nc: StorageConfig = {
    kind: 'webdav',
    flavor: 'nextcloud',
    url: 'https://cloud.example/remote.php/dav/files/anna/Trian%20guLair/',
    username: 'anna',
    password: 'app-pass',
    readUrl: 'https://cloud.example/public.php/dav/files/Read1/',
    conditionalWrites: true,
    nextcloud: { server: 'https://cloud.example', user: 'anna', shareLink: '' },
  };

  it('Nextcloud: the inbox folder, then an upload-only public share of it; revoking deletes the share', async () => {
    const m = mock((c) => (c.init.method === 'MKCOL' ? new Response(null, { status: 201 }) : new Response(JSON.stringify({ ocs: { data: { id: 42, token: 'Drop1' } } }), { status: 200 })));
    const drop = await makeDrop(nc, 'abcdefghijkl', { fetch: m.f });
    expect(drop).toEqual({ kind: 'webdav', url: 'https://cloud.example/public.php/dav/files/Drop1/', share: '42' });
    expect(m.calls.map((c) => `${c.init.method ?? 'GET'} ${c.url}`)).toEqual([
      'GET https://cloud.example/ocs/v2.php/cloud/capabilities?format=json',
      'MKCOL https://cloud.example/remote.php/dav/files/anna/Trian%20guLair/inbox/',
      'MKCOL https://cloud.example/remote.php/dav/files/anna/Trian%20guLair/inbox/abcdefghijkl/',
      'POST https://cloud.example/ocs/v2.php/apps/files_sharing/api/v1/shares?format=json',
    ]);
    expect(m.calls[3]!.init.body).toBe(new URLSearchParams({ path: '/Trian guLair/inbox/abcdefghijkl', shareType: '3', permissions: '4' }).toString());
    expect((m.calls[3]!.init.headers as Record<string, string>)['Authorization']).toMatch(/^Basic /);
    const d = mock(() => new Response(null, { status: 200 }));
    await removeDrop(nc, drop!, { fetch: d.f });
    expect(d.calls.map((c) => `${c.init.method} ${c.url}`)).toEqual(['DELETE https://cloud.example/ocs/v2.php/apps/files_sharing/api/v1/shares/42?format=json']);
  });

  it('no drop when the server refuses, or for storages without one', async () => {
    const refused = mock((c) => (c.init.method === 'MKCOL' ? new Response(null, { status: 405 }) : new Response('{}', { status: 403 })));
    expect(await makeDrop(nc, 'abcdefghijkl', { fetch: refused.f })).toBeNull();
    const offline = mock(() => {
      throw new TypeError('CORS');
    });
    expect(await makeDrop(nc, 'abcdefghijkl', { fetch: offline.f })).toBeNull();
    expect(await makeDrop({ ...nc, flavor: 'generic', url: 'https://dav.example/files/TrianguLair/' } as StorageConfig, 'abcdefghijkl')).toBeNull();
    expect(await makeDrop({ kind: 'https', readUrl: 'https://x.example/' }, 'abcdefghijkl')).toBeNull();
    expect(await makeDrop(null, 'abcdefghijkl')).toBeNull();
    expect(s3BucketUrl({ kind: 's3', endpoint: 'https://s3.example.org/base/', bucket: 'b', region: '', accessKeyId: '', secretAccessKey: '', prefix: '', pathStyle: false, readUrl: '', conditionalWrites: true })).toBe('https://b.s3.example.org/base/');
  });
});

describe('the page shows the list like a public file', () => {
  it('maps the preview (places, list, author) through the public parser', () => {
    const f = previewAsFile({
      id: 'list:x',
      listId: 'L1',
      kind: 'link',
      owner: 'ed25519:x',
      location: 'https://cloud.example/p/',
      name: 'Brunch',
      author: 'Anna',
      updated: '2026-12-20',
      count: 1,
      features: [{ type: 'Feature', id: 'osm:node/1', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, properties: { name: 'Chez Lili', comment: 'Public note', comment_lang: 'fr', created: '2026-01-01', updated: '2026-01-01' } }],
    });
    expect(f.author).toBe('Anna');
    expect(f.lists).toHaveLength(1);
    expect(f.lists[0]).toMatchObject({ id: 'L1', name: 'Brunch', updated: '2026-12-20' });
    expect(f.lists[0]!.places[0]).toMatchObject({ id: 'osm:node/1', name: 'Chez Lili', comment: 'Public note', commentLang: 'fr' });
  });
});
