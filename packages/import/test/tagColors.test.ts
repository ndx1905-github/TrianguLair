import { describe, expect, it } from 'vitest';

import { colorDeltaE, TAG_PALETTE, tagColorDistance } from '@triangulair/data';

import { DEFAULT_TAG_COLORS, proposeTagActions, type ImportedPlace, type SourceTag } from '../src/index.ts';

const rec = (id: string, name: string, color: string, parentId: string | null = null) =>
  ({ id, name, parentId, color, icon: null, osmCategories: [], active: true, deletedAt: null, createdAt: 0, updatedAt: 0 }) as never;
const place = (i: number, tags: string[]): ImportedPlace => ({ key: `p${i}`, name: `Place ${i}`, lat: 48, lon: 2, tags, ids: {} }) as ImportedPlace;
const colorOf = (entries: ReturnType<typeof proposeTagActions>, key: string) => {
  const a = entries.find((e) => e.source.key === key)!.action;
  return a.kind === 'create' ? a.color : null;
};

describe('colors of the tags an import creates', () => {
  it('a source color is kept; the others come from the palette, least used first', () => {
    const mine = [rec('r', 'Restaurant', TAG_PALETTE.red), rec('b', 'Bar', TAG_PALETTE.violet)];
    const tags: SourceTag[] = [{ key: 'Mine', name: 'Mine', color: '#123456' }, { key: 'Pizza', name: 'Pizza' }, { key: 'Coins secrets', name: 'Coins secrets' }];
    const out = proposeTagActions(tags, [place(0, ['Mine']), place(1, ['Pizza']), place(2, ['Coins secrets'])], mine);
    expect(colorOf(out, 'Mine')).toBe('#123456');
    // Pizza: food, but red is taken by Restaurant → the next food hue, unused.
    expect(colorOf(out, 'Pizza')).toBe(TAG_PALETTE.orange);
    const other = colorOf(out, 'Coins secrets')!;
    expect(DEFAULT_TAG_COLORS).toContain(other);
    expect([TAG_PALETTE.red, TAG_PALETTE.violet, TAG_PALETTE.orange]).not.toContain(other);
  });

  it('tags on the same places in the file get clearly different colors', () => {
    const tags: SourceTag[] = [{ key: 'Vins', name: 'Vins' }, { key: 'Cocktails', name: 'Cocktails' }, { key: 'Bières', name: 'Bières' }];
    const places = [0, 1, 2, 3].map((i) => place(i, ['Vins', 'Cocktails', 'Bières']));
    const out = proposeTagActions(tags, places, []);
    const c = tags.map((t) => colorOf(out, t.key)!);
    expect(new Set(c).size).toBe(3);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(tagColorDistance(c[i]!, c[j]!)).toBeGreaterThan(12);
  });

  it('a new sub-tag gets a shade of its parent', () => {
    const tags: SourceTag[] = [{ key: 'food', name: 'Food', color: '#EF4444' }, { key: 'pizza', name: 'Pizza', parentKey: 'food' }, { key: 'sushi', name: 'Sushi', parentKey: 'food' }];
    const out = proposeTagActions(tags, [place(0, ['pizza']), place(1, ['sushi'])], [], {});
    const pizza = colorOf(out, 'pizza')!;
    const sushi = colorOf(out, 'sushi')!;
    expect(DEFAULT_TAG_COLORS).not.toContain(pizza);
    expect(colorDeltaE(pizza, '#EF4444')).toBeGreaterThan(9);
    expect(colorDeltaE(pizza, '#EF4444')).toBeLessThan(40);
    expect(colorDeltaE(pizza, sushi)).toBeGreaterThan(6);
  });

  it('my own export keeps tags without a color as they were', () => {
    const out = proposeTagActions([{ key: 'x', name: 'X' }], [place(0, ['x'])], [], { paletteForMissing: false });
    expect(colorOf(out, 'x')).toBeNull();
  });
});
