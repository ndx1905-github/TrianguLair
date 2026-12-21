/**
 * An invented, messy tag tree (unit tests of tidy.ts and the fixture-mode e2e of "Tidy my tags"):
 * duplicates across languages, plurals, accents, sub-tags under several parents, English cuisine
 * names, a services parent that stays. Names only; ids and places are made up by the caller.
 */
export interface FixtureTag {
  key: string;
  name: string;
  parent?: string;
  color?: string;
  icon?: string;
}

export const MESSY_TAGS: readonly FixtureTag[] = [
  { key: 'resto', name: 'Restaurant', color: '#E53935', icon: 'restaurant' },
  { key: 'cafe', name: 'Café', color: '#FB8C00', icon: 'cafe' },
  { key: 'snack', name: 'Snack', color: '#F4511E', icon: 'burger' },
  { key: 'tea', name: 'Salon de thé', color: '#8D6E63', icon: 'tea' },
  { key: 'teahouse', name: 'Teahouse', parent: 'tea' },
  { key: 'tearoom', name: 'Tea room' },
  { key: 'pratique', name: 'Pratique', color: '#607D8B' },
  { key: 'laverie', name: 'Laverie', parent: 'pratique' },
  { key: 'supermarche', name: 'Supermarché', parent: 'pratique' },
  { key: 'parc', name: 'Parc', color: '#43A047', icon: 'park' },
  { key: 'openair', name: 'Openair', color: '#66BB6A' },
  { key: 'market', name: 'Market', color: '#8E24AA' },
  { key: 'markets', name: 'Markets', color: '#AB47BC' },
  { key: 'musee', name: 'Musée', color: '#1E88E5', icon: 'museum' },
  { key: 'museum', name: 'Museum', parent: 'musee' },
  { key: 'cafeCoffee', name: 'Coffee', parent: 'cafe' },
  { key: 'cafeCoffeeShop', name: 'Coffee shop', parent: 'cafe' },
  { key: 'restoCafe', name: 'Cafe', parent: 'resto' },
  { key: 'restoCoffeeShop', name: 'Coffee shop', parent: 'resto' },
  { key: 'breakfast', name: 'Petit-déjeuner', color: '#FFB300' },
  { key: 'cafeBreakfast', name: 'Petit-déjeuner', parent: 'cafe' },
  { key: 'restoBreakfast', name: 'Petit-déjeuner', parent: 'resto' },
  { key: 'brunch', name: 'Brunch', color: '#FFCA28', icon: 'egg' },
  { key: 'glaces', name: 'Glaces', color: '#EC407A', icon: 'iceCream' },
  { key: 'restoGlaces', name: 'Glaces', parent: 'resto' },
  { key: 'cafeBagels', name: 'Bagels', parent: 'cafe' },
  { key: 'snackBagels', name: 'Bagels', parent: 'snack' },
  { key: 'restoBagels', name: 'Bagels', parent: 'resto' },
  { key: 'snackFalafel', name: 'Falafel', parent: 'snack' },
  { key: 'restoFalafel', name: 'Falafel', parent: 'resto' },
  { key: 'cafeJuice', name: 'Juice', parent: 'cafe' },
  { key: 'snackJuice', name: 'Juice', parent: 'snack' },
  { key: 'snackGrec', name: 'Grec', parent: 'snack' },
  { key: 'restoGrecque', name: 'Grecque', parent: 'resto' },
  { key: 'ethiopien', name: 'Ethiopien', parent: 'resto' },
  { key: 'ethiopienne', name: 'Éthiopienne', parent: 'resto' },
  { key: 'african', name: 'African', parent: 'resto' },
  { key: 'japanese', name: 'Japanese', parent: 'resto' },
  { key: 'savory', name: 'Savory pancakes', parent: 'resto' },
  { key: 'meat', name: 'Meat', parent: 'resto' },
  { key: 'pizza', name: 'Pizza', parent: 'resto', color: '#C62828', icon: 'pizza' },
];
