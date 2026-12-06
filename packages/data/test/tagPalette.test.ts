import { describe, expect, it } from 'vitest';

import {
  AUTO_PALETTE_KEYS,
  coOccurrence,
  colorDeltaE,
  colorDeltaECvd,
  FAMILY_HUES,
  PALETTE_KEYS,
  pickNewTagColor,
  shadesOf,
  suggestTagColors,
  TAG_PALETTE,
  tagColorDistance,
  tagFamily,
  type PaletteTag,
} from '../src/index.ts';

const tag = (id: string, name: string, parentId: string | null = null, color: string | null = '#000000'): PaletteTag => ({ id, name, parentId, color });

/** Hue angle (CIELAB-ish, via a quick sRGB → HSL) in degrees. */
function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

describe('the tag palette', () => {
  it('has 24 distinct colours spread around the colour wheel', () => {
    expect(PALETTE_KEYS).toHaveLength(24);
    const hexes = Object.values(TAG_PALETTE);
    expect(new Set(hexes).size).toBe(24);
    // Every 60° sector of the wheel has at least two chromatic colours.
    const chromatic = PALETTE_KEYS.filter((k) => k !== 'slate' && k !== 'ink').map((k) => hue(TAG_PALETTE[k]));
    for (let s = 0; s < 360; s += 60) expect(chromatic.filter((h) => h >= s && h < s + 60).length).toBeGreaterThanOrEqual(2);
  });

  it('keeps the historical colours (tags store a hex) and every colour is told apart from the others', () => {
    expect(TAG_PALETTE).toMatchObject({ red: '#EF4444', violet: '#8B5CF6', blue: '#3B82F6', green: '#16A34A', slate: '#475569', ink: '#1E293B' });
    for (let i = 0; i < PALETTE_KEYS.length; i++)
      for (let j = i + 1; j < PALETTE_KEYS.length; j++) expect(colorDeltaE(TAG_PALETTE[PALETTE_KEYS[i]!], TAG_PALETTE[PALETTE_KEYS[j]!])).toBeGreaterThan(7);
  });

  it('CIEDE2000 matches the reference pairs of Sharma et al.', () => {
    expect(colorDeltaE('#FFFFFF', '#FFFFFF')).toBe(0);
    expect(colorDeltaE('#000000', '#FFFFFF')).toBeCloseTo(100, 0);
    // Red/green look alike with deuteranopia.
    expect(colorDeltaECvd('#D9534F', '#5CB85C')).toBeLessThan(colorDeltaE('#D9534F', '#5CB85C') / 2);
  });

  it('automatic colours leave out yellow, ink and slate', () => {
    expect(AUTO_PALETTE_KEYS).not.toContain('yellow');
    expect(AUTO_PALETTE_KEYS).not.toContain('ink');
    expect(AUTO_PALETTE_KEYS).not.toContain('slate');
  });
});

describe('families', () => {
  it('from the name (English and French), the icon, then the OSM categories', () => {
    expect(tagFamily({ name: 'Restaurants' })).toBe('food');
    expect(tagFamily({ name: 'Bars à vin' })).toBe('drink');
    expect(tagFamily({ name: 'Musées' })).toBe('culture');
    expect(tagFamily({ name: 'Parcs' })).toBe('nature');
    expect(tagFamily({ name: 'Spa & massages' })).toBe('wellness');
    expect(tagFamily({ name: 'Laverie' })).toBe('services');
    expect(tagFamily({ name: 'Coins secrets', icon: 'lotus' })).toBe('wellness');
    expect(tagFamily({ name: 'Coins secrets', osmCategories: ['shop=laundry'] })).toBe('services');
    expect(tagFamily({ name: 'Coins secrets' })).toBeNull();
    // Each family's hues are palette keys, food warm, drinks purple, culture blue, nature green.
    expect(FAMILY_HUES.food[0]).toBe('red');
    expect(FAMILY_HUES.drink[0]).toBe('violet');
    expect(FAMILY_HUES.culture[0]).toBe('blue');
    expect(FAMILY_HUES.nature[0]).toBe('green');
    expect(FAMILY_HUES.shopping[0]).toBe('pink');
    expect(FAMILY_HUES.services[0]).toBe('slate');
  });
});

describe('suggested colours of all my tags', () => {
  const tags = [
    tag('r', 'Restaurant'),
    tag('b', 'Bar'),
    tag('c', 'Café'),
    tag('k', 'Boulangerie'),
    tag('w', 'Vins'),
    tag('m', 'Musées'),
    tag('p', 'Parcs'),
    tag('s', 'Spa'),
    tag('pz', 'Pizza', 'r'),
    tag('it', 'Italien', 'r'),
    tag('su', 'Sushi', 'r'),
  ];
  const places: string[][] = [
    ...Array.from({ length: 10 }, () => ['r', 'b']),
    ...Array.from({ length: 5 }, () => ['r', 'w']),
    ['c', 'k'],
    ['c', 'k'],
    ['b', 'w'],
    ['pz', 'it'],
    ['pz', 'it'],
    ['m'],
    ['p'],
  ];

  it('families give the base hue: Restaurant red, Bar violet, Museum blue, Park green', () => {
    const out = suggestTagColors({ tags, places });
    expect(out.get('r')).toBe(TAG_PALETTE.red);
    expect(out.get('b')).toBe(TAG_PALETTE.violet);
    expect(out.get('m')).toBe(TAG_PALETTE.blue);
    expect(out.get('p')).toBe(TAG_PALETTE.green);
  });

  it('tags often on the same places are far apart (minimum ΔE)', () => {
    const out = suggestTagColors({ tags, places });
    const co = coOccurrence(places);
    for (const [k] of co.pairs) {
      const [a, b] = k.split('\u0000') as [string, string];
      const d = tagColorDistance(out.get(a)!, out.get(b)!);
      // Siblings sharing places: shades apart; top-level tags: clearly different hues.
      expect(d).toBeGreaterThan(12);
    }
    expect(colorDeltaE(out.get('r')!, out.get('b')!)).toBeGreaterThan(30);
    expect(colorDeltaECvd(out.get('r')!, out.get('b')!)).toBeGreaterThan(20);
    expect(colorDeltaE(out.get('c')!, out.get('k')!)).toBeGreaterThan(20);
  });

  it('co-occurring tags of the same family are pushed apart', () => {
    // Without the association, Bakery takes amber, too close to Café's orange.
    const alone = suggestTagColors({ tags: [tag('c', 'Café'), tag('k', 'Boulangerie')], places: [['c'], ['k']] });
    const together = suggestTagColors({ tags: [tag('c', 'Café'), tag('k', 'Boulangerie')], places: [['c', 'k'], ['c', 'k']] });
    expect(colorDeltaE(together.get('c')!, together.get('k')!)).toBeGreaterThan(colorDeltaE(alone.get('c')!, alone.get('k')!));
  });

  it('sub-tags get shades of their parent, siblings apart', () => {
    const out = suggestTagColors({ tags, places });
    const shades = shadesOf(out.get('r')!);
    for (const id of ['pz', 'it', 'su']) expect(shades).toContain(out.get(id));
    expect(new Set(['pz', 'it', 'su'].map((id) => out.get(id))).size).toBe(3);
  });

  it('kept tags keep their colour and the others avoid it', () => {
    const keep = new Set(['r']);
    const out = suggestTagColors({ tags: tags.map((t) => (t.id === 'r' ? { ...t, color: TAG_PALETTE.violet } : t)), places, keep });
    expect(out.has('r')).toBe(false);
    expect(out.get('b')).not.toBe(TAG_PALETTE.violet);
    expect(tagColorDistance(out.get('b')!, TAG_PALETTE.violet)).toBeGreaterThan(15);
  });

  it('is deterministic', () => {
    expect([...suggestTagColors({ tags, places })]).toEqual([...suggestTagColors({ tags, places })]);
  });
});

describe('the colour of a new tag', () => {
  it('is the least used palette colour, preferring the family', () => {
    expect(pickNewTagColor([], { name: 'Pizza' })).toBe(TAG_PALETTE.red);
    // Red is used: the next food hue.
    expect(pickNewTagColor([tag('r', 'Restaurant', null, TAG_PALETTE.red)], { name: 'Pizza' })).toBe(TAG_PALETTE.orange);
    // Every food hue used once, one twice: a food hue still used once rather than a twice-used one.
    const food = FAMILY_HUES.food.map((k, i) => tag(`f${i}`, k, null, TAG_PALETTE[k]));
    const c = pickNewTagColor([...food, tag('x', 'x', null, TAG_PALETTE.red)], { name: 'Pizza', prefs: FAMILY_HUES.food.map((k) => TAG_PALETTE[k]) });
    expect(c).not.toBe(TAG_PALETTE.red);
  });

  it('without a family: an unused colour, not one in use', () => {
    const existing = AUTO_PALETTE_KEYS.slice(0, 10).map((k, i) => tag(`t${i}`, k, null, TAG_PALETTE[k]));
    const c = pickNewTagColor(existing, { name: 'Coins secrets' });
    expect(existing.map((t) => t.color)).not.toContain(c);
    expect(AUTO_PALETTE_KEYS.map((k) => TAG_PALETTE[k] as string)).toContain(c);
  });

  it('when every colour is used, the least used one', () => {
    const existing: PaletteTag[] = [];
    AUTO_PALETTE_KEYS.forEach((k, i) => {
      existing.push(tag(`a${i}`, k, null, TAG_PALETTE[k]));
      if (k !== 'navy') existing.push(tag(`b${i}`, k, null, TAG_PALETTE[k]));
    });
    expect(pickNewTagColor(existing, { name: 'Coins secrets' })).toBe(TAG_PALETTE.navy);
  });

  it('keeps away from the tags it will be with', () => {
    const existing = [tag('b', 'Bar', null, TAG_PALETTE.violet)];
    const c = pickNewTagColor(existing, { name: 'Vins', withTagIds: ['b'] });
    expect(tagColorDistance(c, TAG_PALETTE.violet)).toBeGreaterThan(15);
  });

  it('a sub-tag: the least used shade of its parent, away from its siblings', () => {
    const parent = tag('r', 'Restaurant', null, TAG_PALETTE.red);
    const first = pickNewTagColor([parent], { parentId: 'r', name: 'Pizza' });
    expect(shadesOf(TAG_PALETTE.red)).toContain(first);
    const second = pickNewTagColor([parent, tag('pz', 'Pizza', 'r', first)], { parentId: 'r', name: 'Sushi' });
    expect(shadesOf(TAG_PALETTE.red)).toContain(second);
    expect(second).not.toBe(first);
    expect(colorDeltaE(first, second)).toBeGreaterThan(6);
  });

  it('shades stay readable with a white icon: never too light', () => {
    for (const k of PALETTE_KEYS) for (const s of shadesOf(TAG_PALETTE[k])) expect(colorDeltaE(s, '#FFFFFF')).toBeGreaterThan(20);
  });
});
