/**
 * The TrianguLair folder on a Nextcloud can be moved or renamed after it was made:
 *
 * - **Found again by its file id**: the settings keep the folder's Nextcloud file id
 *   (`nextcloud.fileId`, PROPFIND `oc:fileid`, learned silently). When a write finds the folder
 *   missing (storage/adapters.ts: the adapter asks before creating it again, empty, at the old
 *   address), it is looked for by that id (WebDAV SEARCH on `<server>/remote.php/dav/`) and, found
 *   elsewhere, the settings follow it (each device heals itself: `onFolderMoved`). Its public read
 *   link and the drops' links are shares of the folder's node: they follow it (same tokens), so the
 *   certified read address stays valid.
 * - **« Déplacer ou renommer le dossier »** (Settings › Storage): a WebDAV MOVE (no copy), then the
 *   settings take the new address.
 */
import type { FetchLike } from '@triangulair/storage';

import { b64 } from '../contacts/dropUpload';
import type { StorageConfig, WebDavConfig } from './config';
import { nextcloudShape } from './nextcloudShape';

const OC = 'http://owncloud.org/ns';
const FILEID_BODY = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:oc="${OC}"><d:prop><oc:fileid/></d:prop></d:propfind>`;

interface Dav {
  server: string;
  uid: string;
  fetch: FetchLike;
  headers: Record<string, string>;
}

/** WebDAV settings of a Nextcloud folder written with an app password (not the browser session of the page inside Nextcloud). */
function davOf(c: StorageConfig | null, base?: FetchLike): (Dav & { c: WebDavConfig }) | null {
  if (!c || c.kind !== 'webdav' || c.nextcloud?.session) return null;
  const s = nextcloudShape(c.url);
  const uid = s?.userId ?? c.nextcloud?.userId ?? c.nextcloud?.user;
  if (!s || !s.folderPath || !uid) return null;
  const f: FetchLike = base ?? ((i, init) => globalThis.fetch(i, init));
  return { c, server: s.server, uid, fetch: (i, init) => f(i, { ...init, credentials: 'omit' }), headers: { Authorization: `Basic ${b64(`${c.username}:${c.password}`)}` } };
}

const fileIdIn = (xml: string): string | null => /<(?:[A-Za-z0-9]+:)?fileid>\s*(\d{1,20})\s*</.exec(xml)?.[1] ?? null;
const withSlash = (u: string) => (u.endsWith('/') ? u : `${u}/`);

/** The folder's file id, or null (no answer, missing, not a Nextcloud). */
export async function folderFileId(c: StorageConfig | null, opts: { fetch?: FetchLike } = {}): Promise<string | null> {
  const d = davOf(c, opts.fetch);
  if (!d) return null;
  try {
    const r = await d.fetch(withSlash(d.c.url), { method: 'PROPFIND', headers: { ...d.headers, Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' }, body: FILEID_BODY });
    return r.status === 207 ? fileIdIn(await r.text()) : null;
  } catch {
    return null;
  }
}

/** The settings with the folder's file id, or null when they have it already or it cannot be read. */
export async function learnFileId(c: StorageConfig | null, opts: { fetch?: FetchLike } = {}): Promise<WebDavConfig | null> {
  if (!c || c.kind !== 'webdav' || c.flavor !== 'nextcloud' || !c.nextcloud || c.nextcloud.fileId) return null;
  const id = await folderFileId(c, opts);
  return id ? { ...c, nextcloud: { ...c.nextcloud, fileId: id } } : null;
}

/** The current WebDAV address of the folder with this file id in the user's files, or null. */
export async function findFolderById(c: StorageConfig | null, fileId: string, opts: { fetch?: FetchLike } = {}): Promise<string | null> {
  const d = davOf(c, opts.fetch);
  if (!d || !/^\d{1,20}$/.test(fileId)) return null;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body =
    `<?xml version="1.0" encoding="utf-8"?><d:searchrequest xmlns:d="DAV:" xmlns:oc="${OC}"><d:basicsearch>` +
    '<d:select><d:prop><oc:fileid/><d:resourcetype/></d:prop></d:select>' +
    `<d:from><d:scope><d:href>/files/${esc(d.uid)}</d:href><d:depth>infinity</d:depth></d:scope></d:from>` +
    `<d:where><d:eq><d:prop><oc:fileid/></d:prop><d:literal>${fileId}</d:literal></d:eq></d:where>` +
    '</d:basicsearch></d:searchrequest>';
  try {
    const r = await d.fetch(`${d.server}/remote.php/dav/`, { method: 'SEARCH', headers: { ...d.headers, 'Content-Type': 'text/xml; charset=utf-8' }, body });
    if (r.status !== 207) return null;
    const xml = await r.text();
    for (const m of xml.matchAll(/<(?:[A-Za-z0-9]+:)?response>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?response>/g)) {
      const part = m[1]!;
      if (fileIdIn(part) !== fileId || !/<(?:[A-Za-z0-9]+:)?collection\s*\/>/.test(part)) continue;
      const href = /<(?:[A-Za-z0-9]+:)?href>([^<]+)</.exec(part)?.[1];
      if (!href) continue;
      const url = withSlash(new URL(href.replace(/&amp;/g, '&'), d.server).href);
      // Still a folder of the same account on the same server.
      const s = nextcloudShape(url);
      return s && s.server === d.server && s.userId === d.uid && s.folderPath ? url : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The settings at the folder's new address when it was moved or renamed in Nextcloud (its address
 * answers 404, or another folder is there now, and its file id is found elsewhere); null otherwise.
 */
export async function healNextcloudFolder(c: StorageConfig | null, opts: { fetch?: FetchLike } = {}): Promise<WebDavConfig | null> {
  const d = davOf(c, opts.fetch);
  const fileId = d?.c.nextcloud?.fileId;
  if (!d || !fileId) return null;
  try {
    const r = await d.fetch(withSlash(d.c.url), { method: 'PROPFIND', headers: { ...d.headers, Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' }, body: FILEID_BODY });
    if (r.status === 207 && fileIdIn(await r.text()) === fileId) return null;
    if (r.status !== 207 && r.status !== 404) return null;
  } catch {
    return null;
  }
  const url = await findFolderById(d.c, fileId, opts);
  return url && url !== withSlash(d.c.url) ? { ...d.c, url } : null;
}

/** Listeners of a folder found at a new address (StorageProvider saves the settings). */
const movedListeners = new Set<(c: WebDavConfig, from: string) => void>();

export function onFolderMoved(l: (c: WebDavConfig, from: string) => void): () => void {
  movedListeners.add(l);
  return () => void movedListeners.delete(l);
}

export class FolderMovedError extends Error {
  constructor(readonly url: string) {
    super(`storage folder moved to ${url}`);
    this.name = 'FolderMovedError';
  }
}

/**
 * The adapter's question before it creates its missing folder (storage/adapters.ts): found
 * elsewhere by its file id, the settings follow it and the write stops (FolderMovedError; the
 * next pass writes at the new address). Not found: created again as before.
 */
export async function beforeCreateRoot(c: StorageConfig, fetch?: FetchLike): Promise<void> {
  const healed = await healNextcloudFolder(c, fetch ? { fetch } : {});
  if (!healed || c.kind !== 'webdav') return;
  for (const l of movedListeners) l(healed, c.url);
  throw new FolderMovedError(healed.url);
}

/** "Apps/Places": relative to the user's files, no "..", no hidden or empty segment (the Nextcloud app's rule). */
export function validFolderPath(path: string): string | null {
  const p = path
    .replace(/\\/g, '/')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  if (!p || p.length > 200) return null;
  const segs = p.split('/').map((s) => s.trim());
  // eslint-disable-next-line no-control-regex
  if (segs.some((s) => !s || s === '.' || s === '..' || s.startsWith('.') || /[\x00-\x1f\x7f*?"<>|:]/.test(s))) return null;
  return segs.join('/');
}

/** The folder's path in the user's files ("Apps/Places"), or null. */
export function folderPathOf(c: StorageConfig | null): string | null {
  if (!c || c.kind !== 'webdav') return null;
  const p = nextcloudShape(c.url)?.folderPath;
  return p ? p.slice(1) : null;
}

export type MoveProblem = 'invalid' | 'exists' | 'notNextcloud' | 'same' | 'failed';
export class MoveError extends Error {
  constructor(
    readonly problem: MoveProblem,
    readonly status?: number,
  ) {
    super(`move: ${problem}${status ? ` (HTTP ${status})` : ''}`);
  }
}

/**
 * Moves or renames my TrianguLair folder in my Nextcloud files (a WebDAV MOVE: nothing is copied,
 * its shares follow it), its new parents made when missing; returns the settings at the new
 * address (with the file id). Other devices find it again by its file id.
 */
export async function moveNextcloudFolder(c: StorageConfig | null, path: string, opts: { fetch?: FetchLike } = {}): Promise<WebDavConfig> {
  const d = davOf(c, opts.fetch);
  if (!d) throw new MoveError('notNextcloud');
  const p = validFolderPath(path);
  if (!p) throw new MoveError('invalid');
  const segs = p.split('/');
  const enc = (n: number) => segs.slice(0, n).map(encodeURIComponent).join('/');
  const root = `${d.server}/remote.php/dav/files/${encodeURIComponent(d.uid)}/`;
  const dest = `${root}${enc(segs.length)}/`;
  const from = withSlash(d.c.url);
  if (decodeURIComponent(new URL(dest).pathname) === decodeURIComponent(new URL(from).pathname)) throw new MoveError('same');
  const fileId = d.c.nextcloud?.fileId ?? (await folderFileId(d.c, opts)) ?? undefined;
  for (let i = 1; i < segs.length; i++) {
    const r = await d.fetch(`${root}${enc(i)}/`, { method: 'MKCOL', headers: d.headers });
    if (!(r.ok || r.status === 405)) throw new MoveError('failed', r.status);
  }
  const r = await d.fetch(from, { method: 'MOVE', headers: { ...d.headers, Destination: dest, Overwrite: 'F' } });
  if (r.status === 412) throw new MoveError('exists', 412);
  if (!(r.status === 201 || r.status === 204)) throw new MoveError('failed', r.status);
  return { ...d.c, url: dest, ...(d.c.nextcloud && { nextcloud: { ...d.c.nextcloud, ...(fileId && { fileId }) } }) };
}
