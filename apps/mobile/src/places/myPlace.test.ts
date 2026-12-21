import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { DataStore } from '@triangulair/data';

import { SqlJsDriver } from '../data/sqljsDriver';
import { annotate, type Candidate } from './add';
import { knownState, myPlaceIdFor, type MyPlaceRepo } from './myPlace';

const ME = 'ed25519:test-owner';
const pt = (lat: number, lon: number) => ({ type: 'Point' as const, coordinates: [lon, lat] as [number, number] });

async function store() {
  const SQL = await initSqlJs();
  let n = 0;
  return DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: ME, actor: 'cc'.repeat(16), newId: () => `id${++n}` });
}

describe('which of my places an OSM object or a news entry is about', () => {
  it('by my save, by the place, by its OpenStreetMap id; null when it is not mine', async () => {
    const s = await store();
    s.putSave({ place: { osm: { type: 'node', id: 4242 }, name: 'Café Imaginaire', category: 'amenity=cafe', geometry: pt(48.85, 2.35) } });
    const saveId = s.repo.getMySaveForPlace('osm:node/4242')!.id;
    expect(myPlaceIdFor(s.repo, { placeId: 'osm:node/4242' })).toBe('osm:node/4242');
    expect(myPlaceIdFor(s.repo, { saveId, placeId: 'osm:node/1' })).toBe('osm:node/4242');
    expect(s.repo.myPlaceIdForOsm('node', 4242)).toBe('osm:node/4242');
    expect(myPlaceIdFor(s.repo, { placeId: 'osm:node/7' })).toBeNull();
    // In the trash: no longer one of my places.
    s.deleteSave('osm:node/4242');
    expect(s.repo.myPlaceIdForOsm('node', 4242)).toBeNull();
    expect(myPlaceIdFor(s.repo, { saveId, placeId: 'osm:node/4242' })).toBeNull();
  });

  it('a news entry written before my save moved (linked to OSM) still opens my place', async () => {
    const s = await store();
    s.putSave({ place: { id: 'local:aaaa0042', name: 'Café Imaginaire', geometry: pt(48.85, 2.35) } });
    // Linked from the review: my save moves to the OSM place, a few metres away.
    s.relinkSave('local:aaaa0042', { osm: { type: 'node', id: 4243 }, name: 'Café Imaginaire', category: 'amenity=cafe', geometry: pt(48.8502, 2.3501) });
    // The entry's place id holds no save of mine any more.
    expect(myPlaceIdFor(s.repo, { placeId: 'local:aaaa0042' })).toBeNull();
    expect(myPlaceIdFor(s.repo, { placeId: 'local:aaaa0042', name: 'Café Imaginaire' })).toBe('osm:node/4243');
    // Another name: not guessed.
    expect(myPlaceIdFor(s.repo, { placeId: 'local:aaaa0042', name: 'Le Zinc' })).toBeNull();
  });

  it('an OSM object saved under another place id is "mine" in search and the add form (never "Add" again)', () => {
    const repo: MyPlaceRepo & { savesForPlace: () => [] } = {
      meId: ME,
      getSave: () => null,
      getMySaveForPlace: (id) => (id === 'local:linked01' ? { deletedAt: null } : null),
      getPlace: () => null,
      myPlaceIdForOsm: (type, id) => (type === 'node' && id === 99 ? 'local:linked01' : null),
      queryPlaces: () => [],
      savesForPlace: () => [],
    };
    expect(knownState(repo, 'osm:node/99')).toEqual({ mine: true, friendsCount: 0, myPlaceId: 'local:linked01' });
    expect(knownState(repo, 'osm:node/98')).toEqual({ mine: false, friendsCount: 0 });
    const cand = { key: 'osm:node/99', placeId: 'osm:node/99', alreadyMine: false, friendsCount: 0 } as Candidate;
    expect(annotate([cand], (id) => knownState(repo, id))[0]).toMatchObject({ alreadyMine: true, placeId: 'local:linked01' });
  });
});
