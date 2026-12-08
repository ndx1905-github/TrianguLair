import { describe, expect, it } from 'vitest';

import type { AppTag } from '../places/model';
import { PALETTE } from '../theme/tags';
import { breadcrumb, levelItems, liveLevel, newTagAtLevel, pickerModel, sameNameAtLevel, searchTags } from './picker';

const tag = (id: string, name: string, parentId: string | null = null, color: string = PALETTE.red): AppTag => ({ id, name, color, icon: 'restaurant', parentId, osmCategories: [] });
const TAGS = [
  tag('r', 'Restaurant'),
  tag('i', 'Italian', 'r'),
  tag('p', 'Pizza', 'i'),
  tag('j', 'Japanese', 'r'),
  tag('b', 'Bar', null, PALETTE.violet),
  tag('w', 'Wine bar', 'b'),
  tag('m', 'Museum', null, PALETTE.blue),
];
const names = (items: readonly { tag: AppTag }[]) => items.map((x) => x.tag.name);

describe('tag picker model', () => {
  it('shows the top level first, then the sub-tags of a tag, by name, with their sub-tag counts', () => {
    const m = pickerModel(TAGS, []);
    expect(names(levelItems(m, null))).toEqual(['Bar', 'Museum', 'Restaurant']);
    expect(levelItems(m, null).map((x) => x.childCount)).toEqual([1, 0, 2]);
    expect(names(levelItems(m, 'r'))).toEqual(['Italian', 'Japanese']);
    expect(names(levelItems(m, 'i'))).toEqual(['Pizza']);
    expect(levelItems(m, 'm')).toEqual([]);
  });

  it('marks a tag selected, and its ancestors partly selected (a sub-tag does not need its parent)', () => {
    const m = pickerModel(TAGS, ['p', 'b']);
    const state = (id: string) => m.item(id)?.state;
    expect(state('p')).toBe('on');
    expect(state('i')).toBe('partial');
    expect(state('r')).toBe('partial');
    expect(m.item('r')?.selectedBelow).toBe(1);
    expect(state('j')).toBe('off');
    expect(state('b')).toBe('on');
    expect(state('w')).toBe('off');
    // Parent and sub-tag both chosen: the parent is "on", counting its chosen sub-tags.
    const both = pickerModel(TAGS, ['r', 'i', 'j']);
    expect(both.item('r')?.state).toBe('on');
    expect(both.item('r')?.selectedBelow).toBe(2);
  });

  it('gives the breadcrumb of a level, and falls back to the top when its tag is gone', () => {
    const m = pickerModel(TAGS, []);
    expect(names(breadcrumb(m, 'i').map((tag) => ({ tag })))).toEqual(['Restaurant', 'Italian']);
    expect(breadcrumb(m, null)).toEqual([]);
    expect(liveLevel(m, 'i')).toBe('i');
    expect(liveLevel(pickerModel(TAGS.filter((x) => x.id !== 'i'), []), 'i')).toBeNull();
  });

  it('shows a tag whose parent is not in the list (filtered out, trashed, a cycle) at the top', () => {
    const m = pickerModel([tag('i', 'Italian', 'gone'), tag('x', 'X', 'y'), tag('y', 'Y', 'x')], ['y']);
    expect(names(levelItems(m, null))).toEqual(['Italian', 'X']);
    expect(names(levelItems(m, 'x'))).toEqual(['Y']);
    expect(m.item('x')?.state).toBe('partial');
  });

  it('searches every level, accents and case ignored, with each match’s path', () => {
    const m = pickerModel(TAGS, ['i']);
    const hits = searchTags(m, 'ital');
    expect(hits.map((h) => h.path.join(' › '))).toEqual(['Restaurant › Italian']);
    expect(hits[0]?.state).toBe('on');
    // Names starting with the text first, then a word of the name, then the path.
    expect(names(searchTags(m, 'bar'))).toEqual(['Bar', 'Wine bar']);
    expect(names(searchTags(pickerModel([...TAGS, tag('c', 'Café', 'r')], []), 'CAFE'))).toEqual(['Café']);
    // Several words: all in the path, one in the name.
    expect(names(searchTags(m, 'rest piz'))).toEqual(['Pizza']);
    expect(searchTags(m, '  ')).toEqual([]);
    expect(searchTags(m, 'zzz')).toEqual([]);
  });

  it('creates a tag at the level shown: a sub-tag in a shade of its parent, or a top-level tag', () => {
    const sub = newTagAtLevel(' Thai ', 'r', TAGS);
    expect(sub).toMatchObject({ draft: { name: 'Thai', parentId: 'r' } });
    const color = 'draft' in sub ? sub.draft.color : '';
    expect(color).not.toBe(PALETTE.red);
    expect(color).toMatch(/^#[0-9A-F]{6}$/i);
    expect(newTagAtLevel('Park', null, TAGS)).toMatchObject({ draft: { name: 'Park', parentId: null } });
    // Same rules as tag management: unique among siblings only.
    expect(newTagAtLevel('italian', 'r', TAGS)).toEqual({ problem: 'duplicate' });
    expect(newTagAtLevel('Italian', null, TAGS)).toMatchObject({ draft: { parentId: null } });
    expect(newTagAtLevel('   ', null, TAGS)).toEqual({ problem: 'empty' });
    expect(sameNameAtLevel(pickerModel(TAGS, []), 'japanese', 'r')?.tag.id).toBe('j');
    expect(sameNameAtLevel(pickerModel(TAGS, []), 'japanese', null)).toBeUndefined();
  });
});
