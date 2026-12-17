/**
 * Linking one of my places to OpenStreetMap by hand (manual.ts): the pick's resolution, the search
 * by another name, my name kept, the link remembered as made by hand (review.ts, audit.ts), and the
 * base map's names in other languages in the matching (match.ts `tileCandidate`).
 */
import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { DataStore } from '@triangulair/data';

import { SqlJsDriver } from '../data/sqljsDriver';
import type { Candidate } from '../places/add';
import { basePoiFromFeature, type BasePoi } from '../places/basePoi';
import { auditLinks, linkedPlaces } from './audit';
import {
  customNameAfter,
  foldText,
  linkByHand,
  manualLinkRecord,
  mergePicks,
  nameChoiceOf,
  pickOf,
  poiPickable,
  queryMatches,
  resolveTapped,
  searchBBox,
} from './manual';
import { matchWithTiles, tileCandidate, unlinkPlaces } from './match';
import { emptyReview, forgetLinks, parseReview, recordManualLink } from './review';

async function store(): Promise<DataStore> {
  const SQL = await initSqlJs();
  let n = 0;
  return DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:me', actor: 'dd'.repeat(16), newId: () => `id${++n}` });
}

const pt = (lat: number, lon: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });
const AT = { lat: 48.8518, lon: 2.3386 };

const candidate = (id: number, name: string, dLat: number, extra: Partial<Candidate> = {}): Candidate => ({
  key: `osm:node/${id}`,
  source: 'nearby',
  ref: { type: 'node', id },
  placeId: `osm:node/${id}`,
  name,
  category: null,
  osmCategory: 'amenity=bar',
  lat: AT.lat + dLat,
  lon: AT.lon,
  distance: null,
  address: null,
  tags: null,
  alreadyMine: false,
  friendsCount: 0,
  ...extra,
});

describe('search by another name', () => {
  it('folds accents, case and punctuation', () => {
    expect(foldText('  L’Odéon-10 ')).toBe('l odeon 10');
    expect(foldText('BAR 10 Odéon')).toBe('bar 10 odeon');
  });

  it('every word of the text in one of the names', () => {
    expect(queryMatches('le 10', ['Le 10'])).toBe(true);
    expect(queryMatches('odeon', ['Bar de l’ODÉON'])).toBe(true);
    expect(queryMatches('bar odeon', ['Le 10', 'Bar Odéon (ancien)'])).toBe(true);
    expect(queryMatches('bar odeon', ['Bar', 'Odéon'])).toBe(false);
    expect(queryMatches('  ', ['x'])).toBe(false);
  });

  it('merges the answers once each, within the radius, the names holding the text first, nearest first', () => {
    const near = candidate(1, 'Café Voisin', 0.0001);
    const le10 = candidate(2, 'Le 10', 0.0004);
    const again = candidate(2, 'Le 10', 0.0004, { source: 'search', tags: { name: 'Le 10', amenity: 'bar' } });
    const far = candidate(3, 'Le 10', 0.05);
    const noRef = { ...candidate(4, 'Le 10', 0), ref: null };
    const out = mergePicks([[near, le10], [again, far, noRef]], AT, { radiusM: 2000, query: 'le 10' });
    expect(out.map((c) => c.name)).toEqual(['Le 10', 'Café Voisin']);
    // The tags the second answer gave complete the first.
    expect(out[0]!.tags).toEqual({ name: 'Le 10', amenity: 'bar' });
    expect(out[0]!.distance).toBe(44);
    // Without a text: nearest first.
    expect(mergePicks([[le10, near]], AT, { radiusM: 150 }).map((c) => c.name)).toEqual(['Café Voisin', 'Le 10']);
  });

  it('the bbox stays within Overpass’s area limit', () => {
    const b = searchBBox(AT, 2000);
    expect((b.north - b.south) * (b.east - b.west)).toBeLessThanOrEqual(0.00055 + 1e-9);
    const small = searchBBox(AT, 100);
    expect(small.north - small.south).toBeCloseTo((2 * 100) / 111_320, 6);
  });
});

describe('pick on the map', () => {
  it('a tapped place without an OSM id: found again by its name near the tap', () => {
    const tap = { name: 'Le 10', lat: AT.lat + 0.0003, lon: AT.lon };
    const found = [candidate(5, 'Le Dix', 0.0003), candidate(6, 'LE 10', 0.0009), candidate(7, 'le 10', 0.0003), candidate(8, 'Le 10', 0.01)];
    expect(resolveTapped(tap, found)?.ref).toEqual({ type: 'node', id: 7 });
    // A name holding it, when none is the same.
    expect(resolveTapped(tap, [candidate(9, 'Bar Le 10 Odéon', 0.0002)])?.ref).toEqual({ type: 'node', id: 9 });
    // Farther than 80 m from the tap, or another name: none.
    expect(resolveTapped(tap, [candidate(8, 'Le 10', 0.01), candidate(5, 'Le Dix', 0.0003)])).toBeNull();
  });

  it('a pick: its distance from my place, the words in common, already mine', () => {
    const place = { id: 'local:baaa0010', name: 'BAR 10 Odéon', lat: AT.lat, lon: AT.lon, category: null, address: null };
    const p = pickOf(place, candidate(2, 'Le 10', 0.0004), (id) => id === 'osm:node/2')!;
    expect(p).toMatchObject({ ref: { type: 'node', id: 2 }, name: 'Le 10', distanceM: 44, category: 'amenity=bar', alreadyMine: true });
    expect(pickOf(place, { ...candidate(2, 'x', 0), ref: null })).toBeNull();
  });

  it('a place of the base map: its names in other languages count', () => {
    const poi = basePoiFromFeature({
      id: 1234 * 10 + 1,
      geometry: { type: 'Point', coordinates: [AT.lon, AT.lat + 0.0002] },
      properties: { name: 'Sea Museum Rooms', 'name:fr': 'Salles du Musée de la Mer', name_en: 'Sea Museum Rooms', name_de: 'Meeresmuseum', class: 'museum', subclass: 'museum' },
    })!;
    expect(poi.variants).toEqual({ 'name:fr': 'Salles du Musée de la Mer', 'name:de': 'Meeresmuseum' });
    const place = { id: 'local:aaaa0011', name: 'Salles du Musée de la Mer', lat: AT.lat, lon: AT.lon, category: null, address: null };
    const base: Candidate = { ...candidate(1234, poi.name, 0.0002), source: 'basemap' };
    expect(pickOf(place, poiPickable(poi, base))!.similarity).toBe(1);
    expect(pickOf(place, base)!.nearby).toBe(true);
  });
});

describe('the base map’s names in the automatic matching', () => {
  const tile = (name: string, dLat: number, variants?: Record<string, string>): BasePoi => ({
    name,
    lat: AT.lat + dLat,
    lon: AT.lon,
    osmCategory: 'tourism=museum',
    ref: { type: 'node', id: 4321 },
    ...(variants && { variants }),
  });

  it('my name against the tile’s name:fr: a strong match; the tile’s names are never cached as the OSM tags', async () => {
    const s = await store();
    s.putSave({ place: { id: 'local:aaaa0011', name: 'Salles du Musée de la Mer', geometry: pt(AT.lat, AT.lon) } });
    const me = s.repo.getPlace('local:aaaa0011')!;
    const m = matchWithTiles(me, [tile('Sea Museum Rooms', 0.0002, { 'name:fr': 'Salles du Musée de la Mer' })]);
    expect(m).toMatchObject({ kind: 'confident', candidates: [{ name: 'Sea Museum Rooms', similarity: 1 }] });
    expect(m!.candidates[0]!.tags).toBeUndefined();
    expect(matchWithTiles(me, [tile('Sea Museum Rooms', 0.0002)])).toBeNull();
    expect(tileCandidate(tile('Sea Museum Rooms', 0, { 'name:fr': 'X' }))).toMatchObject({ fromBaseMap: true, tags: { name: 'Sea Museum Rooms', 'name:fr': 'X' } });
  });

  it('a name variant matching within 50 m is boosted', async () => {
    const s = await store();
    s.putSave({ place: { id: 'local:aaaa0012', name: 'Galerie Brindille', geometry: pt(AT.lat, AT.lon) } });
    const me = s.repo.getPlace('local:aaaa0012')!;
    const near = matchWithTiles(me, [tile('Atelier Galerie Brindille Nord', 0.0003)]);
    const far = matchWithTiles(me, [tile('Atelier Galerie Brindille Nord', 0.0008)]);
    expect(near!.candidates[0]!.similarity).toBeGreaterThan(far!.candidates[0]!.similarity);
  });
});

describe('linking by hand', () => {
  it('my name kept or not: the choice offered only when the names differ', () => {
    const mine = nameChoiceOf({ osmType: null, name: 'BAR 10 Odéon' }, 'Le 10');
    expect(mine).toEqual({ mine: 'BAR 10 Odéon', osm: 'Le 10', differ: true });
    expect(customNameAfter(mine, true)).toBe('BAR 10 Odéon');
    expect(customNameAfter(mine, false)).toBeNull();
    const same = nameChoiceOf({ osmType: null, name: 'le 10' }, 'Le 10');
    expect(same.differ).toBe(false);
    expect(customNameAfter(same, true)).toBeNull();
    // Already linked: my custom name, if any.
    expect(nameChoiceOf({ osmType: 'node', name: 'Le 9', myName: 'Mon bar' }, 'Le 10')).toEqual({ mine: 'Mon bar', osm: 'Le 10', differ: true });
    expect(nameChoiceOf({ osmType: 'node', name: 'Le 9' }, 'Le 10').differ).toBe(false);
  });

  it('links my place, keeps my tags, comment, rating and my name; remembered as made by hand; unlink back to my point', async () => {
    const s = await store();
    const tag = s.createTag({ name: 'Bars', color: '#E53935' });
    s.putSave({ place: { id: 'local:baaa0010', name: 'BAR 10 Odéon', geometry: pt(AT.lat, AT.lon) }, tagIds: [tag], comment: 'Nice terrace', status: 'tried', rating: 4 });
    const from = s.repo.getPlace('local:baaa0010')!;
    const place = from;
    const pick = pickOf(place, candidate(2, 'Le 10', 0.0004, { tags: { name: 'Le 10', amenity: 'bar', opening_hours: 'Mo-Su 18:00-02:00' } }))!;
    const to = linkByHand(s, from, pick, customNameAfter(nameChoiceOf(from, pick.name), true))!;
    expect(to).toBe('osm:node/2');
    const linked = s.repo.getPlace(to)!;
    expect(linked).toMatchObject({ name: 'Le 10', myName: 'BAR 10 Odéon', lat: AT.lat + 0.0004, openingHours: 'Mo-Su 18:00-02:00' });
    expect(s.repo.getMySaveForPlace(to)).toMatchObject({ comment: 'Nice terrace', status: 'tried', rating: 4, customName: 'BAR 10 Odéon' });
    expect(s.repo.getMySaveForPlace('local:baaa0010')).toBeNull();

    // Remembered: my place before the link, made by hand, kept; it survives the device value's round trip.
    let r = recordManualLink(emptyReview(), manualLinkRecord(from, to, pick, 'card', Date.now()));
    r = parseReview(JSON.stringify(r));
    expect(r.links[to]).toMatchObject({ from: { id: 'local:baaa0010', name: 'BAR 10 Odéon', lat: AT.lat }, osmName: 'Le 10', auto: false, via: 'card', manual: true });
    expect(r.linksKept).toEqual([to]);
    // The check of my links never lists it as suspicious ("BAR 10 Odéon" / "Le 10").
    const rows = auditLinks(linkedPlaces(s.repo), r);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ placeId: to, mine: 'BAR 10 Odéon', kept: true });
    // Even if "kept" was lost: made by hand is enough.
    expect(auditLinks(linkedPlaces(s.repo), { ...r, linksKept: [] })[0]!.kept).toBe(true);

    // Unlink: back to my own point, at its former position, my name.
    const b = unlinkPlaces(s, [{ placeId: to, before: r.links[to]!.from }]);
    expect(b.unlinks[0]!.to).toBe('local:baaa0010');
    expect(s.repo.getPlace('local:baaa0010')).toMatchObject({ name: 'BAR 10 Odéon', lat: AT.lat });
    expect(forgetLinks(r, [to]).linksKept).toEqual([]);
  });

  it('uses the OSM name when I choose so; changing the OSM place keeps what was remembered before the first link', async () => {
    const s = await store();
    s.putSave({ place: { id: 'local:aaaa0013', name: 'Chez Nous', geometry: pt(AT.lat, AT.lon) } });
    const from = s.repo.getPlace('local:aaaa0013')!;
    const first = pickOf({ ...from }, candidate(11, 'Le Voisin', 0.0002))!;
    const to1 = linkByHand(s, from, first, customNameAfter(nameChoiceOf(from, first.name), false))!;
    expect(s.repo.getPlace(to1)!.name).toBe('Le Voisin');
    expect(s.repo.getPlace(to1)!.myName ?? null).toBeNull();
    let r = recordManualLink(emptyReview(), manualLinkRecord(from, to1, first, 'review', 1));

    // The link changed: my save moves to the other OSM place, my custom name set again.
    s.updateSave(to1, { customName: 'Chez Nous' });
    const onOsm = s.repo.getPlace(to1)!;
    const second = pickOf(onOsm, candidate(12, 'Chez Nous Bis', 0.0003))!;
    const choice = nameChoiceOf(onOsm, second.name);
    expect(choice).toMatchObject({ mine: 'Chez Nous', differ: true });
    const to2 = linkByHand(s, onOsm, second, customNameAfter(choice, false))!;
    expect(to2).toBe('osm:node/12');
    expect(s.repo.getPlace(to2)!.name).toBe('Chez Nous Bis');
    expect(s.repo.getPlace(to2)!.myName ?? null).toBeNull();
    r = recordManualLink(r, manualLinkRecord(onOsm, to2, second, 'card', 2), to1);
    expect(Object.keys(r.links)).toEqual([to2]);
    expect(r.links[to2]!.from).toMatchObject({ id: 'local:aaaa0013', name: 'Chez Nous' });
    expect(r.linksKept).toEqual([to2]);
    // Already on it: nothing to do.
    expect(linkByHand(s, s.repo.getPlace(to2)!, second, null)).toBeNull();
  });
});
