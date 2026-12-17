import { describe, expect, it } from 'vitest';
import type { ClosureSignal } from '@triangulair/osm';

import { existenceOf, needsVisit } from './existence';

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

  it('not found, or marked not on OpenStreetMap: to check; not searched yet: nothing to say', () => {
    expect(existenceOf({ place: mine, notFound: true })).toEqual({ kind: 'unverified' });
    expect(existenceOf({ place: { ...mine, osmAbsentAt: 5 } })).toEqual({ kind: 'unverified' });
    expect(existenceOf({ place: mine })).toBeNull();
    expect(existenceOf({ place: { ...mine, kind: 'zone' }, notFound: true })).toBeNull();
  });

  it('seen open on site (mine or a friend’s, the latest) wins, unless a sign came after it or it is confirmed closed', () => {
    expect(existenceOf({ place: { ...mine, osmAbsentAt: 5, seenOpenAt: OCT }, friendsSeenAt: DEC })).toEqual({ kind: 'seen', at: DEC });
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
});
