import { describe, expect, it } from 'vitest';

import { planOpen, type Setup } from './plan';

const b64 = (bytes: number[]) => Buffer.from(Uint8Array.from(bytes)).toString('base64url');
const fill = (n: number) => Array.from({ length: n }, () => 7);
const INVITATION = b64([0x49, 5, ...fill(80)]);
const RETURN = b64([0x52, 4, ...fill(120)]);
const LIST = b64([1, 1, ...fill(80)]);
const DEVICE = b64([1, ...fill(16), ...new TextEncoder().encode('https://friends.example.net/pub/')]);
const REQUEST = b64([2, ...fill(16), ...fill(90)]);

const READY: Setup = { kind: 'ready' };
const NONE: Setup = { kind: 'none' };
const ONBOARDING: Setup = { kind: 'onboarding', step: 'kit' };

describe('planOpen: each kind goes to its screen', () => {
  it('invitation → "You received an invitation", in memory', () => {
    expect(planOpen(`Hi! https://other.example.net/i#${INVITATION}`, READY)).toEqual({ do: 'go', href: '/invite/received', pending: `https://example.org/i#${INVITATION}` });
  });

  it('answer → opened by the contacts service', () => {
    expect(planOpen(`https://example.org/r#${RETURN}`, READY)).toEqual({ do: 'answer', link: `https://example.org/r#${RETURN}` });
  });

  it('list → Follow a list (which waits for a tap before downloading)', () => {
    expect(planOpen(`https://example.org/l#${LIST}`, READY)).toEqual({ do: 'go', href: '/lists/follow', pending: `https://example.org/l#${LIST}` });
  });

  it('public page and public lists file → the public page', () => {
    const file = 'https://cloud.example.net/pub/public/lists.geojson';
    expect(planOpen(file, READY)).toEqual({ do: 'viewer', fileUrl: file });
    expect(planOpen(file, NONE)).toEqual({ do: 'viewer', fileUrl: file });
  });

  it('device link: joins on a device without identity; explained on one that has it', () => {
    const link = `https://app.example.net/d#${DEVICE}`;
    expect(planOpen(link, NONE)).toEqual({ do: 'go', href: '/welcome/device?way=link', pending: link });
    expect(planOpen(link, READY)).toEqual({ do: 'notice', notice: { kind: 'device-here' } });
    expect(planOpen(link, ONBOARDING)).toEqual({ do: 'notice', notice: { kind: 'device-here' } });
  });

  it('the new device answer goes to the waiting "Add a device" screen', () => {
    const link = `https://app.example.net/d#${REQUEST}`;
    expect(planOpen(link, READY)).toEqual({ do: 'device-request', text: link });
    expect(planOpen(link, NONE)).toEqual({ do: 'notice', notice: { kind: 'device-request-lost' } });
  });

  it('device QR codes', () => {
    expect(planOpen('TLDA1:abc', READY)).toEqual({ do: 'go', href: '/devices/add?way=qr', pending: 'TLDA1:abc' });
    expect(planOpen('TLDA1:abc', NONE)).toEqual({ do: 'notice', notice: { kind: 'device-offer-here' } });
    expect(planOpen('TLDB1:abc', READY)).toEqual({ do: 'notice', notice: { kind: 'device-reply' } });
  });
});

describe('planOpen: before the first launch is over', () => {
  it('keeps an invitation for after the first launch', () => {
    expect(planOpen(`https://example.org/i#${INVITATION}`, NONE)).toEqual({ do: 'keep-invitation', link: `https://example.org/i#${INVITATION}`, href: '/welcome/invitation' });
    expect(planOpen(`https://example.org/i#${INVITATION}`, ONBOARDING)).toEqual({ do: 'keep-invitation', link: `https://example.org/i#${INVITATION}`, href: '/welcome/kit' });
  });

  it('asks to set up first for an answer or a list', () => {
    expect(planOpen(`https://example.org/r#${RETURN}`, NONE)).toEqual({ do: 'notice', notice: { kind: 'setup-first', link: 'return' } });
    expect(planOpen(`https://example.org/l#${LIST}`, ONBOARDING)).toEqual({ do: 'notice', notice: { kind: 'setup-first', link: 'list' } });
  });
});

describe('planOpen: wrong kind in a field routes instead of failing', () => {
  it('a list link pasted where an invitation goes → Follow a list', () => {
    expect(planOpen(`Here is the invitation: https://example.org/l#${LIST}`, READY)).toMatchObject({ do: 'go', href: '/lists/follow' });
  });

  it('a device link pasted in Friends → adding a device (explained here, joined on the new device)', () => {
    expect(planOpen(`https://example.org/d#${DEVICE}`, READY)).toEqual({ do: 'notice', notice: { kind: 'device-here' } });
    expect(planOpen(`https://example.org/d#${REQUEST}`, READY)).toMatchObject({ do: 'device-request' });
  });

  it('an invitation sent under /r# still opens as an invitation', () => {
    expect(planOpen(`https://example.org/r#${INVITATION}`, READY)).toMatchObject({ do: 'go', href: '/invite/received' });
  });

  it('only text without any TrianguLair link is an error', () => {
    expect(planOpen('hello', READY)).toEqual({ do: 'notice', notice: { kind: 'no-link' } });
    expect(planOpen('https://example.org/page', NONE)).toEqual({ do: 'notice', notice: { kind: 'no-link' } });
  });
  it('keeps the sender\'s name hint with an invitation or an answer', () => {
    expect(planOpen(`Hi! https://example.org/i#${INVITATION}~L%C3%A9a`, READY)).toEqual({ do: 'go', href: '/invite/received', pending: `https://example.org/i#${INVITATION}~L%C3%A9a` });
    expect(planOpen(`https://example.org/i#${INVITATION}~Sam`, NONE)).toMatchObject({ do: 'keep-invitation', link: `https://example.org/i#${INVITATION}~Sam` });
  });
});

describe('planOpen: a community map link without an identity (0.9.0-beta.48)', () => {
  const MAP = b64([1, 1, ...fill(100)]);
  const JOIN = b64([1, 2, ...fill(100)]);
  it('a browser shows the public, read-only page of the map', () => {
    expect(planOpen(`https://example.org/c#${MAP}`, NONE, { web: true })).toEqual({ do: 'community-page', fragment: MAP });
  });
  it('"Contribute" starts the first launch and keeps the link for afterwards', () => {
    expect(planOpen(`https://example.org/c#${MAP}`, NONE, { web: true, contribute: true })).toEqual({ do: 'keep-community', link: `https://example.org/c#${MAP}`, href: '/welcome' });
    expect(planOpen(`https://example.org/c#${MAP}`, ONBOARDING, { web: true, contribute: true })).toEqual({ do: 'keep-community', link: `https://example.org/c#${MAP}`, href: '/welcome/kit' });
  });
  it('a join request, or a phone, still asks to set up first; with an identity, the preview', () => {
    expect(planOpen(`https://example.org/c#${JOIN}`, NONE, { web: true })).toEqual({ do: 'notice', notice: { kind: 'setup-first', link: 'community' } });
    expect(planOpen(`https://example.org/c#${MAP}`, NONE)).toEqual({ do: 'notice', notice: { kind: 'setup-first', link: 'community' } });
    expect(planOpen(`https://example.org/c#${MAP}`, READY, { web: true })).toEqual({ do: 'go', href: '/community/open', pending: `https://example.org/c#${MAP}` });
  });
});
