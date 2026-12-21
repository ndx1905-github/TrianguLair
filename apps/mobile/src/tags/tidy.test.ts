import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { DataStore, type TagRecord } from '@triangulair/data';

import { SqlJsDriver } from '../data/sqljsDriver';
import { buildPin } from '../pins/build';
import { placeFacts, placeIcon, toAppTags } from '../places/model';
import { EMPTY_FILTER } from '../places/filters';
import { autoLabels, conceptOf, conceptOfOsm, labelKey, sameConcept, storedName, tagLabel } from './concepts';
import { resolveFriendTag } from './friendTags';
import { analyseTags, applyTidy, describeProposal, editProposal, mergeProposal, moveProposal, undoTidy, type TidyProposal, type TidySave, type TidyTag } from './tidy';
import { MESSY_TAGS } from './tidyFixture';

const SQL = await initSqlJs();

function setup() {
  let n = 0;
  const store = DataStore.open({ driver: new SqlJsDriver(new SQL.Database()), meId: 'ed25519:test-owner', actor: 'ab'.repeat(16), newId: () => `id${String(++n).padStart(8, '0')}` });
  const ids = new Map<string, string>();
  for (const t of MESSY_TAGS) {
    ids.set(t.key, store.createTag({ name: t.name, parentId: t.parent ? ids.get(t.parent)! : null, ...(t.color && { color: t.color }), ...(t.icon && { icon: t.icon }) }));
  }
  const id = (k: string) => ids.get(k)!;
  // Places: one per tag, plus places with two tags of one concept.
  let p = 0;
  const place = (tagKeys: string[], main?: string) => {
    p++;
    store.putSave({
      place: { osm: { type: 'node', id: p }, name: `Place ${p}`, category: 'amenity=restaurant', geometry: { type: 'Point', coordinates: [2.3 + p / 1000, 48.8] } },
      tagIds: tagKeys.map(id),
      ...(main && { mainTagId: id(main) }),
    });
    return `osm:node/${p}`;
  };
  for (const t of MESSY_TAGS) place([t.key]);
  const both = place(['market', 'markets'], 'markets');
  const triple = place(['cafeCoffee', 'restoCafe', 'pizza'], 'restoCafe');
  return { store, id, both, triple };
}

const live = (s: DataStore): TidyTag[] => s.repo.tags().filter((t) => t.active);
const saves = (s: DataStore): TidySave[] =>
  s.repo
    .queryPlaces({ source: 'mine', limit: 10_000 })
    .map((h) => s.repo.getMySaveForPlace(h.id))
    .filter((x): x is NonNullable<typeof x> => !!x && x.deletedAt === null)
    .map((x) => ({ placeId: x.placeId, tagIds: x.tagIds, mainTagId: x.mainTagId }));
const snapshot = (s: DataStore) =>
  saves(s)
    .map((x) => `${x.placeId}:${[...x.tagIds].sort().join(',')}:${x.mainTagId}`)
    .sort();

describe('concepts', () => {
  it('matches labels by concept (accents, case, plurals, feminine, synonyms, OSM values)', () => {
    expect(labelKey('Éthiopienne')).toBe(labelKey('Ethiopien'));
    expect(labelKey('Markets')).toBe(labelKey('market'));
    expect(conceptOf({ name: 'Teahouse' })).toBe(conceptOf({ name: 'Salon de thé' }));
    expect(conceptOf({ name: 'Coffee shop' })).toBe('cafe');
    expect(conceptOf({ name: 'Museum' })).toBe(conceptOf({ name: 'Musée' }));
    expect(conceptOf({ name: 'Grec' }, 'snack')).toBe('kebab');
    expect(conceptOf({ name: 'Grecque' }, 'restaurant')).toBe('greek');
    expect(conceptOfOsm('amenity=cafe')).toBe('cafe');
    expect(conceptOfOsm('cuisine=thai')).toBe('thai');
    expect(sameConcept({ name: 'Glaces' }, { name: 'Ice cream' })).toBe(true);
    expect(sameConcept({ name: 'Rooftop', labels: { fr: 'Toit' } }, { name: 'toit' })).toBe(true);
    expect(sameConcept({ name: 'Pizza' }, { name: 'Pasta' })).toBe(false);
  });

  it('shows a tag in the app language; auto-fills the other language; keeps the name in its language', () => {
    expect(tagLabel({ name: 'African' }, 'fr')).toBe('Africaine');
    expect(tagLabel({ name: 'African' }, 'en')).toBe('African');
    expect(tagLabel({ name: 'Glaces', labels: { fr: 'Glaces', en: 'Gelato' } }, 'en')).toBe('Gelato');
    expect(tagLabel({ name: 'Rooftop' }, 'fr')).toBe('Rooftop');
    expect(tagLabel({ name: 'Café' }, 'en')).toBe('Café');
    expect(autoLabels('Glaces', 'fr')).toEqual({ fr: 'Glaces', en: 'Ice cream' });
    expect(autoLabels('Ice cream', 'fr')).toEqual({ en: 'Ice cream', fr: 'Glaces' });
    expect(autoLabels('Rooftop', 'en')).toEqual({ en: 'Rooftop' });
    // Renaming the English label of a French tag keeps its name; renaming the French one moves it.
    const t = { name: 'Glaces', labels: { fr: 'Glaces', en: 'Ice cream' } };
    expect(storedName(t, { fr: 'Glaces', en: 'Gelato' }, 'en')).toBe('Glaces');
    expect(storedName(t, { fr: 'Glacier', en: 'Ice cream' }, 'en')).toBe('Glacier');
  });

  it("maps a friend's tag onto my concept instead of a new one", () => {
    const mine = toAppTags([
      { id: 'g', ownerId: 'me', parentId: null, name: 'Glaces', color: null, icon: null, osmCategories: [], deletedAt: null },
      { id: 's', ownerId: 'me', parentId: null, name: 'Salon de thé', color: null, icon: null, osmCategories: [], deletedAt: null },
    ], 'fr');
    expect(resolveFriendTag('p', 'Ice cream', mine, [])).toEqual({ tagId: 'g', via: 'name' });
    expect(resolveFriendTag('p', 'Tea room', mine, [])).toEqual({ tagId: 's', via: 'name' });
    expect(resolveFriendTag('p', 'Thé glacé', mine, [], null, { en: 'Iced tea' })).toBeNull();
  });
});

describe('marker icon from the sub-tag', () => {
  const rec = (id: string, parentId: string | null, color: string | null, icon: string | null): TagRecord => ({ id, ownerId: 'me', parentId, name: id, color, icon, osmCategories: [], deletedAt: null });
  const tags = toAppTags([rec('cafe', null, '#FB8C00', 'cafe'), rec('brunch', 'cafe', '#FFCA28', 'egg'), rec('bare', 'cafe', null, null)], 'en');
  const byId = new Map(tags.map((t) => [t.id, t]));

  it("uses the sub-tag's icon and color, else its parent's", () => {
    expect(placeIcon({ tagIds: ['brunch'], category: null }, byId)).toBe('egg');
    expect(byId.get('bare')).toMatchObject({ color: '#FB8C00', icon: 'cafe' });
    expect(placeIcon({ tagIds: ['bare'], category: 'amenity=restaurant' }, byId)).toBe('cafe');
  });

  it('a pin filtered on the parent shows the main sub-tag', () => {
    const place = { id: 'p', name: 'P', category: null, lat: 1, lon: 1, kind: 'place', edge: 'sharp', status: 'open', osmTags: null } as unknown as Parameters<typeof placeFacts>[0];
    const facts = { ...placeFacts(place, null, false, new Set()), tagIds: ['brunch', 'cafe'], mine: true };
    const pin = buildPin({ facts, match: 'match' }, { ...EMPTY_FILTER, tagIds: ['cafe'] }, tags, byId, true);
    expect(pin.colors).toEqual(['#FFCA28']);
    expect(pin.iconPath).toBe(buildPin({ facts: { ...facts, tagIds: ['brunch'] }, match: 'match' }, EMPTY_FILTER, tags, byId, false).iconPath);
  });
});

describe('tidy my tags', () => {
  it('proposes the expected clean-up for a messy tree', () => {
    const { store, id } = setup();
    const tags = live(store);
    const props = analyseTags(tags, saves(store), 'fr');
    const read = props.map((p) => {
      const d = describeProposal(p, tags, 'fr');
      return `${p.kind}: ${d.from.join(' + ')} → ${d.to}`;
    });
    if (process.env.TIDY_DEBUG) console.log(read.join('\n'));
    const has = (s: string) => expect(read).toContain(s);
    has('merge: Market + Markets → Marché');
    has('merge: Musée + Musée › Museum → Musée');
    has('merge: Salon de thé + Tea room + Salon de thé › Teahouse → Salon de thé');
    has('merge: Café + Restaurant › Cafe + Café › Coffee + Café › Coffee shop + Restaurant › Coffee shop → Café');
    has('merge: Café › Petit-déjeuner + Petit-déjeuner + Restaurant › Petit-déjeuner → Café › Petit-déjeuner');
    has('merge: Glaces + Restaurant › Glaces → Glaces');
    has('merge: Snack › Bagels + Café › Bagels + Restaurant › Bagels → Snack › Bagels');
    has('merge: Snack › Falafel + Restaurant › Falafel → Snack › Falafels');
    has('merge: Café › Juice + Snack › Juice → Café › Jus');
    has('merge: Parc + Openair → Parc');
    has('merge: Restaurant › Éthiopienne + Restaurant › Ethiopien → Restaurant › Éthiopienne');
    has('move: Brunch → Café › Brunch');
    has('rename: Snack › Grec → Snack › Kebab');
    has('translate: Restaurant › African → Restaurant › Africaine');
    has('translate: Restaurant › Japanese → Restaurant › Japonaise');
    has('translate: Restaurant › Savory pancakes → Restaurant › Galettes');
    has('translate: Restaurant › Meat → Restaurant › Viande');
    expect(read).toHaveLength(17);
    // The services parent and its children stay; "Grecque" is not merged with the kebab.
    const touched = new Set(props.flatMap((p) => [p.keepId, ...p.mergeIds]));
    for (const k of ['pratique', 'laverie', 'supermarche', 'restoGrecque', 'pizza']) expect(touched.has(id(k))).toBe(false);
    // Openair goes into Parc (kept: the French one).
    expect(props.find((p) => p.mergeIds.includes(id('openair')))!.keepId).toBe(id('parc'));
  });

  it('applies every proposal without losing an assignment, keeps the kept colors, and undoes it all', () => {
    const { store, id, both, triple } = setup();
    const before = snapshot(store);
    const tagsBefore = JSON.stringify(live(store));
    const placesBefore = saves(store).length;
    const props = analyseTags(live(store), saves(store), 'fr');
    const undo = store.change((tx) => applyTidy(tx, props, { tags: live(store), saves: saves(store), mappings: store.repo.tagMappings(), locale: 'fr' }));
    const after = live(store);
    const names = after.map((t) => t.name);
    expect(names).not.toContain('Markets');
    expect(names).not.toContain('Teahouse');
    expect(names).not.toContain('Openair');
    // Every place still has a tag (each of the 41 + 2 places), and the same number of places.
    expect(saves(store)).toHaveLength(placesBefore);
    for (const s of saves(store)) expect(s.tagIds.length).toBeGreaterThan(0);
    // A place with both merged tags has the kept one once, the main tag followed.
    const b = saves(store).find((s) => s.placeId === both)!;
    const kept = after.find((t) => t.labels?.fr === 'Marché')!;
    expect(b.tagIds).toEqual([kept.id]);
    expect(b.mainTagId).toBe(kept.id);
    const t3 = saves(store).find((s) => s.placeId === triple)!;
    expect([...t3.tagIds].sort()).toEqual([id('cafe'), id('pizza')].sort());
    expect(t3.mainTagId).toBe(id('cafe'));
    // Kept tags keep their color and icon; moved and renamed where proposed.
    expect(after.find((t) => t.id === id('cafe'))).toMatchObject({ color: '#FB8C00', icon: 'cafe' });
    expect(after.find((t) => t.id === id('brunch'))!.parentId).toBe(id('cafe'));
    expect(after.find((t) => t.id === id('snackGrec'))).toMatchObject({ name: 'Kebab', parentId: id('snack') });
    expect(after.find((t) => t.id === id('restoGrecque'))!.name).toBe('Grecque');
    expect(after.find((t) => t.id === id('african'))!.labels).toEqual({ en: 'African', fr: 'Africaine' });
    expect(after.find((t) => t.id === id('cafeBreakfast'))!.parentId).toBe(id('cafe'));
    // Undo: the tree and every assignment as they were.
    store.change((tx) => undoTidy(tx, undo, saves(store)));
    expect(snapshot(store)).toEqual(before);
    const restored = live(store).map((t) => ({ ...t, labels: t.labels && Object.keys(t.labels).length ? t.labels : undefined }));
    expect(JSON.stringify(restored.map(({ labels, ...r }) => (labels ? { ...r, labels } : r)))).toBe(tagsBefore);
  });

  it('undo keeps an edit made to a place since', () => {
    const { store, id, both } = setup();
    const props = analyseTags(live(store), saves(store), 'fr').filter((p) => p.mergeIds.includes(id('markets')) || p.keepId === id('markets'));
    const undo = store.change((tx) => applyTidy(tx, props, { tags: live(store), saves: saves(store), mappings: [], locale: 'fr' }));
    store.addSaveTag(both, id('pizza'));
    store.change((tx) => undoTidy(tx, undo, saves(store)));
    const b = saves(store).find((s) => s.placeId === both)!;
    expect([...b.tagIds].sort()).toEqual([id('market'), id('markets'), id('pizza')].sort());
    expect(b.mainTagId).toBe(id('markets'));
  });

  it('edits a proposal (another kept tag, another label) and supports manual merge and move', () => {
    const { store, id } = setup();
    const tags = live(store);
    const p = analyseTags(tags, saves(store), 'fr').find((x) => x.mergeIds.includes(id('openair')))!;
    const e = editProposal(p, { keepId: id('openair'), label: 'Espaces verts' }, tags, 'fr');
    expect(e.keepId).toBe(id('openair'));
    expect(e.mergeIds).toEqual([id('parc')]);
    expect(e.labels.fr).toBe('Espaces verts');
    const m = mergeProposal(id('pizza'), id('resto'), tags)!;
    const mv = moveProposal(id('glaces'), id('cafe'), tags)!;
    expect(moveProposal(id('resto'), id('pizza'), tags)).toBeNull();
    const batch: TidyProposal[] = [m, mv];
    const undo = store.change((tx) => applyTidy(tx, batch, { tags, saves: saves(store), mappings: [], locale: 'fr' }));
    expect(live(store).some((t) => t.id === id('pizza'))).toBe(false);
    expect(live(store).find((t) => t.id === id('glaces'))!.parentId).toBe(id('cafe'));
    expect(undo.count).toBe(2);
  });

  it("moves friends' links from a merged tag to the kept one (and back on undo)", () => {
    const { store, id } = setup();
    store.change((tx) => tx.setTagMapping('ed25519:friend', 'Mercados', id('markets')));
    const props = analyseTags(live(store), saves(store), 'fr');
    const undo = store.change((tx) => applyTidy(tx, props, { tags: live(store), saves: saves(store), mappings: store.repo.tagMappings(), locale: 'fr' }));
    const kept = props.find((p) => p.mergeIds.includes(id('markets')) || p.keepId === id('markets'))!.keepId;
    expect(store.repo.tagMappings()[0]!.myTagId).toBe(kept);
    store.change((tx) => undoTidy(tx, undo, saves(store)));
    expect(store.repo.tagMappings()[0]!.myTagId).toBe(id('markets'));
  });
});
