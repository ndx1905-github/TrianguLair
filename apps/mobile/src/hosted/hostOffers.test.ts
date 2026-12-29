/**
 * A space offered to friends I already have (hostOffers.ts): who « À tous mes amis sans stockage »
 * reaches, what the friend's app does (no storage → applied by itself; a storage → asked, never
 * moved without consent), expiry, and the offers the host takes down.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { clearSettings } from '../data/deviceSettings';
import { acceptedOffers, friendsToHost, handledTokens, hasLiveOffer, isHostedOn, markHandled, markOfferAccepted, offerView, myOffers, offerAction, offerExpiry, OFFER_DAYS, saveMyOffers, saveWaiting, staleOffers, waitingOffers, type MyOffers } from './hostOffers';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const host = (token: string) => ({ server: 'https://cloud.example/nc', token });
const offer = (token: string, expires = offerExpiry(NOW)) => ({ host: host(token), expires });

beforeEach(() => clearSettings());

describe('the host', () => {
  it('offers last 30 days', () => {
    expect(OFFER_DAYS).toBe(30);
    expect(offerExpiry(NOW) - NOW).toBe(30 * 86_400_000);
  });

  it('« À tous mes amis sans stockage »: friends without storage, without a live offer', () => {
    const offers: MyOffers = { 'ed25519:b': offer('B'.repeat(43)), 'ed25519:c': offer('C'.repeat(43), NOW - 1) };
    const contacts = [
      { owner: 'ed25519:a', checkable: false },
      { owner: 'ed25519:b', checkable: false },
      { owner: 'ed25519:c', checkable: false },
      { owner: 'ed25519:d', checkable: true },
    ];
    expect(friendsToHost(contacts, offers, NOW)).toEqual(['ed25519:a', 'ed25519:c']);
    expect(hasLiveOffer(offers, 'ed25519:b', NOW)).toBe(true);
    expect(hasLiveOffer(offers, 'ed25519:c', NOW)).toBe(false);
  });

  it('takes down expired offers, those of former friends, and those a friend without storage took', () => {
    const offers: MyOffers = { a: offer('A'.repeat(43)), b: offer('B'.repeat(43)), c: offer('C'.repeat(43), NOW - 1), gone: offer('G'.repeat(43)), d: offer('D'.repeat(43)) };
    const contacts = [
      { owner: 'a', checkable: false },
      { owner: 'b', checkable: true },
      { owner: 'c', checkable: false },
      { owner: 'd', checkable: true },
    ];
    // b had no storage when offered and now publishes: taken. d had one: still theirs to answer.
    expect(staleOffers(offers, contacts, NOW, { a: true, b: true, d: false }).sort()).toEqual(['b', 'c', 'gone']);
  });

  it('a friend page says « Offert » while waiting, « Accepté » once their address is a space on my server', () => {
    const SPACE = 'https://cloud.example/nc/index.php/apps/triangulair/hosted/abcdefghij0123456789/pub/';
    expect(isHostedOn('https://cloud.example/nc', SPACE)).toBe(true);
    expect(isHostedOn('https://cloud.example/nc/', SPACE)).toBe(true);
    expect(isHostedOn('https://other.example', SPACE)).toBe(false);
    expect(isHostedOn('https://cloud.example/nc', 'https://cloud.example/nc/index.php/apps/triangulair/hosted/abcdefghij0123456789/pub/x/')).toBe(false);
    expect(isHostedOn('https://cloud.example/nc', undefined)).toBe(false);
    const offers: MyOffers = { f: offer('F'.repeat(43)) };
    const base = { owner: 'f', offers, accepted: {}, storageless: true, now: NOW };
    // The reported case: they took it, but my app had not learnt their address: « Offert ».
    expect(offerView({ ...base, checkable: false })).toBe('sent');
    expect(offerView({ ...base, checkable: true, location: SPACE })).toBe('accepted');
    // They connected a storage of their own instead: still theirs to answer.
    expect(offerView({ ...base, checkable: true, location: 'https://elsewhere.example/tl/' })).toBe('sentAsk');
    // Already on my server when I offered (a hosted friend invitation): another offer, still theirs to choose.
    expect(offerView({ ...base, storageless: false, checkable: true, location: SPACE })).toBe('sentAsk');
    // The offer taken down (taken): « Accepté » stays while they are on my server, not after they leave.
    markOfferAccepted('f', 'https://cloud.example/nc');
    expect(offerView({ ...base, offers: {}, accepted: acceptedOffers(), checkable: true, location: SPACE })).toBe('accepted');
    expect(offerView({ ...base, offers: {}, accepted: acceptedOffers(), checkable: true, location: 'https://elsewhere.example/tl/' })).toBe('none');
    expect(offerView({ ...base, offers: {}, checkable: false })).toBe('none');
  });

  it('keeps its offers on this device', () => {
    saveMyOffers({ a: offer('A'.repeat(43)) });
    expect(myOffers()['a']?.host.token).toBe('A'.repeat(43));
  });
});

describe('the friend', () => {
  it('without storage: applied by itself', () => {
    expect(offerAction({ offer: offer('A'.repeat(43)), handled: [], hasStorage: false, now: NOW })).toBe('apply');
  });

  it('with a storage: asked (« À traiter »), never moved without consent', () => {
    expect(offerAction({ offer: offer('A'.repeat(43)), handled: [], hasStorage: true, now: NOW })).toBe('ask');
  });

  it('expired or already handled (applied, accepted, ignored): nothing', () => {
    expect(offerAction({ offer: offer('A'.repeat(43), NOW - 1), handled: [], hasStorage: false, now: NOW })).toBe('none');
    markHandled('A'.repeat(43));
    expect(handledTokens().includes('A'.repeat(43))).toBe(true);
    expect(offerAction({ offer: offer('A'.repeat(43)), handled: handledTokens(), hasStorage: true, now: NOW })).toBe('none');
  });

  it('the offers waiting for an answer are kept on this device', () => {
    saveWaiting({ 'ed25519:dom': offer('A'.repeat(43)) });
    expect(Object.keys(waitingOffers())).toEqual(['ed25519:dom']);
  });
});
