/**
 * The one-by-one review's map and details (reviewMap.ts) and the candidate info kept with the
 * review (review.ts candidateInfo). Made-up places and OSM ids.
 */
import { describe, expect, it } from 'vitest';

import { LATIN_DISPLAY } from '../places/names';
import { candidateInfo, emptyReview, withMatches, type StoredCandidate } from './review';
import {
  CANDIDATE_COLOR,
  DISTANCE_PIN_ID,
  LINK_SHAPE_ID,
  MINE_PIN_ID,
  REVIEW_MAX_ZOOM,
  SHOWN_COLOR,
  candidateDetails,
  candidatePinId,
  excerpt,
  mineDetails,
  osmUrl,
  pixelsApart,
  reviewCamera,
  reviewMapModel,
  websiteDomain,
} from './reviewMap';

const PLACE = { id: 'local:a', name: 'Chez Test', lat: 48.85, lon: 2.35 };
const cand = (id: number, name: string, lat: number, lon: number, extra: Partial<StoredCandidate> = {}): StoredCandidate => ({
  ref: { type: 'node', id },
  name,
  lat,
  lon,
  category: 'amenity=restaurant',
  similarity: 0.8,
  distanceM: 40,
  ...extra,
});
const CANDS = [cand(1, 'Chez Test', 48.8503, 2.3502), cand(2, 'Test Bar', 48.8497, 2.3496), cand(3, 'Μιρμιτζέλι', 48.851, 2.351)];
const labels = {
  mine: 'Mine',
  minePin: (n: string) => `${n} (my place)`,
  candidatePin: (n: number, name: string) => `Candidate ${n}: ${name}`,
  distance: '40 m',
};
const model = (chosen: number, candidates = CANDS, place = PLACE) =>
  reviewMapModel({ place, mine: { colors: ['#DC2626'], iconPath: 'M0 0' }, candidates, chosen, nameDisplay: LATIN_DISPLAY, labels });

describe('review map: markers', () => {
  it('my place is my pin with a "Mine" caption; each candidate a numbered marker; the one shown highlighted', () => {
    const m = model(1);
    const mine = m.pins.find((p) => p.id === MINE_PIN_ID)!;
    expect(mine).toMatchObject({ kind: 'mine', caption: 'Mine', colors: ['#DC2626'], label: 'Chez Test (my place)', lat: 48.85, lon: 2.35 });
    expect(mine.chip).toBeUndefined();
    const numbered = m.pins.filter((p) => p.kind === 'candidate');
    expect(numbered.map((p) => p.chip?.text)).toEqual(['1', '2', '3']);
    expect(numbered.map((p) => p.colors[0])).toEqual([CANDIDATE_COLOR, SHOWN_COLOR, CANDIDATE_COLOR]);
    expect(numbered.map((p) => p.id)).toEqual(['review:cand:node/1', 'review:cand:node/2', 'review:cand:node/3']);
    // In the Latin alphabet on the map too.
    expect(numbered[2]!.label).toBe('Candidate 3: Mirmitzeli');
    expect(m.selectedPinId).toBe(candidatePinId(CANDS[1]!));
  });

  it('a dashed line from my place to the candidate shown, the distance in its middle', () => {
    const m = model(1);
    expect(m.shapes).toEqual([
      { id: LINK_SHAPE_ID, geometry: { type: 'LineString', coordinates: [[2.35, 48.85], [2.3496, 48.8497]] }, color: SHOWN_COLOR, style: 'link' },
    ]);
    const d = m.pins.find((p) => p.id === DISTANCE_PIN_ID)!;
    expect(d.chip).toEqual({ text: '40 m', label: true });
    expect(d.lat).toBeCloseTo((48.85 + 48.8497) / 2, 6);
    expect(d.lon).toBeCloseTo((2.35 + 2.3496) / 2, 6);
  });

  it('no candidate: my pin alone, no line, the camera on my place', () => {
    const m = model(0, []);
    expect(m.pins.map((p) => p.id)).toEqual([MINE_PIN_ID]);
    expect(m.shapes).toEqual([]);
    expect(m.selectedPinId).toBeNull();
    expect(m.points).toEqual([{ lat: 48.85, lon: 2.35 }]);
    const cam = reviewCamera(PLACE.id, m.points, [], 0, { width: 360, height: 220 })!;
    expect(cam.center.lat).toBeCloseTo(48.85, 9);
    expect(cam.center.lon).toBeCloseTo(2.35, 9);
    expect(cam.zoom).toBe(REVIEW_MAX_ZOOM);
  });
});

describe('review map: camera', () => {
  const size = { width: 360, height: 220 };
  it('fits my place and every candidate, within the zoom cap', () => {
    const m = model(0);
    const cam = reviewCamera(PLACE.id, m.points, CANDS, 0, size)!;
    const lats = m.points.map((p) => p.lat);
    const lons = m.points.map((p) => p.lon);
    expect(cam.center.lat).toBeCloseTo((Math.min(...lats) + Math.max(...lats)) / 2, 4);
    expect(cam.center.lon).toBeCloseTo((Math.min(...lons) + Math.max(...lons)) / 2, 4);
    expect(cam.zoom).toBeLessThanOrEqual(REVIEW_MAX_ZOOM);
    expect(cam.zoom).toBeGreaterThan(14);
  });

  it('a new key for another place (the map moves on), the same for the same place and size', () => {
    const a = reviewCamera(PLACE.id, model(0).points, CANDS, 0, size)!;
    expect(reviewCamera(PLACE.id, model(0).points, CANDS, 0, size)!.key).toBe(a.key);
    // The bug: the key was the width plus the candidate's index, the same for the next place.
    const other = { id: 'local:b', name: 'Other', lat: 48.86, lon: 2.36 };
    const b = reviewCamera(other.id, model(0, [cand(9, 'Other', 48.8601, 2.3601)], other).points, [cand(9, 'Other', 48.8601, 2.3601)], 0, size)!;
    expect(b.key).not.toBe(a.key);
    expect(b.center.lat).toBeCloseTo(48.86005, 4);
    // Another candidate shown, or another size: fitted again.
    expect(reviewCamera(PLACE.id, model(1).points, CANDS, 1, size)!.key).not.toBe(a.key);
    expect(reviewCamera(PLACE.id, model(0).points, CANDS, 0, { width: 600, height: 220 })!.key).not.toBe(a.key);
  });

  it('pixels between two points: 40 m at zoom 18 in Paris is about 200 px (512 px tiles)', () => {
    const a = { lat: 48.85, lon: 2.35 };
    const b = { lat: 48.85036, lon: 2.35 };
    expect(pixelsApart(a, b, 18)).toBeGreaterThan(190);
    expect(pixelsApart(a, b, 18)).toBeLessThan(215);
    expect(pixelsApart(a, b, 17)).toBeCloseTo(pixelsApart(a, b, 18) / 2, 6);
  });

  it('none before the map has a size', () => {
    expect(reviewCamera(PLACE.id, model(0).points, CANDS, 0, { width: 0, height: 0 })).toBeNull();
  });
});

describe('review details', () => {
  it('my place: my name, my tags, an excerpt of my comment, the position, where it comes from', () => {
    const tags: Record<string, { name: string; color: string }> = { t1: { name: 'Restaurant', color: '#DC2626' }, t2: { name: 'Friday', color: '#2563EB' } };
    const save = { comment: 'A long comment '.repeat(20), createdAt: 1_700_000_000_000, tagIds: ['t1', 'gone', 't2'] };
    const d = mineDetails({ ...PLACE, myName: 'My test', address: ' 1 Test Street ' }, save, (id) => tags[id] ?? null, {
      format: 'mapstr',
      at: 1_800_000_000_000,
      createdPlaceIds: ['local:a'],
    });
    expect(d.name).toBe('My test');
    expect(d.tags).toEqual([
      { id: 't1', name: 'Restaurant', color: '#DC2626' },
      { id: 't2', name: 'Friday', color: '#2563EB' },
    ]);
    expect(d.comment!.endsWith('…')).toBe(true);
    expect(d.comment!.length).toBeLessThanOrEqual(161);
    expect(d.position).toBe('48.85000, 2.35000');
    expect(d.address).toBe('1 Test Street');
    expect(d.source).toEqual({ kind: 'import', format: 'mapstr', at: 1_800_000_000_000 });
    // Not made by the last import: when I added it.
    expect(mineDetails(PLACE, save, () => null, { format: 'mapstr', at: 1, createdPlaceIds: ['local:z'] }).source).toEqual({ kind: 'added', at: 1_700_000_000_000 });
    expect(mineDetails(PLACE, null, () => null, null)).toMatchObject({ tags: [], comment: null, source: null, address: null });
  });

  it('the candidate: Latin name and the original, category, address, hours, website domain, OSM page, distance and score', () => {
    const c = cand(42, 'Μιρμιτζέλι', 48.851, 2.351, {
      address: '2 Test Street',
      shared: ['test'],
      info: { hours: 'Mo-Fr 12:00-23:00', website: 'https://www.example.org/menu?x=1', names: { 'name:en': 'Mirmitzeli Taverna' } },
    });
    expect(candidateDetails(c, 2, LATIN_DISPLAY)).toEqual({
      n: 3,
      name: 'Mirmitzeli Taverna',
      original: 'Μιρμιτζέλι',
      category: 'amenity=restaurant',
      address: '2 Test Street',
      hours: 'Mo-Fr 12:00-23:00',
      website: 'example.org',
      osmUrl: 'https://www.openstreetmap.org/node/42',
      distanceM: 40,
      similarity: 0.8,
      shared: ['test'],
      nearby: false,
      alreadyMine: false,
    });
    // Nothing kept (found before this version): the transliteration, no hours nor website.
    const old = candidateDetails(cand(43, 'Μιρμιτζέλι', 0, 0), 0, LATIN_DISPLAY);
    expect(old).toMatchObject({ name: 'Mirmitzeli', original: 'Μιρμιτζέλι', hours: null, website: null, address: null });
  });

  it('small helpers', () => {
    expect(websiteDomain('http://WWW.Example.org:8080/a')).toBe('example.org');
    expect(websiteDomain('example.org/menu')).toBe('example.org');
    expect(websiteDomain('https://a.example.org;https://b.example.org')).toBe('a.example.org');
    expect(websiteDomain('not a site')).toBeNull();
    expect(websiteDomain(null)).toBeNull();
    expect(osmUrl({ type: 'way', id: 7 })).toBe('https://www.openstreetmap.org/way/7');
    expect(excerpt('  short\n text ')).toBe('short text');
    expect(excerpt('')).toBeNull();
    expect(excerpt('one two three four five', 12)).toBe('one two…');
  });
});

describe('candidate info kept with the review', () => {
  it('hours, website and a few Latin names (only for a name in another script); nothing else', () => {
    const tags = { amenity: 'restaurant', opening_hours: 'Mo-Su 10:00-22:00', 'contact:website': 'https://example.org', 'name:en': 'Mirmitzeli', 'name:el': 'Μιρμιτζέλι', 'name:fr': 'Mirmitzéli', phone: '+30 000' };
    expect(candidateInfo('Μιρμιτζέλι', tags)).toEqual({ hours: 'Mo-Su 10:00-22:00', website: 'https://example.org', names: { 'name:en': 'Mirmitzeli', 'name:fr': 'Mirmitzéli' } });
    expect(candidateInfo('Chez Test', { 'name:en': 'At Test', amenity: 'bar' })).toBeUndefined();
    expect(candidateInfo('Chez Test', undefined)).toBeUndefined();
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`name:a${String.fromCharCode(97 + i)}`, `Latin ${i}`]));
    expect(Object.keys(candidateInfo('Μιρμιτζέλι', many)!.names!)).toHaveLength(6);
  });

  it('withMatches keeps the info, never the tags', () => {
    const s = withMatches(
      emptyReview(),
      [
        {
          placeId: 'local:a',
          name: 'Chez Test',
          lat: 48.85,
          lon: 2.35,
          kind: 'doubtful',
          candidates: [{ ...cand(1, 'Chez Test', 48.85, 2.35), tags: { amenity: 'restaurant', opening_hours: '24/7', website: 'example.org' } }],
        },
      ],
      1,
    );
    const kept = s.matches['local:a']!.candidates[0]!;
    expect(kept.info).toEqual({ hours: '24/7', website: 'example.org' });
    expect('tags' in kept).toBe(false);
  });
});
