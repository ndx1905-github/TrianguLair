/**
 * What a new device says when my read address does not answer it (reach.ts; beta.64 reports:
 * « … (no answer) » and « Rien ne répond à cette adresse » on a web app of another origin).
 */
import { describe, expect, it } from 'vitest';
import { NetworkError, ProtocolError, TimeoutError } from '@triangulair/storage';

import { addressKind, hostedWebApp, probe, readFailure, shortAddress } from './reach';

const HOSTED = 'https://cloud.example.org/index.php/apps/triangulair/hosted/abcdefghij0123456789/pub/';

describe('reach', () => {
  it('names the kind of address and its end', () => {
    expect(addressKind(HOSTED)).toBe('hosted');
    expect(addressKind('https://cloud.example.org/public.php/dav/files/AbC/')).toBe('nextcloud-link');
    expect(addressKind('https://bucket.s3.example.com/tl/')).toBe('https');
    expect(shortAddress(`${HOSTED}transfer/x.qr`)).toBe('cloud.example.org …/pub/transfer/x.qr');
  });

  it('offers the hosting Nextcloud’s own web app only from another origin', () => {
    expect(hostedWebApp(HOSTED, 'https://app.example.net')).toBe('https://cloud.example.org/index.php/apps/triangulair/web/');
    expect(hostedWebApp(HOSTED, 'https://cloud.example.org')).toBeNull();
    expect(hostedWebApp('https://cloud.example.org/public.php/dav/files/AbC/', 'https://app.example.net')).toBeNull();
    expect(hostedWebApp('https://example.org/nc/index.php/apps/triangulair/hosted/abcdefghij0123456789/pub/', 'https://app.example.net')).toBe('https://example.org/nc/index.php/apps/triangulair/web/');
  });

  it('an HTTP status, the browser’s error, and whether the server is there', async () => {
    const status = await readFailure(new ProtocolError('GET index.json: unexpected HTTP 410', { status: 410, path: 'index.json' }), HOSTED, { probe: async () => 'cors' });
    expect(status.detail).toBe('hosted cloud.example.org …/abcdefghij0123456789/pub/index.json: HTTP 410');
    expect(status.reach).toBeUndefined();
    const blocked = await readFailure(new NetworkError('Request failed: Failed to fetch', { path: 'transfer/x.qr', cause: new TypeError('Failed to fetch') }), HOSTED, { probe: async (u) => (u === `${HOSTED}transfer/x.qr` ? 'cors' : 'unreachable') });
    expect(blocked).toMatchObject({ detail: 'hosted cloud.example.org …/pub/transfer/x.qr: TypeError: Failed to fetch', reach: 'cors' });
    const away = await readFailure(new NetworkError('Request failed: Load failed', { path: 'index.json', cause: new TypeError('Load failed') }), HOSTED, { probe: async () => 'unreachable' });
    expect(away.reach).toBe('unreachable');
    const slow = await readFailure(new TimeoutError('GET index.json: no response after 120000 ms', 120_000, { path: 'index.json' }), HOSTED);
    expect(slow).toMatchObject({ reach: 'timeout', detail: 'hosted cloud.example.org …/abcdefghij0123456789/pub/index.json: no response after 120000 ms' });
  });

  it('the probe: an opaque answer is a server that answers', async () => {
    expect(await probe('https://x.example/', async () => new Response(null, { status: 200 }))).toBe('cors');
    expect(await probe('https://x.example/', async () => { throw new TypeError('Failed to fetch'); })).toBe('unreachable');
  });
});
