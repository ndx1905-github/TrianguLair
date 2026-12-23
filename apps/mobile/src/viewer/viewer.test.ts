/** The public page (`/v#…`): its link, reading the public file, and its pins. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { buildViewerLink, checkFileUrl, decodeViewerFragment, encodeViewerFragment, isViewerPath, MAX_FILE_URL } from './link';
import { loadPublicFile } from './load';
import { viewerPins, viewerShapes } from './pins';
import { MAX_FEATURES, parseViewerFile, ViewerFileError } from './publicFile';

const FILE = 'https://cloud.example.org/public.php/dav/files/AbCdEf123/public/lists.geojson';
const FIXTURE = readFileSync(join(__dirname, '../../e2e/fixtures/public-lists.geojson'), 'utf8');

describe('public page link', () => {
  it('round-trips a file address in base64url, after #', () => {
    const f = encodeViewerFragment(FILE);
    expect(f).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeViewerFragment(f)).toBe(FILE);
    expect(decodeViewerFragment(`#${f}`)).toBe(FILE);
    const link = buildViewerLink(FILE, 'https://triangulair.example.org/app/');
    expect(link).toBe(`https://triangulair.example.org/app/v#${f}`);
    // The file address is only in the fragment (never sent to the app's server).
    expect(new URL(link).pathname).toBe('/app/v');
  });

  it('keeps non-ASCII and percent escapes unchanged, and every length of padding', () => {
    for (const url of [
      'https://dav.example.org/files/caf%C3%A9/public/lists.geojson',
      'https://example.org/é/lists.geojson',
      'https://example.org/a',
      'https://example.org/ab',
      'https://example.org/abc',
    ]) {
      expect(decodeViewerFragment(encodeViewerFragment(url))).toBe(new URL(url).href);
    }
  });

  it('accepts a plain or percent-encoded address after #', () => {
    expect(decodeViewerFragment(`#${FILE}`)).toBe(FILE);
    expect(decodeViewerFragment(`#${encodeURIComponent(FILE)}`)).toBe(FILE);
  });

  it('refuses what is not a readable http(s) address', () => {
    expect(decodeViewerFragment('')).toBeNull();
    expect(decodeViewerFragment('#')).toBeNull();
    expect(decodeViewerFragment(null)).toBeNull();
    expect(decodeViewerFragment('#not base64!')).toBeNull();
    expect(decodeViewerFragment('#A')).toBeNull(); // impossible length
    expect(decodeViewerFragment('#QR')).toBeNull(); // non-canonical (left-over bits)
    const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
    expect(decodeViewerFragment(b64('javascript:alert(1)'))).toBeNull();
    expect(decodeViewerFragment(b64('file:///etc/passwd'))).toBeNull();
    expect(decodeViewerFragment(b64('https://user:secret@example.org/lists.geojson'))).toBeNull();
    expect(decodeViewerFragment(b64('ftp://example.org/x'))).toBeNull();
    expect(decodeViewerFragment(Buffer.from([0xff, 0xfe, 0x41]).toString('base64url'))).toBeNull();
    expect(decodeViewerFragment(b64(`https://example.org/${'a'.repeat(MAX_FILE_URL)}`))).toBeNull();
    expect(() => encodeViewerFragment('javascript:alert(1)')).toThrow();
    expect(checkFileUrl('https://example.org/x#frag')).toBe('https://example.org/x');
    expect(checkFileUrl('http://192.168.1.10/public/lists.geojson')).toBe('http://192.168.1.10/public/lists.geojson');
  });

  it('recognizes the page path, under a base path too', () => {
    expect(isViewerPath('/v')).toBe(true);
    expect(isViewerPath('/v/')).toBe(true);
    expect(isViewerPath('/v/index.html')).toBe(true);
    expect(isViewerPath('/triangulair/v', '/triangulair')).toBe(true);
    expect(isViewerPath('/v', '/triangulair')).toBe(false);
    expect(isViewerPath('/triangulair/vx', '/triangulair')).toBe(false);
    expect(isViewerPath('/l')).toBe(false);
    expect(isViewerPath('/lists/v')).toBe(false);
    expect(isViewerPath(undefined)).toBe(false);
  });
});

describe('public file', () => {
  it('reads the lists, places, tags, colours, comments, address and hours of a public lists file', () => {
    const f = parseViewerFile(FIXTURE);
    expect(f.triangulair).toBe(true);
    expect(f.author).toBe('Anna');
    expect(f.skipped).toBe(0);
    expect(f.lists.map((l) => [l.id, l.name, l.places.length, l.updated])).toEqual([
      ['L1brunch00000000', 'Brunch', 3, '2026-10-20'],
      ['L2books000000000', 'Bookshops', 1, '2026-10-21'],
    ]);
    expect(f.lists[0]!.description).toBe('Sunday mornings in the Marais.');
    const [cafe, bakery, zone] = f.lists[0]!.places;
    expect(cafe).toMatchObject({
      id: 'osm:node/1001',
      name: 'Café Exemple',
      category: 'amenity=cafe',
      kind: 'place',
      comment: 'Great pancakes, go early.',
      status: 'favorite',
      priceLevel: 2,
      color: '#EF4444',
      osmUrl: 'https://www.openstreetmap.org/node/1001',
      lat: 48.8589,
      lon: 2.3601,
    });
    expect(cafe!.tags).toEqual([
      { name: 'Brunch', color: '#EF4444', icon: 'cafe' },
      { name: 'Terrace', color: '#22C55E' },
    ]);
    expect(bakery).toMatchObject({ name: 'Boulangerie Test', tags: [], color: '#F59E0B' });
    expect(bakery!.comment).toBeUndefined();
    expect(zone).toMatchObject({ id: 'local:zone0001', kind: 'zone', color: '#8B5CF6' });
    expect(f.lists[1]!.places[0]).toMatchObject({ address: "1 rue de l'Exemple, Paris", hours: 'Mo-Su 10:00-20:00', comment: 'Second-hand English books upstairs.' });
  });

  it("reads the public comment's language and the author's versions (a foreign member), only next to a public comment", () => {
    const doc = JSON.parse(FIXTURE);
    const cafe = doc.features[0];
    cafe.triangulair = { comment_lang: 'EN', comment_tr: { fr: 'Super pancakes, venez tôt.', 'not a tag': 'x', de: '' } };
    doc.features[1].triangulair = { comment_lang: 'fr', comment_tr: { en: 'No comment here' } };
    const f = parseViewerFile(JSON.stringify(doc));
    const [p0, p1] = f.lists[0]!.places;
    expect(p0).toMatchObject({ comment: 'Great pancakes, go early.', commentLang: 'en', commentTr: { fr: 'Super pancakes, venez tôt.' } });
    expect(p1!.commentLang).toBeUndefined();
    expect(p1!.commentTr).toBeUndefined();
    // Files without the member (earlier versions, other tools) read as before.
    expect(parseViewerFile(FIXTURE).lists[0]!.places[0]!.commentLang).toBeUndefined();
  });

  it('keeps a list that holds no place, and the lists in the file’s order', () => {
    const doc = JSON.parse(FIXTURE);
    doc.features = doc.features.filter((x: { properties: { list: string } }) => x.properties.list !== 'L2books000000000');
    const f = parseViewerFile(JSON.stringify(doc));
    expect(f.lists.map((l) => [l.name, l.places.length])).toEqual([
      ['Brunch', 3],
      ['Bookshops', 0],
    ]);
  });

  it('cleans strings and skips features it cannot draw, instead of refusing the file', () => {
    const doc = JSON.parse(FIXTURE);
    doc.triangulair.author = 'An‮na\u0007';
    doc.features[0].properties.name = `Caf‮é\n${'x'.repeat(1000)}`;
    doc.features[0].properties.tags = [{ name: 'Ok', color: 'red', icon: '<svg>' }, { name: 42 }, 'x'];
    doc.features[0].properties.url = 'javascript:alert(1)';
    doc.features[0].properties._umap_options = { color: 'url(x)' };
    doc.features[0].properties.status = 'secret';
    doc.features[0].properties.price_level = 9;
    doc.features[0].properties.category = '<b>bold</b>';
    doc.features[1].geometry = { type: 'Point', coordinates: [500, 48] };
    doc.features[2].geometry = { type: 'GeometryCollection', geometries: [] };
    doc.features.push(null, { type: 'Feature', properties: { name: 'No geometry', list: 'L1brunch00000000' } });
    doc.features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, properties: { list: 'L1brunch00000000' } });
    const f = parseViewerFile(JSON.stringify(doc));
    expect(f.author).toBe('Anna');
    expect(f.skipped).toBe(5);
    const p = f.lists[0]!.places[0]!;
    expect(p.name.startsWith('Café x')).toBe(true);
    expect(p.name.length).toBeLessThanOrEqual(300);
    expect(p.tags).toEqual([{ name: 'Ok' }]);
    expect(p.osmUrl).toBeUndefined();
    expect(p.color).toBeUndefined();
    expect(p.status).toBeUndefined();
    expect(p.priceLevel).toBeUndefined();
    expect(p.category).toBeUndefined();
    expect(f.lists[0]!.places).toHaveLength(1);
  });

  it('shows a comment meant for friends only never (a hand-made file)', () => {
    const doc = JSON.parse(FIXTURE);
    doc.features[0].properties.comment_visibility = 'friends';
    expect(parseViewerFile(JSON.stringify(doc)).lists[0]!.places[0]!.comment).toBeUndefined();
  });

  it('shows another GeoJSON FeatureCollection as one list of its named features', () => {
    const f = parseViewerFile(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', id: 7, geometry: { type: 'Point', coordinates: [2.35, 48.85] }, properties: { name: 'A', description: 'Nice' } },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [2.36, 48.86] }, properties: { name: 'B' } },
        ],
      }),
    );
    expect(f.triangulair).toBe(false);
    expect(f.lists).toHaveLength(1);
    expect(f.lists[0]!.name).toBeNull();
    expect(f.lists[0]!.places.map((p) => [p.id, p.name, p.comment])).toEqual([
      ['7', 'A', 'Nice'],
      ['#1', 'B', undefined],
    ]);
  });

  it('refuses what is not a GeoJSON FeatureCollection, or too large', () => {
    const problem = (s: string) => {
      try {
        parseViewerFile(s);
        return null;
      } catch (e) {
        return e instanceof ViewerFileError ? e.problem : 'other';
      }
    };
    expect(problem('<html><body>Login</body></html>')).toBe('notJson');
    expect(problem('{"type":"Feature"}')).toBe('notGeojson');
    expect(problem('[]')).toBe('notGeojson');
    expect(problem(JSON.stringify({ type: 'FeatureCollection', features: new Array(MAX_FEATURES + 1).fill(null) }))).toBe('tooLarge');
    expect(problem(`﻿${FIXTURE}`)).toBeNull();
  });
});

describe('loading the public file', () => {
  const answer = (status: number, body: string, headers: Record<string, string> = {}) => async () => new Response(body, { status, headers });

  it('asks anonymously: no credentials, no cache, no referrer', async () => {
    let init: RequestInit | null = null;
    const r = await loadPublicFile(FILE, {
      fetch: async (_u, i) => {
        init = i;
        return new Response(FIXTURE, { status: 200 });
      },
    });
    expect(r.kind).toBe('ok');
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    expect(JSON.stringify((init as unknown as RequestInit).headers)).not.toMatch(/authorization|cookie/i);
  });

  it('tells apart a password, no file, a login page, other errors and no answer', async () => {
    expect(await loadPublicFile(FILE, { fetch: answer(401, '') })).toEqual({ kind: 'auth', status: 401 });
    expect(await loadPublicFile(FILE, { fetch: answer(403, '') })).toEqual({ kind: 'auth', status: 403 });
    expect(await loadPublicFile(FILE, { fetch: answer(404, '') })).toEqual({ kind: 'missing' });
    expect(await loadPublicFile(FILE, { fetch: answer(200, '<!DOCTYPE html><title>Login</title>') })).toEqual({ kind: 'notGeojson' });
    expect(await loadPublicFile(FILE, { fetch: answer(503, '') })).toEqual({ kind: 'http', status: 503 });
    expect(await loadPublicFile(FILE, { fetch: answer(200, '{}', { 'content-length': String(50_000_000) }) })).toEqual({ kind: 'tooLarge' });
    expect(
      await loadPublicFile(FILE, {
        fetch: async () => {
          throw new TypeError('Failed to fetch');
        },
      }),
    ).toEqual({ kind: 'unreachable' });
  });
});

describe('public page pins', () => {
  it('draws the author’s tag colours, else the uMap colour, and the zones', () => {
    const places = parseViewerFile(FIXTURE).lists[0]!.places;
    const pins = viewerPins(places);
    expect(pins.map((p) => [p.id, p.colors, !!p.badge])).toEqual([
      ['osm:node/1001', ['#EF4444', '#22C55E'], false],
      ['osm:node/1002', ['#F59E0B'], false],
      ['local:zone0001', ['#8B5CF6'], true],
    ]);
    // A bakery without tags gets its category's icon, not the fallback.
    expect(pins[1]!.iconPath).not.toBe(viewerPins([{ ...places[1]!, category: undefined }])[0]!.iconPath);
    const shapes = viewerShapes(places, pins, 'local:zone0001');
    expect(shapes).toEqual([expect.objectContaining({ id: 'local:zone0001', color: '#8B5CF6', style: 'zone', selected: true, pressable: true })]);
  });
});

describe('one public file per list (0.9.0-beta.49)', () => {
  const manifest = (lists: unknown[], features: unknown[] = []) =>
    JSON.stringify({ type: 'FeatureCollection', triangulair: { kind: 'public-lists', version: 2, owner: 'x', files: ['b2b256:' + 'A'.repeat(43)], lists }, features });
  it('an old link to the manifest of someone with several lists: out of date, no list shown', () => {
    const f = parseViewerFile(manifest([]));
    expect(f.lists).toEqual([]);
    expect(f.outdated).toBe(true);
    expect(f.author).toBeUndefined();
  });
  it('the manifest of someone with one public list still shows it (old links keep working)', () => {
    const f = parseViewerFile(manifest([{ id: 'L1', name: 'Brunch', updated: '2026-10-20' }], [
      { type: 'Feature', id: 'L1/osm:node/1', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, properties: { name: 'Café', list: 'L1', comment: 'Go early', comment_visibility: 'public' } },
    ]));
    expect(f.outdated).toBeUndefined();
    expect(f.lists.map((l) => l.name)).toEqual(['Brunch']);
    expect(f.lists[0]!.places[0]!.comment).toBe('Go early');
  });
  it('contributors’ reviews (community page) are read as text, never a friends-only comment', () => {
    const f = parseViewerFile(JSON.stringify({ type: 'FeatureCollection', features: [
      { type: 'Feature', id: 'm/p1', geometry: { type: 'Point', coordinates: [4.83, 45.75] }, properties: { name: 'Bouchon', list: 'm', comment: 'secret', comment_visibility: 'friends' },
        triangulair: { reviews: [{ name: 'Alice', comment: 'Tablier <b>de</b> sapeur', at: '2026-11-01T09:00:00.000Z', rating: 5 }, { name: 'Bob', comment: '' }] } },
    ] }));
    const p = f.lists[0]!.places[0]!;
    expect(p.comment).toBeUndefined();
    expect(p.reviews).toEqual([{ name: 'Alice', comment: 'Tablier <b>de</b> sapeur', at: '2026-11-01T09:00:00.000Z' }]);
  });
});
