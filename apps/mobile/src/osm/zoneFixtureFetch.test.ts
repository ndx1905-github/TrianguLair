import { describe, expect, it } from 'vitest';

import { nominatimAreaUrl } from '../zones/osmZones';
import { withZoneFixtures } from './zoneFixtureFetch';
import { loadZoneFixtures } from './zoneFixtures';

describe('zone fixture fetch', () => {
  const next = async () => new Response('next', { status: 200 });
  const f = withZoneFixtures(loadZoneFixtures(), next, 0);
  const post = (ql: string) => ({ method: 'POST', body: `data=${encodeURIComponent(ql)}` });

  it('passes every other request on', async () => {
    expect(await (await f('https://overpass/api/interpreter', post('node(id:1);'))).text()).toBe('next');
  });

  it('answers Nominatim polygon searches by name', async () => {
    const r = await (await f(nominatimAreaUrl('https://nominatim.openstreetmap.org', 'Enfants Rouges'))).json();
    expect(r.map((a: { name: string }) => a.name)).toEqual(['Enfants-Rouges']);
    const paris = await (await f(nominatimAreaUrl('https://nominatim.openstreetmap.org', 'paris'))).json();
    expect(paris.length).toBe(5); // the four quarters are "…, Paris" too
  });
});
