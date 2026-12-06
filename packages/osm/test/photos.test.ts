import { describe, expect, it } from 'vitest';
import { CommonsClient, commonsLicense, hasCommonsRefs, parseCommonsRefs } from '../src/photos/commons.ts';
import { htmlToText } from '../src/photos/types.ts';
import type { OsmElement } from '../src/types.ts';
import { fakeFetch, fixture, fixtureJson, testHttp } from './support/fake.ts';

const COMMONS = 'https://commons.test/w/api.php';
const WIKIDATA = 'https://wikidata.test/w/api.php';
const museum = fixtureJson<{ elements: OsmElement[] }>('overpass/nearby-marais.json').elements.find((e) => e.id === 412345678)!;

describe('Commons references from OSM tags', () => {
  it('reads wikimedia_commons files and wikidata only: never image=, never a category', () => {
    // The museum has image= (a Commons link), a Commons category and a Wikidata item: only the item counts.
    expect(parseCommonsRefs(museum.tags!)).toEqual({ files: [], wikidata: 'Q99999901' });
    expect(parseCommonsRefs({ wikimedia_commons: 'File:Foo_bar.jpg;Category:Foo;Image:baz.png' })).toEqual({ files: ['File:Foo bar.jpg', 'File:Baz.png'] });
  });

  it('street-level and business pictures are not photos of the place', () => {
    for (const image of [
      'https://images.mapillary.com/x.jpg',
      'https://www.mapillary.com/app/?pKey=123',
      'https://api.panoramax.xyz/api/pictures/abc/hd.jpg',
      'https://kartaview.org/details/1/2',
      'https://www.restaurant.example/photo.jpg',
      'https://commons.wikimedia.org/wiki/File:Street_view.jpg',
    ]) {
      expect(parseCommonsRefs({ image, wikidata: 'not-a-qid' })).toEqual({ files: [] });
      expect(hasCommonsRefs({ image, mapillary: '123', panoramax: 'abc' })).toBe(false);
    }
    expect(hasCommonsRefs({ wikidata: 'Q1' })).toBe(true);
  });

  it('license and author text', () => {
    expect(commonsLicense({ LicenseShortName: { value: 'Public domain' } })).toEqual({ name: 'Public domain', attributionRequired: false });
    expect(commonsLicense({ LicenseShortName: { value: 'CC BY 4.0' }, LicenseUrl: { value: '//creativecommons.org/licenses/by/4.0' } })).toEqual({
      name: 'CC BY 4.0',
      url: 'https://creativecommons.org/licenses/by/4.0',
      attributionRequired: true,
    });
    expect(commonsLicense({})).toBeNull();
    expect(htmlToText('<a href="x">Paul &amp; Marie</a><br/>(&#169; 2020)')).toBe('Paul & Marie (© 2020)');
  });
});

describe('CommonsClient against recorded responses', () => {
  function client() {
    const ff = fakeFetch()
      .on((c) => c.url.startsWith(WIKIDATA), fixture('photos/wikidata-Q99999901.json'))
      .on((c) => c.url.startsWith(COMMONS), fixture('photos/commons-imageinfo-museum.json'));
    return { ff, commons: new CommonsClient({ http: testHttp(ff), commonsApi: COMMONS, wikidataApi: WIKIDATA }) };
  }

  it('photosFor: only the Wikidata image (P18) of the museum, credited; no category, no image= file', async () => {
    const { ff, commons } = client();
    const photos = await commons.photosFor(museum.tags!, { limit: 5 });

    expect(photos.map((p) => p.id)).toEqual(['File:Musée des Cartes Anciennes - salle 2.jpg']);
    expect(photos[0]).toMatchObject({
      source: 'wikimedia_commons',
      origin: 'wikidata',
      license: { name: 'Public domain', attributionRequired: false },
    });
    for (const p of photos) {
      expect(p.attribution).toMatch(/via Wikimedia Commons$/);
      expect(p.license.name).toBeTruthy();
      expect(p.pageUrl).toMatch(/^https:\/\//);
    }
    // Deprecated P18 not requested; anonymous CORS; no category request.
    const info = new URL(ff.calls.find((c) => c.url.includes('titles='))!.url);
    expect(info.searchParams.get('titles')).toBe('File:Musée des Cartes Anciennes - salle 2.jpg');
    expect(info.searchParams.get('origin')).toBe('*');
    expect(info.searchParams.get('iiurlwidth')).toBe('800');
    expect(ff.calls.some((c) => c.url.includes('categorymembers'))).toBe(false);
    expect(ff.calls).toHaveLength(2);
  });

  it('a wikimedia_commons file comes first, with its author and license, and is enough on its own', async () => {
    const { ff, commons } = client();
    const photos = await commons.photosFor({ wikimedia_commons: 'File:Musée des Cartes Anciennes - façade.jpg' }, { limit: 1 });
    expect(photos).toHaveLength(1);
    expect(photos[0]).toMatchObject({
      origin: 'osm',
      author: 'Jeanne Exemple',
      license: { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0', attributionRequired: true },
      attribution: 'Photo: Jeanne Exemple, CC BY-SA 4.0, via Wikimedia Commons',
      capturedAt: '2024-05-18',
    });
    expect(ff.calls).toHaveLength(1);
  });

  it('no wikimedia_commons file and no wikidata: no request', async () => {
    const { ff, commons } = client();
    expect(await commons.photosFor({ amenity: 'cafe', image: 'https://cafe.example/p.jpg', wikimedia_commons: 'Category:Cafés' })).toEqual([]);
    expect(ff.calls).toHaveLength(0);
  });
});
