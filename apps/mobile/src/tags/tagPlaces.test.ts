import { describe, expect, it } from 'vitest';

import type { AppTag } from '../places/model';
import { filterTagPlaceRows, tagPlaceRows, type TagPlaceSource } from './tagPlaces';

const tag = (id: string, name: string, parentId: string | null = null, osmCategories: string[] = []): AppTag => ({ id, name, color: '#000000', icon: 'restaurant', parentId, osmCategories });
const TAGS = [tag('r', 'Restaurant', null, ['amenity=restaurant']), tag('p', 'Pizza', 'r'), tag('n', 'Napolitaine', 'p'), tag('b', 'Bar')];
const place = (id: string, name: string, tagIds: string[], category: string | null = null): TagPlaceSource => ({ id, name, tagIds, category });
const PLACES = [
  place('1', 'Zinc', ['r'], 'amenity=restaurant'),
  place('2', 'Âme', ['n', 'r'], 'amenity=fast_food'),
  place('3', 'bistrot', ['b', 'p']),
  place('4', 'Café', ['b']),
];

describe('tag places', () => {
  it('lists the places of the tag and of its sub-tags, sorted by name, labelled by sub-tag', () => {
    const rows = tagPlaceRows('r', TAGS, PLACES);
    expect(rows.map((r) => r.name)).toEqual(['Âme', 'bistrot', 'Zinc']);
    expect(rows.map((r) => r.via?.path.join(' › ') ?? null)).toEqual(['Pizza › Napolitaine', 'Pizza', null]);
  });

  it('tells which places match a linked OSM category, only when the tag has one', () => {
    expect(tagPlaceRows('r', TAGS, PLACES).map((r) => r.osmMatch)).toEqual([false, false, true]);
    expect(tagPlaceRows('b', TAGS, PLACES).map((r) => r.osmMatch)).toEqual([null, null]);
  });

  it('a sub-tag lists only its own places; an unknown tag none', () => {
    expect(tagPlaceRows('p', TAGS, PLACES).map((r) => r.id)).toEqual(['2', '3']);
    expect(tagPlaceRows('gone', TAGS, PLACES)).toEqual([]);
  });

  it('survives a parent cycle', () => {
    const cyc = [tag('x', 'X', 'y'), tag('y', 'Y', 'x')];
    expect(tagPlaceRows('x', cyc, [place('1', 'A', ['y'])]).map((r) => r.via?.path)).toEqual([['Y']]);
  });

  it('searches names and sub-tags, ignoring case and accents', () => {
    const rows = tagPlaceRows('r', TAGS, PLACES);
    expect(filterTagPlaceRows(rows, 'AME').map((r) => r.id)).toEqual(['2']);
    expect(filterTagPlaceRows(rows, 'pizza').map((r) => r.id)).toEqual(['2', '3']);
    expect(filterTagPlaceRows(rows, '  ')).toBe(rows);
  });
});
