// SPDX-License-Identifier: MPL-2.0
/**
 * Public lists, published in plaintext GeoJSON, readable by anyone, including uMap.
 * T-211 (data part): the "View on uMap" link is the app's.
 *
 * **One file per list (0.9.0-beta.49).** Each public list has its own file,
 * `public/<name>.geojson`, whose name is derived from my owner id and the list id
 * (`publicListPath`): list ids are 128 random bits, so the name cannot be guessed by
 * someone who only knows my read address, and a list's link (its page, its uMap link, its
 * "Follow" link) leads to that list only. The file carries only that list: no other list,
 * no list of my lists, and no name unless I switched "Show my first name" on for this list
 * (off by default). Before beta.48 one file, `public/lists.geojson`, held every public list
 * and the author name of my profile.
 *
 * `public/lists.geojson` stays the file listed in the signed index (with its hash, frozen
 * crypto: one public entry), but it is now a *manifest* (version 2): the hashes of the
 * per-list files, padded to a power of two (at least 4) with dummy hashes, so that a reader
 * who follows a list in the app (followed.ts) verifies the list's file against my signed
 * index, while the manifest names no list and does not tell how many there are. Old links to
 * `lists.geojson` (the public page and uMap links of earlier versions, which name no list)
 * keep working while I have exactly one public list: the manifest then also carries that
 * list, as before but without my name; with several public lists it carries none, and the
 * public page says that the link is out of date. Old "Follow" links name their list and read
 * its own file.
 *
 * - Only my public lists, only places that are not private, not in the trash
 *   and not known to be closed (the data package's list rules), and only
 *   comments marked public (spec "Comment with its own visibility").
 * - A place that looks like a home and that a filter list took by itself
 *   stays out until I confirm it (home.ts, review M-02).
 * - ODbL: the file contains data derived from OpenStreetMap (names,
 *   geometries), so it carries the attribution and the license (spec "Data
 *   attributions and licenses"; the legal analysis is still to be confirmed).
 * - One feature per place, with `list` / `list_name`; the author's color goes to
 *   `_umap_options` (uMap's per-feature style: `color`, the "Drop" marker for
 *   points, a light fill and a thin outline for zones, a thicker line for
 *   streets), `description` is the public comment (uMap's default popup shows
 *   `name` and `description`), and `url` links an OSM place to its page on
 *   openstreetmap.org.
 * - Dates are rounded to the day, and tag names are left out unless I opted in
 *   (`featureFor(…, 'public')`, review L-03).
 * - The comment's language and my versions of it in other languages
 *   (`comment_lang`, `comment_tr`, only with a public comment) are a foreign
 *   member of the feature, `"triangulair":{"comment_lang":"fr","comment_tr":{"en":"…"}}`,
 *   not properties: earlier versions of the app read the properties strictly
 *   and would refuse the file, and uMap shows every property in its popup.
 * - Each file names its author's identity key (`triangulair.owner`, a public key, not a
 *   name), so a reader that follows a public list by link checks it against the verified index.
 */
import { packHash } from '@triangulair/crypto';
import { parseOsmPlaceId, type ListRecord, type Repository } from '@triangulair/data';
import { dayOf, featureFor, type OwnItem } from './features.ts';
import { publishable } from './home.ts';
import { utf8 } from './payload.ts';

export const PUBLIC_LISTS_NAME = 'lists';
/** Version of the index-listed `public/lists.geojson` (2: a manifest of per-list files). */
export const PUBLIC_MANIFEST_VERSION = 2;
export const ODBL_ATTRIBUTION = 'Contains data © OpenStreetMap contributors, available under the Open Database License (ODbL) 1.0';
export const ODBL_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';
/** Fewest entries of the manifest's `files` (padding). */
export const MIN_MANIFEST_FILES = 4;

export interface PublicListsOptions {
  owner: string;
  /** My name, written only in the files of the lists in `authorLists`. */
  author?: string;
  /** Lists whose file shows my name ("Show my first name", off by default). */
  authorLists?: readonly string[];
  /** Publish my tag names (opt-in; otherwise places carry no tags, only the uMap color). */
  tagNames?: boolean;
  /** A secret shared by my devices: the manifest's dummy hashes (deterministic, not recognisable). */
  padSeed?: Uint8Array;
}

/** The file of one public list: `public/<43 characters>.geojson`, from my owner id and the list id (unguessable without the id). */
export function publicListPath(owner: string, listId: string): string {
  return `public/${packHash(utf8(`triangulair public list\n${owner}\n${listId}`)).slice(7)}.geojson`;
}

/** The file address of one public list at a read address. */
export function publicListUrl(location: string, owner: string, listId: string): string {
  return new URL(publicListPath(owner, listId), location.endsWith('/') ? location : `${location}/`).href;
}

/** Default color of a place without a colored tag (the app's accent). */
export const DEFAULT_UMAP_COLOR = '#2563EB';

/** uMap's per-feature style (`_umap_options`) of a place: its main tag's color, a marker, or a zone's fill and outline. */
export function umapStyle(it: Pick<OwnItem, 'tags' | 'kind' | 'geometry'>): Record<string, unknown> {
  const color = it.tags.find((t) => t.color)?.color ?? DEFAULT_UMAP_COLOR;
  const g = it.geometry?.type;
  if (g === 'Point') return { color, iconClass: 'Drop' };
  if (g === 'LineString' || g === 'MultiLineString') return { color, weight: 5, opacity: 0.8 };
  return { color, weight: 2, fill: true, fillColor: color, fillOpacity: 0.2 };
}

export interface PublicFiles {
  /** `public/lists.geojson`: the manifest, listed in the index. */
  manifest: Uint8Array;
  /** Path → bytes of each public list's own file. */
  files: Map<string, Uint8Array>;
}

const ODBL = { attribution: ODBL_ATTRIBUTION, license: { name: 'ODbL-1.0', url: ODBL_URL } };

/** The meta and features of one public list (no author: the caller decides). */
function listContent(repo: Repository, l: ListRecord, bySave: ReadonlyMap<string, OwnItem>, tagNames: boolean) {
  const m: { id: string; name: string; description?: string; updated: string; count?: number } = { id: l.id, name: l.name, updated: dayOf(l.updatedAt) };
  if (l.description) m.description = l.description;
  const features: unknown[] = [];
  for (const saveId of repo.listItems(l.id)) {
    const it = bySave.get(saveId);
    if (!it || !publishable(l, it)) continue;
    const f = featureFor(it, 'public', { tagNames });
    const { comment_lang, comment_tr, ...rest } = f.properties;
    const props: Record<string, unknown> = { ...rest, list: l.id, list_name: l.name };
    if (f.properties.comment) props.description = f.properties.comment;
    const osm = parseOsmPlaceId(it.placeId);
    if (osm) props.url = `https://www.openstreetmap.org/${osm.osmType}/${osm.osmId}`;
    props._umap_options = umapStyle(it);
    const member = { ...(comment_lang && { comment_lang }), ...(comment_tr && { comment_tr }) };
    features.push({
      type: 'Feature',
      id: `${l.id}/${it.placeId}`,
      geometry: f.geometry,
      properties: props,
      ...(Object.keys(member).length && { triangulair: member }),
    });
  }
  m.count = features.length;
  return { meta: m, features };
}

/**
 * My public files, or `null` when I have no public list: one file per public list, and the
 * manifest. Deterministic (no timestamp, no random padding) so they only change with their content.
 */
export function buildPublicFiles(repo: Repository, items: readonly OwnItem[], opts: PublicListsOptions): PublicFiles | null {
  const lists = repo.lists().filter((l) => l.visibility === 'public');
  if (lists.length === 0) return null;
  const bySave = new Map(items.map((i) => [i.saveId, i]));
  const files = new Map<string, Uint8Array>();
  const hashes: string[] = [];
  const named = new Set(opts.authorLists ?? []);
  let only: ReturnType<typeof listContent> | null = null;
  for (const l of lists) {
    const c = listContent(repo, l, bySave, !!opts.tagNames);
    if (lists.length === 1) only = c;
    const author = opts.author && named.has(l.id) ? opts.author : undefined;
    const bytes = utf8(JSON.stringify({
      type: 'FeatureCollection',
      ...ODBL,
      triangulair: { kind: 'public-lists', version: 1, owner: opts.owner, ...(author && { author }), lists: [c.meta] },
      features: c.features,
    }));
    files.set(publicListPath(opts.owner, l.id), bytes);
    hashes.push(packHash(bytes));
  }
  let size = MIN_MANIFEST_FILES;
  while (size < hashes.length) size *= 2;
  const seed = opts.padSeed ?? utf8(opts.owner);
  for (let i = 0; hashes.length < size; i++) {
    const pad = new Uint8Array(seed.length + 32);
    pad.set(utf8(`tl-public-pad\n${i}\n`).subarray(0, 32));
    pad.set(seed, 32);
    hashes.push(packHash(pad));
  }
  hashes.sort();
  // Exactly one public list: the manifest carries it too (links of earlier versions name no list).
  const manifest = utf8(JSON.stringify({
    type: 'FeatureCollection',
    ...ODBL,
    triangulair: { kind: 'public-lists', version: PUBLIC_MANIFEST_VERSION, owner: opts.owner, files: hashes, lists: only ? [only.meta] : [] },
    features: only ? only.features : [],
  }));
  return { manifest, files };
}

/** The files of my public lists as one map, the manifest included (tests, space used). */
export function publicFilesOf(p: PublicFiles | null): Map<string, Uint8Array> {
  const out = new Map(p?.files ?? []);
  if (p) out.set(`public/${PUBLIC_LISTS_NAME}.geojson`, p.manifest);
  return out;
}
