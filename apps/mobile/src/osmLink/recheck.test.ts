import { describe, expect, it } from 'vitest';
import type { PlaceRecord } from '@triangulair/data';

import { emptyReview, withMatches } from './review';
import { RECHECK_EVERY_MS, proposalsOf, recheckDue, recheckPlan } from './recheck';
import type { PlaceMatch } from './match';

const NOW = Date.parse('2026-12-17T12:00:00.000Z');
const place = (id: string, extra: Partial<PlaceRecord> = {}) => ({ id, name: id, lat: 48.85, lon: 2.35, osmType: null, kind: 'place', ...extra }) as PlaceRecord;
const match = (placeId: string, kind: PlaceMatch['kind'], refId = 1): PlaceMatch => ({
  placeId, name: placeId, lat: 48.85, lon: 2.35, kind,
  candidates: kind === 'none' ? [] : [{ ref: { type: 'node', id: refId }, name: 'X', lat: 48.85, lon: 2.35, category: null, similarity: 1, distanceM: 3 }],
});

describe('weekly re-check of my places not on OpenStreetMap', () => {
  it('due once a week', () => {
    expect(recheckDue(0, NOW)).toBe(true);
    expect(recheckDue(NOW - RECHECK_EVERY_MS + 1000, NOW)).toBe(false);
    expect(recheckDue(NOW - RECHECK_EVERY_MS, NOW)).toBe(true);
  });

  it('never the places marked "not on OpenStreetMap" or kept; not found or searched long ago first; a batch', () => {
    let r = withMatches(emptyReview(), [match('b', 'none')], NOW - 1000);
    r = withMatches(r, [match('c', 'doubtful')], NOW - 1000);
    r = { ...r, kept: ['d'] };
    const places = [place('a'), place('b'), place('c'), place('d'), place('e', { osmAbsentAt: 5 }), place('f', { osmType: 'node' })];
    expect(recheckPlan(places, r, NOW).map((p) => p.id)).toEqual(['a', 'b']);
    expect(recheckPlan(places, r, NOW, 1).map((p) => p.id)).toEqual(['a']);
    // A match waiting a week: searched again.
    expect(recheckPlan(places, r, NOW + RECHECK_EVERY_MS).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('proposals: found now where there was nothing, or another place than before', () => {
    const before = withMatches(emptyReview(), [match('b', 'none'), match('c', 'doubtful', 1)], NOW);
    const found = [match('a', 'confident'), match('b', 'doubtful'), match('c', 'doubtful', 1), match('d', 'none'), match('e', 'failed'), match('c2', 'doubtful')];
    expect(proposalsOf(before, found).map((m) => m.placeId)).toEqual(['a', 'b', 'c2']);
    expect(proposalsOf(before, [match('c', 'confident', 2)]).map((m) => m.placeId)).toEqual(['c']);
  });
});
