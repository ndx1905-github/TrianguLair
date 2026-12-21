import { describe, expect, it } from 'vitest';

import { googleMapsSearchUrl, osmObjectUrl } from './verifyLinks';

describe('"Check on Google Maps" / "Check on OpenStreetMap" links', () => {
  it('searches the name and address, or the name and position, URL-encoded', () => {
    expect(googleMapsSearchUrl({ name: 'Café Imaginaire', address: '1 rue de l’Exemple, 75000 Paris', lat: 48.85, lon: 2.35 })).toBe(
      'https://www.google.com/maps/search/?api=1&query=Caf%C3%A9%20Imaginaire%2C%201%20rue%20de%20l%E2%80%99Exemple%2C%2075000%20Paris',
    );
    expect(googleMapsSearchUrl({ name: 'Le Zinc & Co', address: null, lat: 48.8566123, lon: 2.3522219 })).toBe(
      'https://www.google.com/maps/search/?api=1&query=Le%20Zinc%20%26%20Co%2048.856612%2C2.352222',
    );
    expect(googleMapsSearchUrl({ name: '', address: '  ', lat: 1.5, lon: -2.25 })).toBe('https://www.google.com/maps/search/?api=1&query=1.5%2C-2.25');
  });
  it('the OpenStreetMap page only for a linked place', () => {
    expect(osmObjectUrl({ name: 'X', address: null, lat: 0, lon: 0, osmType: 'way', osmId: 12 })).toBe('https://www.openstreetmap.org/way/12');
    expect(osmObjectUrl({ name: 'X', address: null, lat: 0, lon: 0, osmType: null, osmId: null })).toBeNull();
  });
});
