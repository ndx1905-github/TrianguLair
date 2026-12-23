import { describe, expect, it } from 'vitest';

import { discreetGoogleCheck, googleMapsSearchUrl, osmObjectUrl } from './verifyLinks';

describe('"Check on Google Maps" / "Check on OpenStreetMap" links', () => {
  it('searches the name (and address) anchored at the place’s saved position, never around the user', () => {
    expect(googleMapsSearchUrl({ name: 'Café Imaginaire', address: '1 rue de l’Exemple, 75000 Paris', lat: 48.85, lon: 2.35 })).toBe(
      'https://www.google.com/maps/search/Caf%C3%A9%20Imaginaire%2C%201%20rue%20de%20l%E2%80%99Exemple%2C%2075000%20Paris/@48.85,2.35,17z',
    );
    // No address, a place far from where I am (Lyon, the user in Paris): the search is at the place.
    const far = googleMapsSearchUrl({ name: 'Le Zinc & Co', address: null, lat: 45.7640123, lon: 4.8356789 });
    expect(far).toBe('https://www.google.com/maps/search/Le%20Zinc%20%26%20Co/@45.764012,4.835679,17z');
    expect(far).toContain('@45.764012,4.835679');
    // Nameless: the position itself.
    expect(googleMapsSearchUrl({ name: '', address: '  ', lat: 1.5, lon: -2.25 })).toBe('https://www.google.com/maps/search/?api=1&query=1.5%2C-2.25');
  });
  it('the OpenStreetMap page only for a linked place', () => {
    expect(osmObjectUrl({ name: 'X', address: null, lat: 0, lon: 0, osmType: 'way', osmId: 12 })).toBe('https://www.openstreetmap.org/way/12');
    expect(osmObjectUrl({ name: 'X', address: null, lat: 0, lon: 0, osmType: null, osmId: null })).toBeNull();
  });
});

describe('the discreet "Check on Google Maps" on my places not linked to OpenStreetMap', () => {
  const place = { kind: 'place' as const, osmType: null };
  it('only for my unlinked places, never personal ones or zones, nor twice', () => {
    expect(discreetGoogleCheck({ place, mine: true, notFound: false, kept: false })).toBe(true);
    expect(discreetGoogleCheck({ place, mine: true, notFound: true, kept: true })).toBe(true);
    expect(discreetGoogleCheck({ place, mine: false, notFound: false, kept: false })).toBe(false);
    expect(discreetGoogleCheck({ place: { ...place, osmAbsentAt: 1 }, mine: true, notFound: false, kept: false })).toBe(false);
    expect(discreetGoogleCheck({ place: { ...place, kind: 'zone' as const }, mine: true, notFound: false, kept: false })).toBe(false);
    expect(discreetGoogleCheck({ place: { ...place, osmType: 'node' as const }, mine: true, notFound: false, kept: false })).toBe(false);
    // The review found nothing: the existence section shows it already.
    expect(discreetGoogleCheck({ place, mine: true, notFound: true, kept: false })).toBe(false);
  });
});
