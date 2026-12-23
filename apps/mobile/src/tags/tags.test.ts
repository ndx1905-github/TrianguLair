import { describe, expect, it } from 'vitest';
import type { FriendTagRow } from '@triangulair/data';

import type { AppTag } from '../places/model';
import { PALETTE } from '../theme/tags';
import { buildFriendTagIndex, friendPickerTags, friendTagGroupKey, friendTagKey, FRIEND_TAG_ID, isCuisineName, normalizeTagName, resolveFriendTag } from './friendTags';
import { pickerModel } from './picker';
import { matchPlace, summarize, expandTagSelection, type FilterablePlace } from '../places/filters';
import { colorDeltaE, shadesOf, tagColorDistance } from '@triangulair/data';

import { applyCuisinePlans } from './cuisine';
import { ALL_TAG_ICONS, ICON_GROUPS } from './iconSet';
import { suggestIcon, suggestTagStyle, suggestTagStyles } from './suggest';
import { buildTagTree, canReparent, descendantIds, parentOptions, placeCounts, tagDeletionPreview, tagPath, validateTagName } from './tree';

const tag = (id: string, name: string, parentId: string | null = null, color: string = PALETTE.red): AppTag => ({ id, name, color, icon: 'restaurant', parentId, osmCategories: [] });
const TAGS = [tag('r', 'Restaurant'), tag('p', 'Pizza', 'r', PALETTE.orange), tag('n', 'Napolitaine', 'p'), tag('b', 'Bar', null, PALETTE.violet), tag('a', 'Asiatique', 'r')];

describe('tag tree', () => {
  it('orders parents before children, siblings by name, with paths and depth', () => {
    expect(buildTagTree(TAGS).map((n) => `${'  '.repeat(n.depth)}${n.tag.name}`)).toEqual(['Bar', 'Restaurant', '  Asiatique', '  Pizza', '    Napolitaine']);
    expect(buildTagTree(TAGS).find((n) => n.tag.id === 'r')?.childCount).toBe(2);
    expect(tagPath('n', new Map(TAGS.map((t) => [t.id, t])))).toBe('Restaurant › Pizza › Napolitaine');
  });

  it('survives a cycle and an unknown parent (shown at the root)', () => {
    const cyc = [tag('x', 'X', 'y'), tag('y', 'Y', 'x'), tag('z', 'Z', 'gone')];
    const tree = buildTagTree(cyc);
    expect(tree).toHaveLength(3);
    expect(tree.filter((n) => n.depth === 0).map((n) => n.tag.id).sort()).toEqual(['x', 'z']);
    expect(tagPath('x', new Map(cyc.map((t) => [t.id, t])))).toBe('Y › X');
  });

  it('never offers a parent that would create a cycle', () => {
    expect([...descendantIds('r', TAGS)].sort()).toEqual(['a', 'n', 'p']);
    expect(canReparent('r', 'n', TAGS)).toBe(false);
    expect(canReparent('r', 'r', TAGS)).toBe(false);
    expect(canReparent('n', 'b', TAGS)).toBe(true);
    expect(canReparent('n', null, TAGS)).toBe(true);
    expect(parentOptions('p', TAGS).map((n) => n.tag.id)).toEqual(['b', 'r', 'a']);
    expect(parentOptions(null, TAGS)).toHaveLength(5);
  });

  it('checks names: empty, too long, duplicate among siblings only (accents and case ignored)', () => {
    expect(validateTagName('  ', null, TAGS)).toBe('empty');
    expect(validateTagName('x'.repeat(41), null, TAGS)).toBe('tooLong');
    expect(validateTagName('bar', null, TAGS)).toBe('duplicate');
    expect(validateTagName('PIZZA', 'r', TAGS)).toBe('duplicate');
    expect(validateTagName('Pizza', 'b', TAGS)).toBeNull();
    expect(validateTagName('Pizza', 'r', TAGS, 'p')).toBeNull(); // renaming itself
  });

  it('counts places per tag, sub-tags included, each place once', () => {
    const counts = placeCounts(TAGS, [['n'], ['p', 'n'], ['b'], ['a', 'b'], []]);
    expect(Object.fromEntries(counts)).toEqual({ n: 2, p: 2, r: 3, b: 2, a: 1 });
  });

  it('previews a deletion: a sub-tag gives its places to its parent, a top-level tag is taken off', () => {
    const places = [['n'], ['p', 'n'], ['p'], ['b'], []];
    const sub = tagDeletionPreview('p', TAGS, places);
    expect(sub).toMatchObject({ kind: 'inherited', places: 2, subTags: 1 });
    expect(sub.kind === 'inherited' && sub.parent.id).toBe('r');
    expect(tagDeletionPreview('r', TAGS, places)).toEqual({ kind: 'top-level', places: 0, subTags: 2 });
    expect(tagDeletionPreview('b', TAGS, places)).toEqual({ kind: 'top-level', places: 1, subTags: 0 });
    // A parent no longer among my tags (in the trash): deleted like a top-level tag.
    expect(tagDeletionPreview('p', TAGS.filter((t) => t.id !== 'r'), places).kind).toBe('top-level');
  });
});

describe('suggested color and icon', () => {
  it('from keywords, English and French, accents ignored', () => {
    expect(suggestTagStyle('Pizzerias').icon).toBe('pizza');
    expect(suggestTagStyle('Musées').icon).toBe('museum');
    expect(suggestTagStyle('Sushi bar').icon).toBe('noodles');
    expect(suggestTagStyle('Bars à cocktails').icon).toBe('bar');
    expect(suggestTagStyle('Coins secrets').icon).toBe('fallback');
    // The new icons: lotus for spa and massage, a washing machine for laundries.
    expect(suggestTagStyle('Spa & massages').icon).toBe('lotus');
    expect(suggestTagStyle('Hammam').icon).toBe('lotus');
    expect(suggestTagStyle('Laveries').icon).toBe('laundry');
    expect(suggestTagStyle('Pressing').icon).toBe('laundry');
    expect(suggestTagStyle('Brunch').icon).toBe('egg');
    expect(suggestTagStyle('Pharmacies').icon).toBe('pharmacy');
    expect(suggestTagStyle('Aéroports').icon).toBe('airplane');
  });

  it('a new tag gets the least used color, preferring its family', () => {
    expect(suggestTagStyle('Pizza', []).color).toBe(PALETTE.red);
    // Red is taken: the next food color, unused.
    expect(suggestTagStyle('Pizza', [{ color: PALETTE.red }]).color).toBe(PALETTE.orange);
    // No family: an unused palette color.
    const c = suggestTagStyle('Coins secrets', [{ color: PALETTE.red }, { color: PALETTE.pink }]).color;
    expect([PALETTE.red, PALETTE.pink]).not.toContain(c);
    expect(Object.values(PALETTE)).toContain(c);
    // A bar keeps away from a restaurant red: violet.
    expect(suggestTagStyle('Bar', [{ color: PALETTE.red }]).color).toBe(PALETTE.violet);
  });

  it('a new sub-tag gets a shade of its parent, away from its siblings', () => {
    const tags = [tag('r', 'Restaurant')];
    const pizza = suggestTagStyle('Pizza', tags, { parentId: 'r' }).color;
    expect(shadesOf(PALETTE.red)).toContain(pizza);
    const sushi = suggestTagStyle('Sushi', [...tags, tag('p', 'Pizza', 'r', pizza)], { parentId: 'r' }).color;
    expect(shadesOf(PALETTE.red)).toContain(sushi);
    expect(colorDeltaE(pizza, sushi)).toBeGreaterThan(6);
  });

  it('an icon from the name, else from an OSM category', () => {
    expect(suggestIcon({ name: 'Coins secrets', osmCategories: ['shop=laundry'] })).toBe('laundry');
    expect(suggestIcon({ name: 'Détente', osmCategories: ['leisure=spa'] })).toBe('lotus');
    expect(suggestIcon({ name: 'Coins secrets' })).toBeNull();
    for (const name of ['Activités', 'Activity', 'Activities', 'Loisirs', 'Leisure']) expect(suggestIcon({ name })).toBe('activity');
    expect(suggestIcon({ name: 'Activités sportives' })).toBe('sport');
  });
});

describe('"Suggest colors": the preview', () => {
  const mine: AppTag[] = [
    { id: 'r', name: 'Restaurant', color: PALETTE.violet, icon: 'restaurant', parentId: null, osmCategories: [] },
    { id: 'b', name: 'Bar', color: PALETTE.indigo, icon: 'bar', parentId: null, osmCategories: [] },
    { id: 'm', name: 'Musées', color: PALETTE.blue, icon: 'museum', parentId: null, osmCategories: [] },
    { id: 's', name: 'Spa', color: PALETTE.pink, icon: 'fallback', parentId: null, osmCategories: [] },
    { id: 'p', name: 'Pizza', color: PALETTE.orange, icon: 'pizza', parentId: 'r', osmCategories: [] },
  ];
  const places = [['r', 'b'], ['r', 'b'], ['r', 'b'], ['m'], ['p'], ['s']];

  it('one row per tag in tree order, with the suggested color and an icon for tags without one', () => {
    const rows = suggestTagStyles(mine, places);
    expect(rows.map((r) => r.tag.name)).toEqual(['Bar', 'Musées', 'Restaurant', 'Pizza', 'Spa']);
    const by = new Map(rows.map((r) => [r.tag.id, r]));
    expect(by.get('r')).toMatchObject({ color: PALETTE.red, changed: true, icon: null });
    expect(by.get('b')).toMatchObject({ color: PALETTE.violet, changed: true });
    // Already right: unchanged.
    expect(by.get('m')).toMatchObject({ color: PALETTE.blue, changed: false, icon: null });
    // No icon: lotus suggested.
    expect(by.get('s')?.icon).toBe('lotus');
    // The sub-tag: a shade of the parent's new red.
    expect(shadesOf(PALETTE.red)).toContain(by.get('p')!.color);
    expect(tagColorDistance(by.get('r')!.color, by.get('b')!.color)).toBeGreaterThan(30);
  });

  it('an unticked tag keeps its color, and the others avoid it', () => {
    const rows = suggestTagStyles(mine, places, new Set(['r']));
    const by = new Map(rows.map((r) => [r.tag.id, r]));
    expect(by.get('r')).toMatchObject({ color: PALETTE.violet, changed: false });
    expect(by.get('b')!.color).not.toBe(PALETTE.violet);
    expect(tagColorDistance(by.get('b')!.color, PALETTE.violet)).toBeGreaterThan(15);
    // Pizza: a shade of the kept violet.
    expect(shadesOf(PALETTE.violet)).toContain(by.get('p')!.color);
  });
});

describe('icon set', () => {
  it('offers the new icons in the picker, each once', () => {
    for (const i of ['activity', 'lotus', 'laundry', 'steak', 'cake', 'mountain', 'pharmacy', 'airplane', 'friends'] as const) expect(ALL_TAG_ICONS).toContain(i);
    expect(new Set(ALL_TAG_ICONS).size).toBe(ALL_TAG_ICONS.length);
    expect(ICON_GROUPS.find((g) => g.id === 'wellness')?.icons[0]).toBe('lotus');
    expect(ICON_GROUPS.find((g) => g.id === 'services')?.icons[0]).toBe('laundry');
  });
});

describe("friends' tags", () => {
  it('normalizes case, accents, plurals and synonyms', () => {
    expect(normalizeTagName('Restos')).toBe('restaurant');
    expect(normalizeTagName('BARS')).toBe('bar');
    expect(normalizeTagName('Musées')).toBe('museum');
    expect(normalizeTagName('Gâteaux')).toBe(normalizeTagName('gâteau'));
    expect(normalizeTagName('Journaux')).toBe('journal');
    expect(normalizeTagName('Point de vue')).toBe('viewpoint');
    expect(friendTagKey('lea', 'Rooftop')).toBe(friendTagKey('lea', 'ROOFTOP'));
  });

  it('manual mapping first, then name; a mapping to a deleted tag is ignored', () => {
    const maps = [{ personId: 'lea', theirTag: 'Bouffe', myTagId: 'b' }, { personId: 'lea', theirTag: 'Old', myTagId: 'gone' }];
    expect(resolveFriendTag('lea', 'bouffe', TAGS, maps)).toEqual({ tagId: 'b', via: 'manual' });
    expect(resolveFriendTag('max', 'Bouffe', TAGS, maps)).toEqual({ tagId: 'r', via: 'name' }); // synonym of restaurant
    expect(resolveFriendTag('lea', 'Pizzas', TAGS, maps)).toEqual({ tagId: 'p', via: 'name' });
    expect(resolveFriendTag('lea', 'Old', TAGS, maps)).toBeNull();
    expect(resolveFriendTag('lea', 'Rooftop', TAGS, maps)).toBeNull();
  });

  it('indexes places: mapped tags become mine, the others keep their color; clashes flagged', () => {
    const rows: FriendTagRow[] = [
      { personId: 'lea', saveId: 's1', placeId: 'p1', name: 'Bars', color: null, icon: null },
      { personId: 'lea', saveId: 's1', placeId: 'p1', name: 'Rooftop', color: PALETTE.violet, icon: 'view' },
      { personId: 'lea', saveId: 's2', placeId: 'p2', name: 'Rooftop', color: PALETTE.violet, icon: 'view' },
    ];
    const idx = buildFriendTagIndex(rows, TAGS, [], (id) => (id === 'lea' ? 'Léa' : id));
    expect(idx.byPlace.get('p1')).toEqual({
      mapped: ['b'],
      unmapped: [{ key: friendTagKey('lea', 'Rooftop'), group: friendTagGroupKey('Rooftop'), personId: 'lea', name: 'Rooftop', color: PALETTE.violet, icon: 'view' }],
    });
    expect(idx.entries.map((e) => [e.name, e.count, e.match?.tagId ?? null, e.clashWith])).toEqual([
      ['Rooftop', 2, null, 'b'], // same violet as my Bar
      ['Bars', 1, 'b', null],
    ]);
    expect(idx.entries[0]!.personName).toBe('Léa');
  });
});

describe("friends' tags: one chip per tag across friends, sub-tags only inside their parent", () => {
  const MY = [tag('r', 'Restaurant'), tag('th', 'Thaï', 'r'), tag('s', 'Snack', null, PALETTE.amber)];
  const rows: FriendTagRow[] = [
    // Léa's tree says the path; Sam's older app sends the name only; Max uses another spelling.
    { personId: 'lea', saveId: 's1', placeId: 'p1', name: 'Italienne', color: PALETTE.green, icon: 'restaurant', parent: 'Restaurant' },
    { personId: 'sam', saveId: 's2', placeId: 'p1', name: 'italienne', color: null, icon: null },
    { personId: 'max', saveId: 's3', placeId: 'p2', name: 'ITALIENNE', color: PALETTE.blue, icon: null },
    // A name of one of my sub-tags: mapped to mine (already in its place).
    { personId: 'sam', saveId: 's4', placeId: 'p3', name: 'thai', color: null, icon: null },
    // A known cuisine without a path: under Restaurant.
    { personId: 'max', saveId: 's5', placeId: 'p4', name: 'Française', color: PALETTE.blue, icon: null },
    // Someone else's tree: "Sorties › Concerts" (no such parent of mine).
    { personId: 'lea', saveId: 's6', placeId: 'p5', name: 'Concerts', color: PALETTE.pink, icon: 'music', parent: 'Sorties' },
    // Neither: top level.
    { personId: 'lea', saveId: 's7', placeId: 'p6', name: 'Rooftop', color: PALETTE.cyan, icon: 'view' },
  ];
  const idx = buildFriendTagIndex(rows, MY, [], (id) => id);

  it('knows cuisines in both languages, not the kinds of places', () => {
    expect(isCuisineName('Thaï')).toBe(true);
    expect(isCuisineName('Italian')).toBe(true);
    expect(isCuisineName('Française')).toBe(true);
    expect(isCuisineName('Boulangerie')).toBe(false);
    expect(isCuisineName('Rooftop')).toBe(false);
  });

  it('groups by name and path, maps my sub-tags, nests cuisines under Restaurant', () => {
    const g = (place: string) => idx.byPlace.get(place)!;
    const italian = friendTagGroupKey('Italienne', 'Restaurant');
    expect(g('p1').unmapped.map((u) => u.group)).toEqual([italian, italian]);
    expect(g('p2').unmapped[0]!.group).toBe(italian);
    // Under my Restaurant: the place is found there too.
    expect(g('p1').mapped).toEqual(['r']);
    expect(g('p3')).toEqual({ mapped: ['th'], unmapped: [] });
    expect(g('p4').unmapped[0]).toMatchObject({ name: 'Française', parent: 'Restaurant' });
    expect(g('p5').unmapped[0]).toMatchObject({ parent: 'Sorties', parentGroup: friendTagGroupKey('Sorties') });
    expect(g('p6').unmapped[0]!.parent).toBeUndefined();
  });

  it('the filter summary: no friend names, one count per place, the friends\' parent as a chip', () => {
    const places: FilterablePlace[] = ['p1', 'p2', 'p4', 'p5', 'p6'].map((id) => ({
      tagIds: idx.byPlace.get(id)!.mapped,
      info: null,
      mine: false,
      friendTags: idx.byPlace.get(id)!.unmapped,
    }));
    const sum = summarize(places, { tagIds: [], criteria: [] }, MY, new Date(2026, 9, 24, 12));
    const chips = new Map(sum.friendTags.map((c) => [c.name, c]));
    expect(chips.get('Italienne')).toMatchObject({ count: 2, parentTagId: 'r', parentKey: null, color: PALETTE.green });
    expect(chips.get('Française')).toMatchObject({ count: 1, parentTagId: 'r' });
    expect(chips.get('Sorties')).toMatchObject({ count: 1, parentKey: null, parentTagId: null });
    expect(chips.get('Concerts')).toMatchObject({ count: 1, parentKey: friendTagGroupKey('Sorties') });
    expect(chips.get('Rooftop')).toMatchObject({ count: 1, parentKey: null, parentTagId: null });
    expect(sum.tags.find((x) => x.tag.id === 'r')?.count).toBe(3);

    // In the picker, merged with mine: sub-tags only inside their parent.
    const model = pickerModel([...MY, ...friendPickerTags(sum.friendTags)], []);
    const top = model.levels.get('')!.map((it) => it.tag.name).sort();
    expect(top).toEqual(['Restaurant', 'Rooftop', 'Snack', 'Sorties']);
    expect(model.levels.get('r')!.map((it) => it.tag.name).sort()).toEqual(['Française', 'Italienne', 'Thaï']);
    expect(model.levels.get(FRIEND_TAG_ID + friendTagGroupKey('Sorties'))!.map((it) => it.tag.name)).toEqual(['Concerts']);

    // Choosing the friends' parent finds its sub-tags' places; choosing the merged chip, every friend's.
    const ctx = (f: { tagIds: string[] }) => ({ tagSet: expandTagSelection(f.tagIds, MY), now: new Date() });
    const f1 = { tagIds: [], criteria: [], friendTags: [friendTagGroupKey('Sorties')] };
    expect(places.map((p) => matchPlace(p, f1, ctx(f1)))).toEqual(['nomatch', 'nomatch', 'nomatch', 'match', 'nomatch']);
    const f2 = { tagIds: [], criteria: [], friendTags: [friendTagGroupKey('Italienne', 'Restaurant')] };
    expect(places.map((p) => matchPlace(p, f2, ctx(f2)))).toEqual(['match', 'match', 'nomatch', 'nomatch', 'nomatch']);
  });
});

describe('cuisine sub-tags get a color', () => {
  it('each new one a different shade of its parent', () => {
    const created: { name: string; parentId: string; color?: string }[] = [];
    const w = { createTag: (i: { name: string; parentId: string; color?: string }) => (created.push(i), `n${created.length}`), addSaveTag: () => {} };
    const parent = { id: 'r', name: 'Restaurant', parentId: null, osmCategories: [] };
    const plan = { parent, items: [{ value: 'italian', name: 'Italian', tagId: null }, { value: 'pizza', name: 'Pizza', tagId: null }] };
    applyCuisinePlans(w, [{ placeId: 'p1', plan }], [tag('r', 'Restaurant')]);
    expect(created).toHaveLength(2);
    for (const c of created) expect(shadesOf(PALETTE.red)).toContain(c.color);
    expect(created[0]!.color).not.toBe(created[1]!.color);
  });
});
