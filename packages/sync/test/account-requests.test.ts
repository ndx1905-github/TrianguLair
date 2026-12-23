// SPDX-License-Identifier: MPL-2.0
/** Account requests on a Nextcloud that hosts guests: sealed to the requests key, answered to the visitor's ephemeral key. */
import { beforeAll, describe, expect, it } from 'vitest';
import { ready } from '@triangulair/crypto';
import { listsReady } from '../src/lists.ts';
import { AccountRequestError, newRequestKeys, openAccountAnswer, openAccountRequest, sealAccountAnswer, sealAccountRequest } from '../src/account-requests.ts';

beforeAll(async () => {
  await ready();
  await listsReady();
});

describe('account requests', () => {
  it('only the requests key opens a request; only the ephemeral key opens the answer', () => {
    const admin = newRequestKeys();
    const eph = newRequestKeys();
    const sealed = sealAccountRequest({ v: 1, pseudo: ' Zoé ', message: 'Hello\nfrom the map', eph: eph.public, at: '2026-12-23' }, admin.public);
    expect(sealed).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(openAccountRequest(sealed, admin.secret)).toEqual({ v: 1, pseudo: 'Zoé', message: 'Hello\nfrom the map', eph: eph.public, at: '2026-12-23' });
    expect(() => openAccountRequest(sealed, newRequestKeys().secret)).toThrow(AccountRequestError);
    const token = 'A'.repeat(43);
    const answer = sealAccountAnswer(token, eph.public);
    expect(openAccountAnswer(answer, eph.secret)).toEqual({ token });
    expect(() => openAccountAnswer(answer, admin.secret)).toThrow(/notForMe/);
  });

  it('refuses a request without a pseudonym, a bad key or an over-long one; a bad token', () => {
    const admin = newRequestKeys();
    const eph = newRequestKeys();
    expect(() => sealAccountRequest({ v: 1, pseudo: '  ', eph: eph.public, at: '2026-12-23' }, admin.public)).toThrow(/invalid/);
    expect(() => sealAccountRequest({ v: 1, pseudo: 'Z', eph: 'nope', at: '2026-12-23' }, admin.public)).toThrow(/invalid/);
    // Over-long fields are cut, not refused: the sealed request stays small.
    const big = sealAccountRequest({ v: 1, pseudo: 'x'.repeat(500), message: 'y'.repeat(5000), eph: eph.public, at: '2026-12-23' }, admin.public);
    const r = openAccountRequest(big, admin.secret);
    expect(r.pseudo).toHaveLength(60);
    expect(r.message).toHaveLength(500);
    expect(() => sealAccountAnswer('short', eph.public)).toThrow(/invalid/);
  });

  it('a request from a community map names it (sealed); the answer can carry an admission ticket of that map', () => {
    const admin = newRequestKeys();
    const eph = newRequestKeys();
    const map = `community:${'M'.repeat(22)}`;
    const sealed = sealAccountRequest({ v: 1, pseudo: 'Zoé', eph: eph.public, at: '2026-12-23', map }, admin.public);
    expect(openAccountRequest(sealed, admin.secret).map).toBe(map);
    expect(() => sealAccountRequest({ v: 1, pseudo: 'Zoé', eph: eph.public, at: '2026-12-23', map: 'elsewhere' }, admin.public)).toThrow(/invalid/);
    const token = 'B'.repeat(40);
    const adm = 'T'.repeat(43);
    const answer = sealAccountAnswer(token, eph.public, { map, adm });
    // The server's size cap of a stored answer (AccountRequestService::MAX_ANSWER).
    expect(answer.length).toBeLessThanOrEqual(700);
    expect(openAccountAnswer(answer, eph.secret)).toEqual({ token, map, adm });
    expect(() => sealAccountAnswer(token, eph.public, { map, adm: 'short' })).toThrow(/invalid/);
  });
});
