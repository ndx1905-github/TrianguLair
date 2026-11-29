import { describe, expect, it } from 'vitest';

import { appleMapsUrl, directionsLink, geoUri, googleDirectionsUrl, legacyAppleMapsUri, osmDirectionsUrl, webDevice } from './directions';

const P = { name: 'Le Baron Rouge', lat: 48.849612345, lon: 2.3782 };

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

describe('directions: one link, the system default', () => {
  it('builds each address', () => {
    expect(geoUri(P)).toBe('geo:48.849612,2.3782?q=48.849612,2.3782(Le%20Baron%20Rouge)');
    // Apple's unified Maps URL: the /directions path, the destination as a coordinate.
    expect(appleMapsUrl(P)).toBe('https://maps.apple.com/directions?destination=48.849612,2.3782');
    expect(appleMapsUrl(P)).not.toContain('daddr');
    expect(legacyAppleMapsUri(P)).toBe('maps://?daddr=48.849612,2.3782&q=Le%20Baron%20Rouge');
    expect(googleDirectionsUrl(P)).toBe('https://www.google.com/maps/dir/?api=1&destination=48.849612,2.3782');
    expect(osmDirectionsUrl(P)).toBe('https://www.openstreetmap.org/directions?route=%3B48.849612,2.3782');
  });

  it('Android: the geo: intent (default app or chooser), Google Maps on the web as a fallback', () => {
    expect(directionsLink('android', P)).toEqual({ url: geoUri(P), fallback: googleDirectionsUrl(P) });
  });

  it('iOS: the unified https address (a universal link to Maps), the legacy maps:// scheme as a fallback', () => {
    expect(directionsLink('ios', P)).toEqual({ url: 'https://maps.apple.com/directions?destination=48.849612,2.3782', fallback: legacyAppleMapsUri(P) });
  });

  it('web: Apple Maps on Apple devices, the geo: intent on Android, OpenStreetMap on desktops', () => {
    expect(directionsLink('web', P, 'apple')).toEqual({ url: 'https://maps.apple.com/directions?destination=48.849612,2.3782' });
    // Negative coordinates stay plain (no encoding of the minus sign or the comma).
    expect(directionsLink('web', { name: 'X', lat: -33.8688, lon: -151.2093 }, 'apple').url).toBe('https://maps.apple.com/directions?destination=-33.8688,-151.2093');
    const android = directionsLink('web', P, 'android');
    expect(android.sameTab).toBe(true);
    expect(android.url).toBe(
      `intent:48.849612,2.3782?q=48.849612,2.3782(Le%20Baron%20Rouge)#Intent;scheme=geo;S.browser_fallback_url=${encodeURIComponent(googleDirectionsUrl(P))};end`,
    );
    expect(directionsLink('web', P, 'desktop')).toEqual({ url: osmDirectionsUrl(P) });
    expect(directionsLink('web', P)).toEqual({ url: osmDirectionsUrl(P) });
  });

  it('tells the browser’s device from its user agent', () => {
    expect(webDevice(UA.iphone)).toBe('apple');
    expect(webDevice(UA.macSafari)).toBe('apple');
    expect(webDevice(UA.macChrome)).toBe('desktop');
    // iPadOS reports a Mac with a touch screen.
    expect(webDevice(UA.macSafari, 5)).toBe('apple');
    expect(webDevice(UA.macChrome, 5)).toBe('apple');
    expect(webDevice(UA.android)).toBe('android');
    expect(webDevice(UA.linux)).toBe('desktop');
  });
});
