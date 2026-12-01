import { describe, expect, it, vi } from 'vitest';
import { ProtocolError, S3Adapter, WebDavAdapter, secureTransportFetch } from '../src/index.ts';

describe('secure adapter transport', () => {
  it('rejects insecure public endpoints before credentials or request bodies can be sent', () => {
    const fetch = vi.fn();
    expect(() => new WebDavAdapter({
      baseUrl: 'http://storage.example/dav/',
      auth: { username: 'alice', password: 'secret' },
      fetch,
    })).toThrow(ProtocolError);
    expect(() => new S3Adapter({
      endpoint: 'http://storage.example',
      bucket: 'bucket-name',
      region: 'us-east-1',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      fetch,
    })).toThrow(ProtocolError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses manual redirect policy for direct WebDAV adapter use and rejects redirect responses', async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(null, { status: 307, headers: { Location: 'http://attacker.example/' } }));
    const adapter = new WebDavAdapter({
      baseUrl: 'https://storage.example/base/',
      auth: { username: 'alice', password: 'secret' },
      fetch,
      guardCoarseEtags: false,
    });
    await expect(adapter.put('index.json', new Uint8Array([0x50, 0x52, 0x49, 0x56]))).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toContain('https://storage.example/base/');
    expect(init).toMatchObject({ method: 'PUT', redirect: 'manual', body: new Uint8Array([0x50, 0x52, 0x49, 0x56]) });
    expect(new Headers(init?.headers).get('authorization')).toBe('Basic YWxpY2U6c2VjcmV0');
  });

  it('does not classify 304 Not Modified as a redirect', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 304 }));
    const safeFetch = secureTransportFetch(fetch);
    await expect(safeFetch('https://storage.example/index.json')).resolves.toMatchObject({ status: 304 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('permits HTTP only for explicitly flagged loopback fixtures inside test runs', async () => {
    const fetch = vi.fn(async () => new Response('ok'));
    const localFetch = secureTransportFetch(fetch, true);
    await expect(localFetch('http://127.0.0.1:8080/file')).resolves.toMatchObject({ status: 200 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(() => new WebDavAdapter({ baseUrl: 'http://non-local.example/dav/', allowInsecureLocalhostForTests: true })).toThrow(ProtocolError);
  });
});
