/**
 * Minimal read access to the OSM editing API, used only to confirm that an
 * element Overpass no longer returns was really deleted (410 Gone), and when.
 *
 * The OSM API usage policy reserves it for editing and asks read-only users
 * to stay light: the closed-place check calls it only for elements missing
 * from Overpass (rare), one at a time, at most 1 request per second.
 *
 * It also opens a note ("Add to OpenStreetMap"): an anonymous note at a spot,
 * the text the user confirmed (`noteText`), never anything else.
 */
import { BadResponseError } from './errors.ts';
import type { HttpClient } from './http/client.ts';
import type { OsmElement, OsmRef, RequestOptions } from './types.ts';

interface OsmApiResponse {
  version?: string;
  elements?: OsmElement[];
}

export type OsmApiLookup =
  | { status: 'present'; element: OsmElement }
  | { status: 'deleted'; deletedAt?: string; lastVersion?: OsmElement }
  | { status: 'not_found' };

export interface OsmApiClientOptions {
  http: HttpClient;
  baseUrl: string;
  /** Default 1 day. */
  ttlMs?: number;
}

export class OsmApiClient {
  private readonly ttlMs: number;
  constructor(private readonly o: OsmApiClientOptions) {
    this.ttlMs = o.ttlMs ?? 24 * 3600_000;
  }

  private url(ref: OsmRef, suffix = ''): string {
    return `${this.o.baseUrl}/api/0.6/${ref.type}/${ref.id}${suffix}.json`;
  }

  /** Current state of an element. With `withHistory`, a deletion comes with its date and last tags. */
  async lookup(ref: OsmRef, opts: RequestOptions & { withHistory?: boolean } = {}): Promise<OsmApiLookup> {
    const r = await this.o.http.request<OsmApiResponse>(
      { service: 'osmApi', url: this.url(ref), ttlMs: this.ttlMs, acceptStatus: [404, 410] },
      opts,
    );
    if (r.status === 404) return { status: 'not_found' };
    if (r.status === 410) {
      if (!opts.withHistory) return { status: 'deleted' };
      const history = await this.history(ref, opts);
      const last = history[history.length - 1];
      const before = history.filter((v) => v.visible !== false).pop();
      return {
        status: 'deleted',
        ...(last?.visible === false && last.timestamp ? { deletedAt: last.timestamp } : {}),
        ...(before ? { lastVersion: before } : {}),
      };
    }
    const element = r.data?.elements?.[0];
    if (!element) throw new BadResponseError(`OSM API answer without the element ${ref.type}/${ref.id}`);
    // Visibly deleted (`visible: false`): as a 410.
    if (element.visible === false) return { status: 'deleted', ...(element.timestamp ? { deletedAt: element.timestamp } : {}) };
    return { status: 'present', element };
  }

  /** An anonymous note at a spot (`createNote`). */
  note(at: { lat: number; lon: number }, text: string, opts: RequestOptions = {}): Promise<CreatedNote> {
    return createNote(this.o.http, this.o.baseUrl, at, text, opts);
  }

  /** All versions, oldest first. */
  async history(ref: OsmRef, opts: RequestOptions = {}): Promise<OsmElement[]> {
    const r = await this.o.http.request<OsmApiResponse>(
      { service: 'osmApi', url: this.url(ref, '/history'), ttlMs: this.ttlMs, acceptStatus: [404] },
      opts,
    );
    return (r.data?.elements ?? []).slice().sort((a, b) => (a.version ?? 0) - (b.version ?? 0));
  }
}

/**
 * What a note says about a place missing from OpenStreetMap, in the usual style of mapping apps'
 * notes (self-explanatory, factual, short): the sentence in the user's language, the suggested
 * tags one per line, the same sentence in English when the user's is another language (notes are
 * read by local and international mappers), then the app's hashtag. Only what the user knows first
 * hand: never anything from a proprietary map, no personal data, no comment.
 */
export interface NoteInput {
  /** The sentence in the user's language, e.g. « Lieu manquant : restaurant « Paulownia », à cet emplacement. Je l'ai vu sur place. » */
  line: string;
  /** The same in English (omitted, or equal to `line`: not repeated). */
  english?: string | null;
  /** Suggested tags, in order (`amenity=restaurant`, `name=Paulownia`). */
  tags?: readonly (readonly [string, string])[];
}

/** The hashtag ending every note (like #StreetComplete or #organicmaps). */
export const NOTE_HASHTAG = '#TrianguLair';

/** Longest note text sent (the API takes far more; a note is a short hint for mappers). */
export const MAX_NOTE_CHARS = 1000;

/** The exact text of the note (shown to the user before it is sent). */
export function noteText(n: NoteInput): string {
  const one = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const line = one(n.line);
  const english = n.english ? one(n.english) : '';
  const tags = (n.tags ?? []).map(([k, v]) => [one(k), one(v)] as const).filter(([k, v]) => k && v).map(([k, v]) => `${k}=${v}`);
  const lines = [line, ...tags, ...(english && english !== line ? [english] : []), NOTE_HASHTAG];
  const text = lines.join('\n');
  return text.length <= MAX_NOTE_CHARS ? text : `${text.slice(0, MAX_NOTE_CHARS - NOTE_HASHTAG.length - 1)}\n${NOTE_HASHTAG}`;
}

/** The English sentence of a note: `Missing place: restaurant "Paulownia" at this location, seen on site.` */
export function missingPlaceEnglish(name: string, kind: string | null): string {
  return `Missing place: ${kind ? `${kind} ` : ''}"${name.trim()}" at this location, seen on site.`;
}

/**
 * The tags a note suggests: the place's own OSM category (`key=value`, as saved), then its name.
 * Nothing else (no address, no hours: they may come from elsewhere than the user).
 */
export function noteTags(name: string, category: string | null | undefined): [string, string][] {
  const out: [string, string][] = [];
  const m = category ? /^([a-z_:]+)=([^=\s][^=]*)$/.exec(category.trim()) : null;
  if (m) out.push([m[1]!, m[2]!]);
  if (name.trim()) out.push(['name', name.trim()]);
  return out;
}

/** Where to open a new note or the iD editor at a spot, by hand (zoom 19). */
export function osmEditUrls(at: { lat: number; lon: number }, base = 'https://www.openstreetmap.org'): { note: string; id: string } {
  const pos = `19/${at.lat.toFixed(6)}/${at.lon.toFixed(6)}`;
  return { note: `${base}/note/new#map=${pos}`, id: `${base}/edit?editor=id#map=${pos}` };
}

export interface CreatedNote {
  id: number;
  url: string;
}

interface NoteResponse {
  properties?: { id?: number };
}

/** An anonymous note at a spot (OSM API 0.6 `POST /notes`): its id and page. Never retried, never cached. */
export async function createNote(
  http: HttpClient,
  baseUrl: string,
  at: { lat: number; lon: number },
  text: string,
  opts: RequestOptions = {},
): Promise<CreatedNote> {
  if (!Number.isFinite(at.lat) || !Number.isFinite(at.lon) || Math.abs(at.lat) > 90 || Math.abs(at.lon) > 180) throw new RangeError('invalid position');
  const t = text.trim();
  if (!t || t.length > MAX_NOTE_CHARS) throw new RangeError('invalid note text');
  const body = `lat=${at.lat.toFixed(7)}&lon=${at.lon.toFixed(7)}&text=${encodeURIComponent(t)}`;
  const r = await http.request<NoteResponse>(
    { service: 'osmApi', url: `${baseUrl}/api/0.6/notes.json`, method: 'POST', body, contentType: 'application/x-www-form-urlencoded; charset=UTF-8', ttlMs: 0, retries: 0, key: `note\n${Date.now()}\n${body}` },
    opts,
  );
  const id = r.data?.properties?.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw new Error('the note was not created');
  const site = baseUrl.replace('//api.', '//www.');
  return { id, url: `${site}/note/${id}` };
}
