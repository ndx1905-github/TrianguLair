/**
 * A friend's server translating that friend's comments (ownerServer.ts): only for the comments that
 * friend wrote, never mine or a third party's; the request; the server's refusals.
 */
import { describe, expect, it, vi } from 'vitest';
import type { TranslateShare } from '@triangulair/sync';

import { OwnerServerError, ownerServerProvider, ownerServerTranslate, problemOf } from './ownerServer';
import { pickProvider, type TranslationProvider } from './provider';

const LEA = 'ed25519:lea';
const SAM = 'ed25519:sam';
const ME = 'ed25519:me';
const SHARE: TranslateShare = { url: 'https://cloud.lea.example/index.php/apps/triangulair/translate', token: 'T'.repeat(43) };
const shareOf = (o: string) => (o === LEA ? SHARE : null);
const ok = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

describe('owner server provider: whose comments', () => {
  const p = ownerServerProvider({ me: ME, shareOf });
  it('only for a comment written by the friend whose server it is', () => {
    expect(p.canTranslate({ text: 'Très bon', source: 'fr', target: 'en', author: LEA })).toBe(true);
    // A third party (Sam shares no server, or Léa forwarded Sam's comment): never Léa's server.
    expect(p.canTranslate({ text: 'Very good', source: 'en', target: 'fr', author: SAM })).toBe(false);
    // My own comments go to nobody's server.
    expect(p.canTranslate({ text: 'Mon avis', source: 'fr', target: 'en', author: ME })).toBe(false);
    // Nothing to translate.
    expect(p.canTranslate({ text: 'Très bon', source: 'fr', target: 'fr-CA', author: LEA })).toBe(false);
    expect(p.canTranslate({ text: '  ', target: 'en', author: LEA })).toBe(false);
  });

  it('comes after an on-device translator, and is picked when there is none', () => {
    const onDevice: TranslationProvider = { id: 'on-device', canTranslate: () => true, translate: async () => ({ text: 'x', via: { kind: 'on-device' } }) };
    const c = { text: 'Très bon', source: 'fr', target: 'en', author: LEA };
    expect(pickProvider([onDevice, p], c)?.id).toBe('on-device');
    expect(pickProvider([p], c)?.id).toBe('owner-server');
    expect(pickProvider([p], { ...c, author: SAM })).toBeNull();
  });

  it('translates through the friend\'s endpoint and says by whom', async () => {
    const fetch = ok({ text: ' Very good ' });
    const r = await ownerServerProvider({ me: ME, shareOf, fetch }).translate({ text: 'Très bon', source: 'fr', target: 'en', author: LEA });
    expect(r).toEqual({ text: 'Very good', via: { kind: 'owner-server', owner: LEA } });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SHARE.url);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect((init.headers as Record<string, string>)['X-TrianguLair-Token']).toBe(SHARE.token);
    expect(JSON.parse(init.body as string)).toEqual({ text: 'Très bon', target: 'en', source: 'fr' });
  });

  it('refuses to send a third party\'s comment even if asked directly', async () => {
    const fetch = ok({ text: 'x' });
    await expect(ownerServerProvider({ me: ME, shareOf, fetch }).translate({ text: 'Hi', source: 'en', target: 'fr', author: SAM })).rejects.toBeInstanceOf(OwnerServerError);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('owner server: errors', () => {
  it.each([
    [401, 'unauthorized'],
    [403, 'off'],
    [413, 'tooLong'],
    [429, 'limit'],
    [502, 'unavailable'],
    [503, 'unavailable'],
    [504, 'timeout'],
    [500, 'http'],
  ] as const)('HTTP %i → %s', async (status, problem) => {
    expect(problemOf(status)).toBe(problem);
    await expect(ownerServerTranslate(SHARE, 'a', 'en', 'fr', { fetch: ok({ error: 'x' }, status) })).rejects.toMatchObject({ problem, status });
  });

  it('an empty or malformed answer, an unreachable server, a timeout', async () => {
    await expect(ownerServerTranslate(SHARE, 'a', 'en', null, { fetch: ok({ text: '' }) })).rejects.toMatchObject({ problem: 'empty' });
    await expect(ownerServerTranslate(SHARE, 'a', 'en', null, { fetch: vi.fn(async () => new Response('not json')) })).rejects.toMatchObject({ problem: 'http' });
    await expect(ownerServerTranslate(SHARE, 'a', 'en', null, { fetch: vi.fn(async () => Promise.reject(new TypeError('network'))) })).rejects.toMatchObject({ problem: 'unreachable' });
    const hang = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))));
    await expect(ownerServerTranslate(SHARE, 'a', 'en', null, { fetch: hang, timeoutMs: 10 })).rejects.toMatchObject({ problem: 'timeout' });
  });
});
