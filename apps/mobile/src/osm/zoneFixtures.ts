/**
 * Synthetic Nominatim answers for areas by name (a list's zone filter) in
 * fixture mode (EXPO_PUBLIC_OSM_FIXTURES=1) and in tests: four quarters of the
 * Marais (Paris 3e) and Paris. Names are real, shapes are simplified and
 * approximate (not copied from OSM), ids are in a range OSM does not use yet.
 * Bundled only through `fixtures.ts`, which Metro empties outside fixture mode.
 */
import type { NominatimArea } from '../zones/osmZones';

type P = [lon: number, lat: number];

// Quarter outlines (shared borders).
const ARTS: P[] = [
  [2.3515, 48.8665],
  [2.357, 48.869],
  [2.3605, 48.8672],
  [2.359, 48.864],
  [2.354, 48.8625],
];
const ENFANTS: P[] = [
  [2.3605, 48.8672],
  [2.3665, 48.8665],
  [2.368, 48.8625],
  [2.3625, 48.8605],
  [2.359, 48.864],
];
// Archives: the north and south halves of its outline.
const ARCHIVES_N: P[] = [
  [2.356, 48.859],
  [2.359, 48.864],
  [2.3625, 48.8605],
  [2.368, 48.8625],
];
const ARCHIVES_S: P[] = [
  [2.356, 48.859],
  [2.36, 48.8555],
  [2.366, 48.8565],
  [2.368, 48.8625],
];
const AVOIE: P[] = [
  [2.354, 48.8625],
  [2.359, 48.864],
  [2.356, 48.859],
  [2.36, 48.8555],
  [2.353, 48.8575],
  [2.3505, 48.861],
];

const quarters: { id: number; name: string; outline: P[] }[] = [
  { id: 990000101, name: 'Arts-et-Métiers', outline: ARTS },
  { id: 990000102, name: 'Enfants-Rouges', outline: ENFANTS },
  { id: 990000103, name: 'Archives', outline: [...ARCHIVES_N, ...ARCHIVES_S.slice(1, -1).reverse()] },
  { id: 990000104, name: 'Sainte-Avoie', outline: AVOIE },
];

const ring = (pts: P[]) => [...pts, pts[0]!];
/** Nominatim polygon answers by name. */
const nominatimAreas: NominatimArea[] = [
  ...quarters.map(
    (q): NominatimArea => ({
      osm_type: q.id === 990000103 ? 'relation' : 'way',
      osm_id: q.id,
      name: q.name,
      display_name: `${q.name}, Paris 3e Arrondissement, Paris, France`,
      category: 'place',
      type: 'quarter',
      geojson: { type: 'Polygon', coordinates: [ring(q.outline)] },
    }),
  ),
  {
    osm_type: 'relation',
    osm_id: 990000301,
    name: 'Paris',
    display_name: 'Paris, Île-de-France, France métropolitaine, France',
    category: 'boundary',
    type: 'administrative',
    geojson: {
      type: 'Polygon',
      coordinates: [
        ring([
          [2.2242, 48.8535],
          [2.2525, 48.8345],
          [2.2915, 48.8275],
          [2.3445, 48.8158],
          [2.3905, 48.8255],
          [2.4205, 48.8335],
          [2.4135, 48.8505],
          [2.4155, 48.8705],
          [2.4005, 48.8835],
          [2.3925, 48.9011],
          [2.3195, 48.9005],
          [2.2795, 48.8785],
          [2.2555, 48.8735],
        ]),
      ],
    },
  },
];

export interface ZoneFixtures {
  nominatimAreas: NominatimArea[];
}

export function loadZoneFixtures(): ZoneFixtures {
  return { nominatimAreas };
}
