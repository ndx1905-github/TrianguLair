import { describe, expect, it, vi } from 'vitest';

import { writeAdapter } from './adapters';
import { parseConfig, type StorageConfig } from './config';
import { parseStorageState } from './state';

const webdav = (url = 'https://cloud.example/nc/remote.php/dav/files/a/TrianguLair/'): StorageConfig => ({
  kind: 'webdav', flavor: 'generic', url, username: 'alice', password: 'secret',
  readUrl: 'https://cloud.example/public/TrianguLair/', conditionalWrites: true,
});

describe('secure private transport', () => {
  it('refuses insecure saved endpoints before calling fetch and retains them for correction', async () => {
    const old = { ...webdav('http://nas.local/dav/'), readUrl: 'https://read.example/p/' };
    const saved = parseConfig(old);
    expect(saved).toEqual(old);
    expect(parseStorageState(JSON.stringify({
      version: 1, current: old, connectedAt: 1, previous: [], pendingMove: null,
    })).current).toEqual(old);
    const fetch = vi.fn();
    expect(() => writeAdapter(saved, { fetch })).toThrow(/reconnect using HTTPS/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses the configured HTTPS path and rejects redirect responses without following them', async () => {
    const fetch = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => new Response(null, { status: 307, headers: { Location: 'http://attacker.example/dav/' } }));
    const adapter = writeAdapter(webdav(), { fetch });
    await expect(adapter.head('index.json')).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(new URL(String(url)).origin + new URL(String(url)).pathname).toBe('https://cloud.example/nc/remote.php/dav/files/a/TrianguLair/index.json');
    expect(init).toMatchObject({ redirect: 'manual' });
  });

  it('refuses default native fetch before sending when no-follow cannot be guaranteed', async () => {
    const oldFetch = globalThis.fetch;
    const spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
    try {
      await expect(writeAdapter(webdav()).head('index.json')).rejects.toThrow(/no request was sent/);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});
