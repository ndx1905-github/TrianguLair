import { describe, expect, it } from 'vitest';
import type { ClosureSignal } from '@triangulair/osm';

import { existenceOf, isDoubtful, needsVisit } from './existence';

const linked = { osmType: 'node' as const, kind: 'place' as const, status: 'open' as const };
const mine = { osmType: null, kind: 'place' as const, status: 'open' as const };
const sig = (code: ClosureSignal['code'], at = '2026-11-01T00:00:00.000Z') => ({ code, observedAt: at }) as ClosureSignal;
const DEC = Date.parse('2026-12-01T00:00:00.000Z');
const OCT = Date.parse('2026-10-01T00:00:00.000Z');

describe('existence of a place', () => {
  it('linked, no sign of a closure: exists', () => {
    expect(existenceOf({ place: linked })).toEqual({ kind: 'exists' });
    // A soft sign (a new name) is no closure.
    expect(existenceOf({ place: { ...linked, status: 'maybe_closed' }, signals: [sig('name_changed')] })).toEqual({ kind: 'exists' });
  });

  it('closed or gone: a lifecycle prefix, the object deleted, or confirmed closed', () => {
    expect(existenceOf({ place: { ...linked, status: 'maybe_closed' }, signals: [sig('lifecycle_prefix')] })).toEqual({ kind: 'closed', confirmed: false });
    expect(existenceOf({ place: { ...linked, status: 'maybe_closed' }, signals: [sig('deleted')] })).toEqual({ kind: 'closed', confirmed: false });
    expect(existenceOf({ place: { ...linked, status: 'closed' } })).toEqual({ kind: 'closed', confirmed: true });
  });

  it('not linked: to check only when the review found nothing and I did not set it aside; else nothing to say', () => {
    expect(existenceOf({ place: mine, notFound: true })).toEqual({ kind: 'unverified' });
    // "Not on OpenStreetMap" / personal place, or kept as my point: never.
    expect(existenceOf({ place: { ...mine, osmAbsentAt: 5 } })).toBeNull();
    expect(existenceOf({ place: { ...mine, osmAbsentAt: 5 }, notFound: true })).toBeNull();
    expect(existenceOf({ place: mine, notFound: true, kept: true })).toBeNull();
    // A public place not on OpenStreetMap (decided): "Not on OpenStreetMap", never to check, not in doubt.
    expect(existenceOf({ place: { ...mine, osmAbsentAt: 5, personal: false } })).toEqual({ kind: 'notOnOsm' });
    expect(existenceOf({ place: { ...mine, osmAbsentAt: 5, personal: false, seenOpenAt: 9 }, notFound: true })).toEqual({ kind: 'notOnOsm' });
    expect(needsVisit(existenceOf({ place: { ...mine, osmAbsentAt: 5, personal: false } }))).toBe(false);
    expect(isDoubtful({ place: { ...mine, osmAbsentAt: 5, personal: false } })).toBe(false);
    // Personal (decided, or legacy osmAbsentAt alone): nothing.
    expect(existenceOf({ place: { ...mine, osmAbsentAt: 5, personal: true }, notFound: true })).toBeNull();
    expect(existenceOf({ place: mine })).toBeNull();
    expect(existenceOf({ place: { ...mine, kind: 'zone' }, notFound: true })).toBeNull();
  });

  it('seen open on site (mine or a friend’s, the latest) wins, unless a sign came after it or it is confirmed closed', () => {
    expect(existenceOf({ place: { ...mine, seenOpenAt: OCT }, notFound: true, friendsSeenAt: DEC })).toEqual({ kind: 'seen', at: DEC });
    expect(existenceOf({ place: { ...linked, status: 'maybe_closed', seenOpenAt: DEC }, signals: [sig('deleted')] })).toEqual({ kind: 'seen', at: DEC });
    expect(existenceOf({ place: { ...linked, status: 'maybe_closed', seenOpenAt: OCT }, signals: [sig('deleted')] })!.kind).toBe('closed');
    expect(existenceOf({ place: { ...linked, status: 'closed', seenOpenAt: DEC } })!.kind).toBe('closed');
  });

  it('"To check on site": closed or gone not confirmed, or not found and not seen', () => {
    expect(needsVisit({ kind: 'closed', confirmed: false })).toBe(true);
    expect(needsVisit({ kind: 'unverified' })).toBe(true);
    expect(needsVisit({ kind: 'closed', confirmed: true })).toBe(false);
    expect(needsVisit({ kind: 'seen', at: 1 })).toBe(false);
    expect(needsVisit({ kind: 'exists' })).toBe(false);
    expect(needsVisit(null)).toBe(false);
  });

  it('temporarily closed (works, hours off, an opening date ahead), with the reopening date; acknowledged signs still describe it', () => {
    const temp = { ...sig('temporarily_closed'), data: { reason: 'opening_date', reopening: '2027-06-15' } } as ClosureSignal;
    expect(existenceOf({ place: { ...linked, status: 'maybe_closed' }, signals: [temp] })).toEqual({ kind: 'temporarilyClosed', reopening: '2027-06-15' });
    expect(existenceOf({ place: { ...linked, status: 'maybe_closed' }, signals: [sig('opening_hours_off')] })).toEqual({ kind: 'temporarilyClosed', reopening: null });
    // "Got it": the status is open again, the sign is kept, marked.
    expect(existenceOf({ place: linked, signals: [{ ...temp, acknowledged: true }] })).toEqual({ kind: 'temporarilyClosed', reopening: '2027-06-15' });
    expect(existenceOf({ place: linked, signals: [{ ...sig('lifecycle_prefix'), acknowledged: true }] })).toEqual({ kind: 'closed', confirmed: false });
    // Gone for good wins over temporary; "I saw it open" afterwards wins over both.
    expect(existenceOf({ place: { ...linked, status: 'maybe_closed' }, signals: [temp, sig('deleted')] })!.kind).toBe('closed');
    expect(existenceOf({ place: { ...linked, seenOpenAt: DEC }, signals: [{ ...temp, acknowledged: true }] })).toEqual({ kind: 'seen', at: DEC });
    expect(needsVisit({ kind: 'temporarilyClosed', reopening: null })).toBe(false);
  });
});

describe('"I saw it open" only when in doubt', () => {
  it('a linked place that exists: no doubt, even once seen open; closed, temporarily closed, to check or not on OSM: in doubt', () => {
    expect(isDoubtful({ place: linked })).toBe(false);
    expect(isDoubtful({ place: { ...linked, seenOpenAt: DEC } })).toBe(false);
    expect(isDoubtful({ place: linked, friendsSeenAt: DEC })).toBe(false);
    expect(isDoubtful({ place: { ...linked, status: 'closed' as const } })).toBe(true);
    expect(isDoubtful({ place: { ...linked, status: 'maybe_closed' as const, seenOpenAt: DEC }, signals: [sig('temporarily_closed')] })).toBe(true);
    // Not linked: in doubt only when the review found nothing for it.
    expect(isDoubtful({ place: mine, notFound: true })).toBe(true);
    expect(isDoubtful({ place: { ...mine, seenOpenAt: DEC }, notFound: true })).toBe(true);
    expect(isDoubtful({ place: { ...linked, kind: 'zone' as const } })).toBe(false);
  });
});

describe('never "Closed or gone" next to "Open, closes at…"', () => {
  const s = (code: ClosureSignal['code'], reliability: ClosureSignal['reliability'], source: ClosureSignal['source'] = 'osm') =>
    ({ code, reliability, source, detail: code, observedAt: '2026-11-01T00:00:00.000Z' }) as ClosureSignal;
  const flagged = { ...linked, status: 'maybe_closed' as const };
  it('open now by its hours with only a medium sign: it exists', () => {
    // A stored flag of an older version: `was:shop=pastry` next to an active café (medium).
    expect(existenceOf({ place: flagged, signals: [s('lifecycle_prefix', 'medium')], openNow: true })).toEqual({ kind: 'exists' });
    expect(isDoubtful({ place: flagged, signals: [s('lifecycle_prefix', 'medium')], openNow: true })).toBe(false);
    // Hours unknown or closed right now: unchanged.
    expect(existenceOf({ place: flagged, signals: [s('lifecycle_prefix', 'medium')], openNow: null })!.kind).toBe('closed');
    expect(existenceOf({ place: flagged, signals: [s('lifecycle_prefix', 'medium')], openNow: false })!.kind).toBe('closed');
    // Only "closed" is overridden: a point of mine not found by the review stays "to check".
    expect(existenceOf({ place: mine, notFound: true, openNow: true })).toEqual({ kind: 'unverified' });
  });
  it('a strong sign (high reliability, a report from people) or my confirmation still says closed', () => {
    expect(existenceOf({ place: flagged, signals: [s('deleted', 'high')], openNow: true })!.kind).toBe('closed');
    expect(existenceOf({ place: flagged, signals: [s('friend_report', 'medium', 'friend')], openNow: true })!.kind).toBe('closed');
    expect(existenceOf({ place: { ...linked, status: 'closed' as const }, openNow: true })).toEqual({ kind: 'closed', confirmed: true });
  });
});

describe('a place not linked to OpenStreetMap shows no existence UI by default (beta.45 regression)', () => {
  // Someone's home, tagged "Hotel / Airbnb", never linked: the card offered "I saw it open",
  // "Add to OpenStreetMap" and "Check on Google Maps" because "no existence" counted as doubtful.
  const home = mine;
  it('no status, not in doubt, not "to check"', () => {
    expect(existenceOf({ place: home })).toBeNull();
    expect(isDoubtful({ place: home })).toBe(false);
    expect(needsVisit(existenceOf({ place: home }))).toBe(false);
    // Closure signs or a status of mine on an unlinked place do not make it a public place to check.
    expect(existenceOf({ place: { ...home, status: 'maybe_closed' as const }, signals: [sig('user_report')] })).toBeNull();
    expect(isDoubtful({ place: { ...home, status: 'closed' as const } })).toBe(false);
  });
  it('the review ran and found nothing: to check, until I mark it personal / not on OpenStreetMap', () => {
    expect(needsVisit(existenceOf({ place: home, notFound: true }))).toBe(true);
    expect(isDoubtful({ place: home, notFound: true })).toBe(true);
    expect(needsVisit(existenceOf({ place: { ...home, osmAbsentAt: 1 }, notFound: true }))).toBe(false);
    expect(isDoubtful({ place: { ...home, osmAbsentAt: 1 }, notFound: true })).toBe(false);
  });
  it('a linked place: in doubt only with a closure or temporary-closure sign', () => {
    expect(isDoubtful({ place: linked })).toBe(false);
    expect(isDoubtful({ place: { ...linked, status: 'maybe_closed' as const }, signals: [sig('lifecycle_prefix')] })).toBe(true);
    expect(isDoubtful({ place: { ...linked, status: 'maybe_closed' as const }, signals: [sig('temporarily_closed')] })).toBe(true);
    expect(needsVisit(existenceOf({ place: { ...linked, status: 'maybe_closed' as const }, signals: [sig('deleted')] }))).toBe(true);
  });
});
