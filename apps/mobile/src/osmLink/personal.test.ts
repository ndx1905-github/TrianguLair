import { describe, expect, it } from 'vitest';
import type { PlaceRecord } from '@triangulair/data';

import { personalRows, personalTodoCount, townOf } from './personal';

const place = (id: string, extra: Partial<PlaceRecord> = {}): PlaceRecord =>
  ({ id, name: id, kind: 'place', osmType: null, address: null, osmTags: null, ...extra }) as PlaceRecord;

describe('personal places (Settings › My places)', () => {
  const places: Record<string, PlaceRecord> = {
    legacy: place('Bistrot', { osmAbsentAt: 1, address: '3 rue X, 75011 Paris' }),
    home: place('Chez nous', { osmAbsentAt: 1, personal: true }),
    pub: place('Paulownia', { osmAbsentAt: 1, personal: false }),
    plain: place('Kiosque'),
    linked: place('Café', { osmType: 'node', osmAbsentAt: 1 }),
    gone: place('Vieux', { osmAbsentAt: 1 }),
  };
  const repo = {
    queryPlaces: () => Object.keys(places).map((id) => ({ id })),
    getPlace: (id: string) => places[id] ?? null,
    getMySaveForPlace: (id: string) => ({ deletedAt: id === 'gone' ? 5 : null, tagIds: id === 'legacy' ? ['t1', 'tx'] : [] }),
  };

  it('lists those treated as personal: undecided (legacy) first, with tags and town', () => {
    const rows = personalRows(repo, (id) => (id === 't1' ? 'Restaurant' : null));
    expect(rows).toEqual([
      { id: 'legacy', name: 'Bistrot', tags: ['Restaurant'], town: 'Paris', legacy: true },
      { id: 'home', name: 'Chez nous', tags: [], town: null, legacy: false },
    ]);
    expect(personalTodoCount(rows, false)).toBe(1);
    expect(personalTodoCount(rows, true)).toBe(0);
  });

  it('the town: addr:city, else the end of the address', () => {
    expect(townOf({ address: null, osmTags: { 'addr:city': 'Lyon' } })).toBe('Lyon');
    expect(townOf({ address: '1 rue Y, 69001 Lyon', osmTags: null })).toBe('Lyon');
    expect(townOf({ address: 'Somewhere', osmTags: null })).toBeNull();
  });
});
