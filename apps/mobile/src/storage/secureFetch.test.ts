import { describe, expect, it, vi } from 'vitest';

import type { FetchLike } from '@triangulair/storage';
import { createNativeSecureFetch, selectPlatformFetch, secureInjectedFetch } from './secureFetchPolicy';

describe('platform secure fetch selection', () => {
  it('selects browser fetch only for web and Expo fetch for native platforms', () => {
    const browser = vi.fn(async () => new Response('web')) as unknown as FetchLike;
    const expo = vi.fn(async () => new Response('native')) as unknown as FetchLike;
    expect(selectPlatformFetch('web', browser, expo)).toBe(browser);
    expect(selectPlatformFetch('android', browser, expo)).toBe(expo);
    expect(selectPlatformFetch('ios', browser, expo)).toBe(expo);
  });

  it('preserves arbitrary DAV methods, headers and binary body while enforcing no-follow', async () => {
    const spy = vi.fn(async () => new Response('ok'));
    const transport = secureInjectedFetch(spy as unknown as FetchLike);
    const bytes = new Uint8Array([0, 0xff, 0x41]);
    await transport('https://dav.example/remote.php/dav/path/', {
      method: 'PROPFIND',
      headers: { Depth: '1', Authorization: 'Basic secret', 'Content-Type': 'application/xml' },
      body: '<d:propfind/>',
    });
    await transport('https://dav.example/path/file', { method: 'PUT', headers: { Authorization: 'Basic secret' }, body: bytes });
    expect(spy).toHaveBeenNthCalledWith(1, 'https://dav.example/remote.php/dav/path/', expect.objectContaining({
      method: 'PROPFIND', redirect: 'manual',
      headers: { Depth: '1', Authorization: 'Basic secret', 'Content-Type': 'application/xml' },
      body: '<d:propfind/>',
    }));
    expect(spy).toHaveBeenNthCalledWith(2, 'https://dav.example/path/file', expect.objectContaining({
      method: 'PUT', redirect: 'manual', body: bytes,
    }));
  });

  it('uses the Expo-selected native implementation with explicit no-follow for native requests', async () => {
    const expoFetch = vi.fn(async () => new Response(null, { status: 304 }));
    const nativeTransport = createNativeSecureFetch(expoFetch as unknown as FetchLike);
    await expect(nativeTransport('https://dav.example/index.json', { method: 'HEAD' })).resolves.toMatchObject({ status: 304 });
    expect(expoFetch).toHaveBeenCalledWith('https://dav.example/index.json', expect.objectContaining({
      method: 'HEAD',
      redirect: 'manual',
    }));
  });
});
