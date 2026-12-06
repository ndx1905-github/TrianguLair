// SPDX-License-Identifier: MPL-2.0
/**
 * My name for a place (`customName` of a save) is the `name` my friends' packs and my lists carry:
 * a plain name, so every reader (older ones included) shows it, with no format change.
 */
import { DataStore } from '@triangulair/data';
import { NodeSqliteDriver } from '@triangulair/data/node';
import { describe, expect, it } from 'vitest';
import { featureFor, readOwnItems } from '../src/features.ts';

describe('my name for a place in what I share', () => {
  it('replaces the OSM name in the feature; without one the OSM name stays', () => {
    const s = DataStore.open({ driver: new NodeSqliteDriver(), meId: 'me', actor: 'actor-me' });
    s.putSave({ place: { id: 'osm:node/1', name: 'Pizzeria Napoli', category: 'amenity=restaurant', geometry: { type: 'Point', coordinates: [2.35, 48.85] } }, customName: 'Chez Luigi' });
    s.putSave({ place: { id: 'osm:node/2', name: 'Sushi Bar', geometry: { type: 'Point', coordinates: [2.36, 48.86] } } });
    const byId = new Map(readOwnItems(s.repo).map((i) => [i.placeId, i]));
    expect(byId.get('osm:node/1')!.name).toBe('Chez Luigi');
    expect(featureFor(byId.get('osm:node/1')!, 'friends').properties.name).toBe('Chez Luigi');
    expect(byId.get('osm:node/2')!.name).toBe('Sushi Bar');
    s.updateSave('osm:node/1', { customName: null });
    expect(readOwnItems(s.repo).find((i) => i.placeId === 'osm:node/1')!.name).toBe('Pizzeria Napoli');
    s.close();
  });
});
