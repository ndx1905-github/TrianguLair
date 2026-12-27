import { beforeEach, describe, expect, it } from 'vitest';

import { clearSettings, setSetting } from '../data/deviceSettings';
import { ACCOUNT_JOINED_KEY, dismissEmptyOffer, emptyOffer, emptyOfferDismissed, invitedAccount, joinedAccount, markInvited, markJoined, onEmptyOfferDismissed, passSettled, type EmptyOfferInput } from './emptyOffer';

const base: EmptyOfferInput = { myPlaces: 0, joined: false, accountExisting: false, storageConnected: false, firstPassDone: false };
const status = { state: 'idle', failingSince: null, problem: null };

describe('empty-account offer (import, example places)', () => {
  it('is offered to a genuinely new, empty account', () => {
    expect(emptyOffer(base)).toBe('offer');
    expect(emptyOffer({ ...base, storageConnected: true, firstPassDone: true })).toBe('offer');
  });

  it('waits for the first sync pass when a storage is connected', () => {
    expect(emptyOffer({ ...base, storageConnected: true })).toBe('loading');
  });

  it('is never offered once I have places', () => {
    for (const joined of [false, true]) expect(emptyOffer({ ...base, myPlaces: 3, joined, storageConnected: true })).toBe('none');
  });

  it('a device that joined an existing account: loading while the places come, then never the offer', () => {
    expect(emptyOffer({ ...base, joined: true, storageConnected: true })).toBe('loading');
    expect(emptyOffer({ ...base, joined: true, storageConnected: true, firstPassDone: true })).toBe('none');
    expect(emptyOffer({ ...base, joined: true })).toBe('none');
  });

  it('a storage holding data of another device of mine: never the offer', () => {
    expect(emptyOffer({ ...base, accountExisting: true, storageConnected: true })).toBe('loading');
    expect(emptyOffer({ ...base, accountExisting: true, storageConnected: true, firstPassDone: true })).toBe('none');
  });

  it('the first pass is settled when it finished, failed or cannot run', () => {
    expect(passSettled(null)).toBe(false);
    expect(passSettled({ lastPassAt: null, status })).toBe(false);
    expect(passSettled({ lastPassAt: 1, status })).toBe(true);
    expect(passSettled({ lastPassAt: null, status: { ...status, state: 'offline' } })).toBe(true);
    expect(passSettled({ lastPassAt: null, status: { ...status, failingSince: 5 } })).toBe(true);
  });
});

describe('joined mark', () => {
  beforeEach(() => clearSettings());

  it('counts only for the identity that joined', () => {
    expect(joinedAccount('ed25519:a')).toBe(false);
    markJoined('ed25519:a');
    expect(joinedAccount('ed25519:a')).toBe(true);
    expect(joinedAccount('ed25519:b')).toBe(false);
    expect(joinedAccount(null)).toBe(false);
    setSetting(ACCOUNT_JOINED_KEY, '1');
    expect(joinedAccount('ed25519:a')).toBe(false);
  });
});

describe('invited, or put away', () => {
  beforeEach(() => clearSettings());

  it('someone who came in through an invitation never gets the offer, not even while loading', () => {
    expect(emptyOffer({ ...base, invited: true })).toBe('none');
    expect(emptyOffer({ ...base, invited: true, storageConnected: true })).toBe('none');
  });

  it('"Later" puts it away for good', () => {
    expect(emptyOffer({ ...base, dismissed: true })).toBe('none');
    let n = 0;
    const off = onEmptyOfferDismissed(() => n++);
    expect(emptyOfferDismissed('ed25519:a')).toBe(false);
    dismissEmptyOffer('ed25519:a');
    expect(emptyOfferDismissed('ed25519:a')).toBe(true);
    expect(emptyOfferDismissed('ed25519:b')).toBe(false);
    expect(n).toBe(1);
    off();
  });

  it('a mark made before the identity existed binds to the first identity that reads it', () => {
    markInvited();
    expect(invitedAccount(null)).toBe(false);
    expect(invitedAccount('ed25519:a')).toBe(true);
    expect(invitedAccount('ed25519:b')).toBe(false);
    markInvited('ed25519:b');
    expect(invitedAccount('ed25519:b')).toBe(true);
  });
});
