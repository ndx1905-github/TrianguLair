// SPDX-License-Identifier: MPL-2.0
/**
 * The matching benchmark (invented places, test/benchmark/world.ts): how many of my places are
 * found on OpenStreetMap (a confident, correct match), how many have the right one among the
 * candidates to check, and how many confident matches are wrong. Prints a table per kind of
 * mismatch (`npx vitest run test/match-benchmark.test.ts`).
 *
 * 400 places, 12 % of them without a true match (unnamed pins, places not on OpenStreetMap, a
 * chain's other branch). Found / offered / wrong:
 *
 * - 0.9.0-beta.19 engine: 41.1 % / 87.7 % / 0.3 % (with look-alikes everywhere: 36.6 / 83.7 / 0.3)
 * - this engine:          95.4 % / 98.9 % / 0.8 % (with look-alikes everywhere: 91.1 / 99.1 / 0.5)
 */
import { describe, expect, it } from 'vitest';

import { matchPlaces } from '../src/index.ts';
import { buildWorld, score, simulatedLookup, table } from './benchmark/world.ts';

describe('matching benchmark (invented places)', () => {
  // lookAlikes: how often a neighbour's name holds my place's whole name plus a word ("Monbelsol" / "Monbelsol Nardpé").
  it.each([
    { lookAlikes: 0.25, found: 0.9 },
    { lookAlikes: 1, found: 0.85 },
  ])('finds most places, offers the right one for nearly all, and is rarely wrong (look-alikes $lookAlikes)', async ({ lookAlikes, found }) => {
    const world = buildWorld(400, 2026, { lookAlikes });
    const { lookup, stats } = simulatedLookup(world);
    const out = await matchPlaces(
      world.cases.map((c) => c.place),
      lookup,
    );
    const r = score(world.cases, out);
    console.log(`${table(r)}\nOverpass: ${stats.overpassRequests} requests, ${stats.overpassBoxes} bboxes, ${stats.overpassKm2.toFixed(1)} km²; Photon: ${stats.searches} searches`);
    const a = r.all;
    expect(a.found / a.positives).toBeGreaterThanOrEqual(found);
    expect(a.offered / a.positives).toBeGreaterThanOrEqual(0.95);
    expect(a.wrong / a.n).toBeLessThanOrEqual(0.01);
    // Pins without a name are never matched on their own, nor places missing from OpenStreetMap.
    expect(r.byKind.get('unnamed pin')!.wrong).toBe(0);
    expect(r.byKind.get('not on OSM')!.wrong).toBe(0);
  });
});
