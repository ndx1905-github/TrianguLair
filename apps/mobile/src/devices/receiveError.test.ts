/**
 * What the new device says when it cannot take its package (beta.63 report: a hosted guest's new
 * device only said « it doesn't work »), and the reason a failed publication gives (« unreachable,
 * HTTP 500 » instead of « unreachable »).
 */
import { describe, expect, it } from 'vitest';
import { ready } from '@triangulair/crypto';
import { NetworkError, ProtocolError, type StorageAdapter } from '@triangulair/storage';

import { problemText } from '../sync/controller';
import { encodeReply } from './channel';
import { QrReceiver, receiveError } from './sessions';

await ready();

describe('the new device says why', () => {
  it('maps errors to precise reasons', () => {
    expect(receiveError(new NetworkError('GET x: HTTP 500', { status: 500 }))).toEqual({ error: 'unreadable', detail: 'HTTP 500' });
    expect(receiveError(new NetworkError('Request failed'))).toEqual({ error: 'unreadable', detail: 'no answer' });
    expect(receiveError(new ProtocolError('GET x: unexpected HTTP 410', { status: 410 }))).toEqual({ error: 'unreadable', detail: 'HTTP 410' });
    expect(receiveError(new Error('another address'))).toEqual({ error: 'other-address' });
    expect(receiveError(new Error('decrypt'))).toEqual({ error: 'not-for-me' });
  });

  it('the answer code scanned, the storage answering 500: « unreadable (HTTP 500) », and another try works', async () => {
    const failing = { get: async () => { throw new NetworkError('GET transfer/x.qr: HTTP 500', { status: 500, path: 'transfer/AAAAAAAAAAAAAAAAAAAAAA.qr' }); } } as unknown as StorageAdapter;
    const r = new QrReceiver({ readAdapter: () => failing, writeAdapter: () => failing }, 'laptop');
    const reply = encodeReply({ slot: 'AAAAAAAAAAAAAAAAAAAAAA', ephemeral: new Uint8Array(32).fill(9), location: 'https://host.example/index.php/apps/triangulair/hosted/abcdefghij0123456789/pub/' });
    await r.scanned(reply);
    expect(r.state).toMatchObject({ phase: 'showing', error: 'unreadable', detail: 'hosted host.example …/pub/transfer/AAAAAAAAAAAAAAAAAAAAAA.qr: HTTP 500' });
    await r.scanned('nonsense');
    expect(r.state).toMatchObject({ phase: 'showing', error: 'bad-code' });
    expect(r.state).not.toHaveProperty('detail');
    expect(r.state).not.toHaveProperty('reach');
  });

  it('a failed publication gives the HTTP status and the hosted storage reason', () => {
    expect(problemText({ kind: 'unreachable', detail: '[publish] NetworkError: PUT packs/a.bin: HTTP 500' })).toBe('unreachable, HTTP 500');
    expect(problemText({ kind: 'unreachable', detail: '[publish] NetworkError: PUT packs/a.bin: HTTP 503 (busy)' })).toBe('unreachable, HTTP 503 busy');
    expect(problemText({ kind: 'offline', detail: 'TypeError: fetch failed' })).toBe('offline');
  });
});
