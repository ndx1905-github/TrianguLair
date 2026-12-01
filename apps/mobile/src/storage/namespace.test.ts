import { beforeAll, describe, expect, it } from 'vitest';
import { ready } from '@triangulair/crypto';
import { MemoryAdapter, type FetchLike } from '@triangulair/storage';

import { readAdapter, writeAdapter } from './adapters';
import type { StorageConfig } from './config';
import { initializeOwnerNamespace, needsOwnerNamespace, ownerReservation, ownerScopedConfig, storageScopes, verifyOwnerReservation } from './namespace';

const owner = 'ed25519:AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE';
const nonceA = '00000000-0000-4000-8000-000000000001';
const nonceB = '00000000-0000-4000-8000-000000000002';
const dav = {
  kind: 'webdav' as const, flavor: 'generic' as const, url: 'https://dav.example/TrianguLair/',
  username: 'u', password: 'p', readUrl: 'https://public.example/TrianguLair/', conditionalWrites: true,
};

describe('first writable storage namespace', () => {
  beforeAll(async () => ready());
  it('uses the canonical safe Ed25519 key segment without percent encoding', () => {
    const scoped = ownerScopedConfig(dav, owner);
    expect(scoped.kind).toBe('webdav');
    if (scoped.kind !== 'webdav') throw new Error('expected DAV');
    expect(scoped.url).toBe(`https://dav.example/TrianguLair/owners/${owner.slice(8)}/`);
    expect(scoped.readUrl).toBe(`https://public.example/TrianguLair/owners/${owner.slice(8)}/`);
    expect(() => ownerScopedConfig(dav, 'not-an-owner')).toThrow(/invalid owner/);
  });

  it('binds S3 write prefix and public URL scope without double-encoding', () => {
    const scoped = ownerScopedConfig({
      kind: 's3', endpoint: 'https://s3.example', bucket: 'bucket', region: 'us-east-1',
      accessKeyId: 'a', secretAccessKey: 's', prefix: 'base/', pathStyle: true,
      readUrl: 'https://cdn.example/base/', conditionalWrites: true,
    }, owner);
    expect(scoped.kind).toBe('s3');
    if (scoped.kind !== 's3') throw new Error('expected S3');
    expect(scoped.prefix).toBe(`base/owners/${owner.slice(8)}/`);
    expect(scoped.readUrl).toBe(`https://cdn.example/base/owners/${owner.slice(8)}/`);
    expect(writeAdapter(scoped).capabilities.publicUrl('owner.json')).toBe(
      `https://cdn.example/base/owners/${owner.slice(8)}/owner.json`,
    );
    expect(readAdapter(scoped).capabilities.publicUrl('owner.json')).toBe(
      `https://cdn.example/base/owners/${owner.slice(8)}/owner.json`,
    );
  });

  it('routes WebDAV writes and anonymous reads through the same real adapter scope', () => {
    const scoped = ownerScopedConfig(dav, owner);
    expect(writeAdapter(scoped).capabilities.publicUrl('owner.json')).toBe(
      `https://public.example/TrianguLair/owners/${owner.slice(8)}/owner.json`,
    );
    expect(readAdapter(scoped).capabilities.publicUrl('owner.json')).toBe(
      `https://public.example/TrianguLair/owners/${owner.slice(8)}/owner.json`,
    );
  });

  it('keeps HTTPS-only read setup read-only and unscoped', async () => {
    const readOnly = { kind: 'https' as const, readUrl: 'https://read.example/' };
    expect(ownerScopedConfig(readOnly, owner)).toBe(readOnly);
    await expect(initializeOwnerNamespace(readOnly, ownerReservation(owner, nonceA))).rejects.toThrow(/read-only/);
  });

  it('requires namespace setup when transitioning from HTTPS read-only to writable', () => {
    expect(needsOwnerNamespace(null, dav)).toBe(true);
    expect(needsOwnerNamespace({ kind: 'https', readUrl: 'https://legacy.example/' }, dav)).toBe(true);
    expect(needsOwnerNamespace(dav, dav)).toBe(false);
    expect(needsOwnerNamespace(null, { kind: 'https', readUrl: 'https://read.example/' })).toBe(false);
  });

  it('creates a permanent idempotent owner reservation visible on both read paths', async () => {
    const remote = new MemoryAdapter();
    const markerHash = await initializeOwnerNamespace(dav, ownerReservation(owner, nonceA), { write: remote, read: remote });
    await initializeOwnerNamespace(dav, ownerReservation(owner, nonceA), { write: remote, read: remote });
    const record = await remote.get('owner.json');
    expect(new TextDecoder().decode(record!.data)).toBe(new TextDecoder().decode(ownerReservation(owner, nonceA)));
    expect((await remote.list('')).map((f) => f.path)).toEqual(['owner.json']);
    const receipt = { owner, location: dav.readUrl, ...storageScopes(dav), markerHash };
    await verifyOwnerReservation(dav, receipt, remote);
    await expect(verifyOwnerReservation({ ...dav, readUrl: 'https://other.example/' }, receipt, remote)).rejects.toThrow(/does not match/);
    await expect(initializeOwnerNamespace(dav, ownerReservation(owner, nonceB), { write: remote, read: remote })).rejects.toThrow(/conflicts/);
  });

  it('verifies a reserved destination after an interrupted partial copy without reinitializing it', async () => {
    const remote = new MemoryAdapter();
    const marker = ownerReservation(owner, nonceA);
    const markerHash = await initializeOwnerNamespace(dav, marker, { write: remote, read: remote });
    await remote.put('packs/already-copied.bin', new TextEncoder().encode('copied before interruption'));
    const receipt = { owner, location: dav.readUrl, ...storageScopes(dav), markerHash };
    await verifyOwnerReservation(dav, receipt, remote);
    await expect(initializeOwnerNamespace(dav, marker, { write: remote, read: remote })).rejects.toThrow(/unrelated/);
    expect(await remote.head('packs/already-copied.bin')).not.toBeNull();
  });

  it('initializes through the production WebDAV adapter, including missing child collection creation', async () => {
    const stored = new Map<string, Uint8Array>();
    let collection = false;
    let etag = 0;
    const fetcher: FetchLike = async (input, init = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? 'GET';
      const path = decodeURIComponent(url.pathname);
      if (method === 'MKCOL') {
        collection = true;
        return new Response(null, { status: 201 });
      }
      if (method === 'PROPFIND') {
        if (!collection) return new Response(null, { status: 404 });
        const hrefs = [`${url.pathname}`, ...[...stored.keys()].map((p) => `${url.pathname.replace(/\/$/, '')}/${p}`)];
        const xml = `<d:multistatus xmlns:d="DAV:">${hrefs.map((href) =>
          `<d:response><d:href>${href}</d:href><d:propstat><d:status>HTTP/1.1 200 OK</d:status><d:prop><d:resourcetype>${href === url.pathname ? '<d:collection/>' : ''}</d:resourcetype><d:getetag>"x"</d:getetag><d:getcontentlength>64</d:getcontentlength></d:prop></d:propstat></d:response>`,
        ).join('')}</d:multistatus>`;
        return new Response(xml, { status: 207, headers: { 'content-type': 'application/xml' } });
      }
      const markerPath = path.endsWith('/owner.json');
      if (method === 'PUT' && markerPath) {
        if (!collection) return new Response(null, { status: 409 });
        const key = path.split('/').at(-1)!;
        const existing = stored.get(key);
        const headers = new Headers(init.headers);
        if (existing && headers.get('if-none-match') === '*') return new Response(null, { status: 412 });
        stored.set(key, new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer()));
        etag++;
        return new Response(null, { status: 201, headers: { etag: `"${etag}"` } });
      }
      if (method === 'GET' && markerPath) {
        const key = path.split('/').at(-1)!;
        const body = stored.get(key);
        return body ? new Response(Uint8Array.from(body).buffer, { status: 200, headers: { etag: '"stored"' } }) : new Response(null, { status: 404 });
      }
      return new Response(null, { status: 404 });
    };
    const scoped = ownerScopedConfig(dav, owner);
    const marker = ownerReservation(owner, nonceA);
    await initializeOwnerNamespace(scoped, marker, {
      write: writeAdapter(scoped, { fetch: fetcher }),
      read: readAdapter(scoped, { fetch: fetcher }),
    });
    expect(collection).toBe(true);
    expect(stored.size).toBe(1);
    expect([...stored.values()][0]).toEqual(marker);
  });

  it('initializes through production S3 addressing and retains the exact public key', async () => {
    const objects = new Map<string, Uint8Array>();
    let etag = 0;
    const prefix = `base/owners/${owner.slice(8)}/`;
    const fetcher: FetchLike = async (input, init = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? 'GET';
      const path = decodeURIComponent(url.pathname);
      if (method === 'GET' && url.searchParams.has('list-type')) {
        const contents = [...objects].map(([key, data]) =>
          `<Contents><Key>${key}</Key><ETag>"e"</ETag><Size>${data.length}</Size></Contents>`,
        ).join('');
        return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`, { status: 200 });
      }
      if (method === 'PUT' && path.endsWith('/owner.json')) {
        const key = path.slice('/bucket/'.length);
        const headers = new Headers(init.headers);
        if (objects.has(key) && headers.get('if-none-match') === '*') return new Response(null, { status: 412 });
        objects.set(key, new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer()));
        etag++;
        return new Response(null, { status: 200, headers: { etag: `"${etag}"` } });
      }
      if (method === 'GET' && path.endsWith('/owner.json')) {
        const key = path.slice(path.indexOf(prefix));
        const body = objects.get(key);
        return body ? new Response(Uint8Array.from(body).buffer, { status: 200, headers: { etag: '"stored"' } }) : new Response(null, { status: 404 });
      }
      return new Response(null, { status: 404 });
    };
    const config: StorageConfig = {
      kind: 's3', endpoint: 'https://s3.example', bucket: 'bucket', region: 'us-east-1',
      accessKeyId: 'access', secretAccessKey: 'secret', prefix: 'base/', pathStyle: true,
      readUrl: 'https://cdn.example/base/', conditionalWrites: true,
    };
    const scoped = ownerScopedConfig(config, owner);
    const marker = ownerReservation(owner, nonceA);
    await initializeOwnerNamespace(scoped, marker, {
      write: writeAdapter(scoped, { fetch: fetcher }),
      read: readAdapter(scoped, { fetch: fetcher }),
    });
    expect([...objects.keys()]).toEqual([`${prefix}owner.json`]);
    expect([...objects.values()][0]).toEqual(marker);
  });

  it('rejects unrelated data, another owner reservation, and an unavailable public copy', async () => {
    const unrelated = new MemoryAdapter();
    await unrelated.put('legacy.txt', new TextEncoder().encode('keep'));
    await expect(initializeOwnerNamespace(dav, ownerReservation(owner, nonceA), { write: unrelated, read: unrelated })).rejects.toThrow(/unrelated/);
    expect(await unrelated.head('legacy.txt')).not.toBeNull();

    const conflict = new MemoryAdapter();
    await conflict.put('owner.json', ownerReservation(owner, nonceB));
    await expect(initializeOwnerNamespace(dav, ownerReservation(owner, nonceA), { write: conflict, read: conflict })).rejects.toThrow(/conflicts/);

    const write = new MemoryAdapter();
    await expect(initializeOwnerNamespace(dav, ownerReservation(owner, nonceA), { write, read: new MemoryAdapter() })).rejects.toThrow(/public read address/);
    // Failed read verification does not delete or overwrite the durable reservation.
    expect(await write.head('owner.json')).not.toBeNull();
  });
});
