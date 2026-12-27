/** "Add to OpenStreetMap": the text of a note (exactly what is sent), its request, the links by hand. */
import { describe, expect, it } from 'vitest';

import { MAX_NOTE_CHARS, NOTE_HASHTAG, createNote, missingPlaceEnglish, noteTags, noteText, osmEditUrls } from '../src/osmapi.ts';
import { fakeFetch, json, testHttp } from './support/fake.ts';

const API = 'https://api.openstreetmap.org';

describe('OSM notes', () => {
  it('the text: the sentence, the suggested tags, the English sentence (once), the hashtag; no control characters; bounded', () => {
    const tags = noteTags('Paulownia\n', 'amenity=restaurant');
    expect(tags).toEqual([['amenity', 'restaurant'], ['name', 'Paulownia']]);
    expect(noteTags('X', null)).toEqual([['name', 'X']]);
    expect(noteTags('X', 'not a tag')).toEqual([['name', 'X']]);
    const english = missingPlaceEnglish('Paulownia', 'restaurant');
    expect(english).toBe('Missing place: restaurant "Paulownia" at this location, seen on site.');
    expect(missingPlaceEnglish('X', null)).toBe('Missing place: "X" at this location, seen on site.');
    expect(noteText({ line: 'Lieu manquant : restaurant « Paulownia », à cet emplacement. Je l’ai vu sur place.', english, tags })).toBe(
      'Lieu manquant : restaurant « Paulownia », à cet emplacement. Je l’ai vu sur place.\namenity=restaurant\nname=Paulownia\nMissing place: restaurant "Paulownia" at this location, seen on site.\n#TrianguLair',
    );
    // In English: the sentence once.
    expect(noteText({ line: english, english, tags })).toBe(`${english}\namenity=restaurant\nname=Paulownia\n#TrianguLair`);
    const long = noteText({ line: 'x'.repeat(5000) });
    expect(long.length).toBe(MAX_NOTE_CHARS);
    expect(long.endsWith(`\n${NOTE_HASHTAG}`)).toBe(true);
  });

  it('posts lat, lon and the text (form encoded), anonymously, once; returns its id and page', async () => {
    const ff = fakeFetch().on(`${API}/api/0.6/notes.json`, json({ type: 'Feature', properties: { id: 4242 } }));
    const note = await createNote(testHttp(ff), API, { lat: 48.85, lon: 2.35 }, 'Missing place: X');
    expect(note).toEqual({ id: 4242, url: 'https://www.openstreetmap.org/note/4242' });
    expect(ff.calls).toHaveLength(1);
    expect(ff.calls[0]!.method).toBe('POST');
    expect(ff.calls[0]!.body).toBe('lat=48.8500000&lon=2.3500000&text=Missing%20place%3A%20X');
    expect(ff.calls[0]!.headers['authorization'] ?? ff.calls[0]!.headers['Authorization']).toBeUndefined();
    await expect(createNote(testHttp(ff), API, { lat: 91, lon: 0 }, 'x')).rejects.toThrow(RangeError);
    await expect(createNote(testHttp(ff), API, { lat: 1, lon: 1 }, '  ')).rejects.toThrow(RangeError);
  });

  it('links to open a note or the iD editor at the spot by hand', () => {
    expect(osmEditUrls({ lat: 48.8496, lon: 2.3782 })).toEqual({
      note: 'https://www.openstreetmap.org/note/new#map=19/48.849600/2.378200',
      id: 'https://www.openstreetmap.org/edit?editor=id#map=19/48.849600/2.378200',
    });
  });
});
