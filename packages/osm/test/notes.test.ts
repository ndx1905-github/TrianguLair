/** "Add to OpenStreetMap": the text of a note (exactly what is sent), its request, the links by hand. */
import { describe, expect, it } from 'vitest';

import { MAX_NOTE_CHARS, createNote, noteText, osmEditUrls } from '../src/osmapi.ts';
import { fakeFetch, json, testHttp } from './support/fake.ts';

const API = 'https://api.openstreetmap.org';

describe('OSM notes', () => {
  it('the text: heading and name, category, footer; no control characters; bounded', () => {
    expect(noteText({ heading: 'Missing place:', name: 'Le Kiosque\n', category: 'Café', footer: 'Seen on site.' })).toBe('Missing place: Le Kiosque\nCafé\nSeen on site.');
    expect(noteText({ heading: 'Missing place:', name: 'X', category: null, footer: 'F' })).toBe('Missing place: X\nF');
    expect(noteText({ heading: 'H', name: 'x'.repeat(5000), footer: 'F' }).length).toBe(MAX_NOTE_CHARS);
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
