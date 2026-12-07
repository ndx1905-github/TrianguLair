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
 * - 0.9.0-beta.21 engine: 95.4 % / 98.9 % / 0.8 % (with look-alikes everywhere: 91.1 / 99.1 / 0.5)
 * - this engine:          92.3 % / 99.4 % / 0.5 % (with look-alikes everywhere: 89.4 / 99.1 / 0.5): never
 *   automatic beyond the plausible distance of the category (350 m for a café or a shop), so fewer
 *   far matches; with the 40 cases below (440): 92.7 / 99.5 / 0.5 (90.0 / 99.2 / 0.5)
 *
 * Plus 40 cases where a place name of the area is the only word my name shares with a neighbour
 * within 100 m ("Red Heron Lisbon" / "Lisbon Burger", a district's name too): the 0.9.0-beta.21
 * engine matched 11 (8 with look-alikes) of the 20 without a true match; this one none, and it
 * still finds the true one ("Red Heron Lisbon" / "Red Heron"), city name at the end or in the middle.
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
    const world = buildWorld(400, 2026, { lookAlikes, localityCases: 40 });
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
    // A city's or a district's name in common is no match; the true place is still found.
    expect(r.byKind.get('city word only in common')!.wrong).toBe(0);
    expect(r.byKind.get('district word only in common')!.wrong).toBe(0);
    for (const k of ['city appended, true one there', 'city in the middle'] as const) {
      const s = r.byKind.get(k)!;
      expect(s.wrong).toBe(0);
      expect(s.found / s.positives).toBeGreaterThanOrEqual(0.9);
    }
  });
});

describe('OpenStreetMap’s name adds a description to mine (beta feedback: "Fiorito" / "Fiorito - Argentine Restaurant")', () => {
  // Invented places and coordinates; my name is the distinctive word, OSM's adds what it is.
  const cases: [mine: string, osm: string, category: string][] = [
    ['Fiorito', 'Fiorito - Argentine Restaurant', 'amenity=restaurant'],
    ['Zelvoro', 'Zelvoro – Cocina Mexicana', 'amenity=restaurant'],
    ['Brindal', 'Brindal | Coffee & Bakery', 'amenity=cafe'],
    ['Quomaru', 'Quomaru: Ramen Bar', 'amenity=restaurant'],
    ['Tavelli', 'Tavelli (Pizzeria Napoletana)', 'amenity=restaurant'],
  ];
  it.each(cases)('“%s” / “%s” 20 m away: a confident match', async (mine, osm, category) => {
    const at = { lat: 25.82713, lon: -80.19182 };
    const poi = { ref: { type: 'node' as const, id: 77 }, name: osm, lat: at.lat + 0.00018, lon: at.lon, category, tags: { name: osm, [category.split('=')[0]!]: category.split('=')[1]! } };
    const lookup = {
      inBBox: async () => [poi],
      inBBoxes: async () => ({ candidates: [poi], truncated: false }),
    };
    for (const pinCategory of [undefined, 'Restaurant']) {
      const out = await matchPlaces([{ key: 'k', name: mine, lat: at.lat, lon: at.lon, tags: [], ids: {}, ...(pinCategory && { category: pinCategory }) }], lookup);
      const o = out.get('k')!;
      expect(o.kind).toBe('matched');
      expect(o.kind === 'matched' && o.best.ref.id).toBe(77);
    }
  });
});
